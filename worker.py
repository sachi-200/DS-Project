"""Federated-learning worker.

Holds one private shard of MNIST, trains the global model it receives for each
round, and sends back its local weights with its sample count. A background thread
sends heartbeats; if the connection drops, the worker reconnects and re-registers.

Fault-injection flags (all keyed on the coordinator's round_id):
  --slow S               straggler: add S seconds before replying (with --slow-prob)
  --crash-at-round R     process exits abruptly on receiving round R
  --hang-at-round R      stop replying and stop heartbeating, but keep the socket open
  --disconnect-at-round R  drop the connection after training, reconnect, resend the update
  --duplicate-at-round R send the update twice
  --stale-at-round R     send the update labelled with round R-1
  --corrupt-at-round R   send weights containing NaN
"""

import argparse
import logging
import os
import random
import socket
import threading
import time

import torch
from torch.utils.data import DataLoader, TensorDataset

from fedlearn.data import shard_tensors
from fedlearn.model import MnistCNN, get_weights, set_weights, train_epochs
from fedlearn.protocol import (HEARTBEAT, REGISTER, SHUTDOWN, TRAIN, UPDATE, WELCOME, Channel,
                               ConnectionClosed, ProtocolError, decode_weights, encode_weights)

log = logging.getLogger("worker")


class Worker:
    def __init__(self, args):
        self.args = args
        self.id = args.worker_id
        x, y = shard_tensors(args.data, args.partition, self.id)
        self.num_samples = len(y)
        self.dataset = TensorDataset(x, y)
        self.model = MnistCNN()
        self.rng = random.Random(args.seed * 1000 + self.id)
        self.hung = False
        self.pending_update = None  # update to resend after a reconnect
        self.disconnected_rounds = set()
        log.info("loaded shard: %d samples, classes %s", self.num_samples, sorted(set(y.tolist())))

    def run(self):
        a = self.args
        last_ok = time.monotonic()
        while True:
            try:
                sock = socket.create_connection((a.host, a.port), timeout=5)
                sock.settimeout(None)
            except OSError:
                if time.monotonic() - last_ok > a.reconnect_timeout:
                    log.error("could not reach coordinator for %.0fs, giving up", a.reconnect_timeout)
                    return 1
                time.sleep(1.0)
                continue
            result = self.session(Channel(sock))
            if result == "shutdown":
                return 0
            log.warning("connection lost, reconnecting")
            last_ok = time.monotonic()

    def session(self, ch):
        try:
            ch.send({"type": REGISTER, "worker_id": self.id, "num_samples": self.num_samples})
            header, _ = ch.recv()
            if header.get("type") != WELCOME:
                raise ProtocolError(f"expected WELCOME, got {header.get('type')}")
        except (OSError, ConnectionClosed, ProtocolError) as e:
            log.warning("registration failed: %s", e)
            ch.close()
            return "disconnected"
        log.info("registered with coordinator %s", ch.peer)

        cond = threading.Condition()
        state = {"train": None, "shutdown": False, "closed": False}
        stop = threading.Event()

        def reader():
            try:
                while True:
                    h, p = ch.recv()
                    with cond:
                        if h.get("type") == TRAIN:
                            if state["train"] is not None:
                                log.info("round %s superseded by round %s before it started",
                                         state["train"][0]["round_id"], h["round_id"])
                            state["train"] = (h, p)  # newest round wins
                        elif h.get("type") == SHUTDOWN:
                            log.info("coordinator says shutdown: %s", h.get("reason"))
                            state["shutdown"] = True
                        cond.notify()
            except (OSError, ConnectionClosed, ProtocolError):
                with cond:
                    state["closed"] = True
                    cond.notify()

        def heartbeat():
            while not stop.wait(self.args.heartbeat_interval):
                if self.hung:
                    continue
                try:
                    ch.send({"type": HEARTBEAT, "worker_id": self.id})
                except OSError:
                    return

        threading.Thread(target=reader, daemon=True).start()
        threading.Thread(target=heartbeat, daemon=True).start()
        try:
            if self.pending_update is not None:
                log.info("resending update for round %s after reconnect", self.pending_update[0]["round_id"])
                ch.send(*self.pending_update)
                self.pending_update = None
            while True:
                with cond:
                    while state["train"] is None and not state["shutdown"] and not state["closed"]:
                        cond.wait()
                    if state["shutdown"]:
                        return "shutdown"
                    if state["closed"]:
                        return "disconnected"
                    header, payload = state["train"]
                    state["train"] = None
                self.train_round(ch, header, payload)
        except (OSError, ConnectionClosed):
            return "disconnected"
        finally:
            stop.set()
            ch.close()

    def train_round(self, ch, header, payload):
        a, rid = self.args, header["round_id"]
        if a.crash_at_round and rid >= a.crash_at_round:
            log.error("simulated crash at round %d", rid)
            os._exit(1)
        if a.hang_at_round and rid >= a.hang_at_round:
            log.error("simulated hang at round %d (silent, socket left open)", rid)
            self.hung = True
            while True:
                time.sleep(3600)

        t0 = time.monotonic()
        set_weights(self.model, decode_weights(payload))
        g = torch.Generator().manual_seed(a.seed * 100003 + self.id * 1009 + rid)
        loader = DataLoader(self.dataset, batch_size=header["batch_size"], shuffle=True, generator=g)
        loss = train_epochs(self.model, loader, header["epochs"], header["lr"], header.get("momentum", 0.0))
        if a.slow and self.rng.random() < a.slow_prob:
            log.info("straggling: extra %.1fs delay", a.slow)
            time.sleep(a.slow)
        train_time = time.monotonic() - t0

        weights = get_weights(self.model)
        if a.corrupt_at_round == rid:
            log.warning("fault: sending NaN weights for round %d", rid)
            weights[::97] = float("nan")
        msg = ({"type": UPDATE, "worker_id": self.id,
                "round_id": rid - 1 if a.stale_at_round == rid else rid,
                "num_samples": self.num_samples, "train_loss": loss,
                "train_time_s": round(train_time, 3)}, encode_weights(weights))
        if a.disconnect_at_round == rid and rid not in self.disconnected_rounds:
            log.warning("fault: dropping connection before sending round %d update", rid)
            self.disconnected_rounds.add(rid)
            self.pending_update = msg
            raise ConnectionClosed()
        ch.send(*msg)
        if a.duplicate_at_round == rid:
            log.warning("fault: sending duplicate update for round %d", rid)
            ch.send(*msg)
        log.info("round %d: sent update (loss=%.4f, %.2fs)", rid, loss, train_time)


def parse_args(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--worker-id", type=int, required=True)
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=5555)
    p.add_argument("--data", default="data")
    p.add_argument("--partition", required=True, help="partition .npz created by prepare_data.py")
    p.add_argument("--heartbeat-interval", type=float, default=1.0)
    p.add_argument("--reconnect-timeout", type=float, default=60.0)
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--threads", type=int, default=1)
    p.add_argument("--slow", type=float, default=0.0)
    p.add_argument("--slow-prob", type=float, default=1.0)
    for flag in ("crash", "hang", "disconnect", "duplicate", "stale", "corrupt"):
        p.add_argument(f"--{flag}-at-round", type=int, default=0)
    return p.parse_args(argv)


def main():
    args = parse_args()
    logging.basicConfig(level=logging.INFO, format=f"%(asctime)s [worker {args.worker_id}] %(message)s",
                        datefmt="%H:%M:%S")
    torch.set_num_threads(args.threads)
    rc = Worker(args).run()
    logging.shutdown()
    os._exit(rc)  # skip interpreter teardown while daemon threads are blocked in recv()


if __name__ == "__main__":
    main()
