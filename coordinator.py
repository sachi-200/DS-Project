"""Federated-learning coordinator.

Runs the round state machine:
  1. start    - bump round_id, send the global model to every live worker, start a deadline
  2. collect  - validate each UPDATE (round id, duplicate, version, sample count, NaN/inf)
  3. close    - when every invited live worker has replied, or the deadline passes
  4. decide   - aggregate if >= min_participation valid updates, else abort and retry
  5. aggregate- sample-weighted FedAvg over accepted updates only, then checkpoint

Liveness comes from worker heartbeats: a worker that is silent for longer than
--heartbeat-timeout is treated as dead, so the round stops waiting for it and it is
left out of later rounds until it reconnects.
"""

import argparse
import csv
import json
import logging
import os
import queue
import socket
import threading
import time
from collections import Counter
from pathlib import Path

import numpy as np
import torch

from fedlearn.data import load_mnist
from fedlearn.model import MnistCNN, evaluate, get_weights, set_weights
from fedlearn.protocol import (HEARTBEAT, PROTOCOL_VERSION, REGISTER, SHUTDOWN, TRAIN, UPDATE,
                               WELCOME, ByteCounter, Channel, ConnectionClosed, ProtocolError,
                               decode_weights, encode_weights)

CRASH_EXIT_CODE = 3  # used by --crash-after-version so the launcher knows to restart us
log = logging.getLogger("coordinator")

ROUND_FIELDS = ["round_id", "version", "status", "close_reason", "invited", "accepted",
                "rejected", "rejections", "accepted_workers", "samples", "train_loss",
                "test_loss", "test_acc", "round_time_s", "elapsed_s", "bytes_sent",
                "bytes_recv", "bytes_model_down", "bytes_model_up", "bytes_heartbeat"]


class WorkerConn:
    def __init__(self, worker_id, channel, num_samples):
        self.worker_id = worker_id
        self.channel = channel
        self.num_samples = num_samples
        self.alive = True


class Coordinator:
    def __init__(self, args):
        self.args = args
        self.out = Path(args.out)
        self.out.mkdir(parents=True, exist_ok=True)
        self.ckpt_path = self.out / "checkpoint.pt"
        self.events = queue.Queue()      # filled by reader threads, drained by the main thread
        self.counter = ByteCounter()
        self.workers = {}                # worker_id -> WorkerConn (main thread only)

        torch.manual_seed(args.seed)
        self.model = MnistCNN()
        self.global_w = get_weights(self.model)
        self.num_params = len(self.global_w)
        self.round_id = 0                # increases on every attempt, committed or not
        self.version = 0                 # number of committed aggregations
        self.start_wall = time.time()

        resumed = args.resume and self.ckpt_path.exists()
        if resumed:
            ck = torch.load(self.ckpt_path, weights_only=False)
            self.global_w = ck["weights"]
            self.round_id, self.version, self.start_wall = ck["round_id"], ck["version"], ck["start_wall"]
        self.test_x, self.test_y = load_mnist(args.data, train=False)

        self.rounds_file = open(self.out / "rounds.csv", "a" if resumed else "w", newline="")
        self.rounds_csv = csv.DictWriter(self.rounds_file, fieldnames=ROUND_FIELDS)
        if not resumed:
            self.rounds_csv.writeheader()
        self.events_file = open(self.out / "events.jsonl", "a" if resumed else "w")
        self.log_event("start", resumed=resumed, round_id=self.round_id, version=self.version,
                       config=vars(args))
        if resumed:
            log.info("resumed from checkpoint: version=%d round_id=%d", self.version, self.round_id)

    # ------------------------------------------------------------------ logging / persistence

    def log_event(self, event, **fields):
        rec = {"t": round(time.time() - self.start_wall, 3), "event": event, **fields}
        self.events_file.write(json.dumps(rec, default=str) + "\n")
        self.events_file.flush()

    def save_checkpoint(self):
        tmp = self.ckpt_path.with_suffix(".tmp")
        torch.save({"weights": self.global_w, "round_id": self.round_id,
                    "version": self.version, "start_wall": self.start_wall}, tmp)
        os.replace(tmp, self.ckpt_path)  # atomic: a crash never leaves a half-written checkpoint

    # ------------------------------------------------------------------ networking

    def serve(self):
        srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        srv.bind((self.args.host, self.args.port))
        srv.listen(64)
        log.info("listening on %s:%d", self.args.host, self.args.port)
        threading.Thread(target=self._accept_loop, args=(srv,), daemon=True).start()

    def _accept_loop(self, srv):
        while True:
            sock, _ = srv.accept()
            threading.Thread(target=self._reader, args=(sock,), daemon=True).start()

    def _reader(self, sock):
        """One thread per connection: parse frames and hand them to the main thread."""
        try:
            ch = Channel(sock, self.counter)
        except OSError:
            sock.close()
            return
        try:
            header, _ = ch.recv()
            ch.last_heard = time.monotonic()
            if header.get("type") != REGISTER:
                raise ProtocolError("first message must be REGISTER")
            self.events.put(("register", ch, header))
            while True:
                header, payload = ch.recv()
                ch.last_heard = time.monotonic()
                if header.get("type") != HEARTBEAT:
                    self.events.put(("msg", ch, header, payload))
        except (ConnectionClosed, OSError, ProtocolError) as e:
            if isinstance(e, ProtocolError):
                log.warning("protocol error from %s: %s", ch.peer, e)
        finally:
            ch.close()
            self.events.put(("closed", ch))

    def _live_workers(self):
        return [w for w in self.workers.values() if w.alive]

    def _mark_dead(self, w, reason):
        if w.alive:
            w.alive = False
            log.warning("worker %d marked dead (%s)", w.worker_id, reason)
            self.log_event("worker_dead", worker=w.worker_id, reason=reason)
            w.channel.close()

    def check_heartbeats(self):
        if self.args.heartbeat_timeout <= 0:
            return
        now = time.monotonic()
        for w in self._live_workers():
            if now - w.channel.last_heard > self.args.heartbeat_timeout:
                self._mark_dead(w, f"no heartbeat for {now - w.channel.last_heard:.1f}s")

    # ------------------------------------------------------------------ event handling

    def handle_event(self, ev, rnd=None):
        """Apply one reader event. `rnd` is the open round's state, or None between rounds."""
        kind, ch = ev[0], ev[1]
        if kind == "register":
            header = ev[2]
            wid, n = header.get("worker_id"), header.get("num_samples")
            if header.get("v") != PROTOCOL_VERSION or not isinstance(wid, int):
                log.warning("bad REGISTER from %s: %s", ch.peer, header)
                ch.close()
                return
            old = self.workers.get(wid)
            if old is not None and old.channel is not ch:
                old.alive = False
                old.channel.close()
            ch.worker_id = wid
            self.workers[wid] = WorkerConn(wid, ch, n)
            try:
                ch.send({"type": WELCOME, "worker_id": wid, "round_id": self.round_id})
            except OSError:
                pass
            log.info("worker %d registered from %s (%s samples)%s", wid, ch.peer, n,
                     " [reconnect]" if old else "")
            self.log_event("register", worker=wid, peer=ch.peer, num_samples=n, reconnect=old is not None)
        elif kind == "closed":
            w = self.workers.get(getattr(ch, "worker_id", None))
            if w is not None and w.channel is ch:
                self._mark_dead(w, "connection closed")
        elif kind == "msg":
            header, payload = ev[2], ev[3]
            if header.get("type") == UPDATE:
                self._handle_update(ch, header, payload, rnd)
            else:
                log.warning("unexpected message type %r from %s", header.get("type"), ch.peer)

    def _handle_update(self, ch, header, payload, rnd):
        wid = header.get("worker_id")
        reason, weights = self._validate(ch, header, payload, rnd)
        if reason:
            if rnd is not None:
                rnd["rejections"][reason] += 1
                if reason in ("bad_sample_count", "bad_shape", "non_finite"):
                    rnd["failed"].add(wid)  # it answered this round, just badly: stop waiting for it
            log.info("rejected update from worker %s for round %s: %s", wid, header.get("round_id"), reason)
            self.log_event("reject", worker=wid, msg_round=header.get("round_id"),
                           current_round=self.round_id, reason=reason)
            return
        rnd["accepted"][wid] = (header["num_samples"], weights, float(header.get("train_loss", "nan")))
        self.log_event("accept", worker=wid, round_id=self.round_id, num_samples=header["num_samples"],
                       train_time_s=header.get("train_time_s"))

    def _validate(self, ch, header, payload, rnd):
        if header.get("v") != PROTOCOL_VERSION:
            return "bad_version", None
        wid, rid = header.get("worker_id"), header.get("round_id")
        if wid != getattr(ch, "worker_id", None):
            return "worker_id_mismatch", None
        if not isinstance(rid, int) or rid < self.round_id:
            return "stale_round", None
        if rnd is None:
            return "round_closed", None  # right round, but it already closed (arrived after deadline)
        if rid > self.round_id:
            return "future_round", None
        if wid not in rnd["invited"]:
            return "not_invited", None
        if wid in rnd["accepted"]:
            return "duplicate", None
        n = header.get("num_samples")
        if not isinstance(n, int) or isinstance(n, bool) or n <= 0:
            return "bad_sample_count", None
        if len(payload) != 4 * self.num_params:
            return "bad_shape", None
        weights = decode_weights(payload)
        if not np.isfinite(weights).all():
            return "non_finite", None
        return None, weights

    def pump_events(self, seconds):
        """Process events for a while outside any round (registrations, late messages)."""
        end = time.monotonic() + seconds
        while True:
            remaining = end - time.monotonic()
            try:
                ev = self.events.get(timeout=max(0.0, min(0.2, remaining)))
                self.handle_event(ev)
            except queue.Empty:
                pass
            self.check_heartbeats()
            if remaining <= 0:
                return

    # ------------------------------------------------------------------ rounds

    def wait_for_workers(self):
        log.info("waiting up to %.0fs for %d workers", self.args.register_timeout, self.args.expected_workers)
        end = time.monotonic() + self.args.register_timeout
        while len(self._live_workers()) < self.args.expected_workers and time.monotonic() < end:
            self.pump_events(0.2)
        log.info("%d workers registered", len(self._live_workers()))

    def run_round(self):
        a = self.args
        self.pump_events(0)  # take in registrations / disconnects that arrived between rounds
        self.round_id += 1
        self.save_checkpoint()  # persist round_id so a restarted coordinator never reuses one
        rnd = {"invited": {}, "accepted": {}, "failed": set(), "rejections": Counter()}
        bytes_before = self.counter.snapshot()
        t0 = time.monotonic()
        deadline = t0 + a.round_timeout

        header = {"type": TRAIN, "round_id": self.round_id, "version": self.version,
                  "epochs": a.local_epochs, "batch_size": a.batch_size, "lr": a.lr,
                  "momentum": a.momentum, "timeout_s": a.round_timeout}
        payload = encode_weights(self.global_w)
        for w in self._live_workers():
            try:
                w.channel.send(header, payload)
                rnd["invited"][w.worker_id] = w
            except OSError:
                self._mark_dead(w, "send failed")
        log.info("round %d (version %d): invited workers %s", self.round_id, self.version,
                 sorted(rnd["invited"]))

        while True:
            # Workers we can still hear from: invited, not yet accepted, and alive on any
            # connection (a worker that reconnects mid-round may resend its update).
            pending = [wid for wid in rnd["invited"]
                       if wid not in rnd["accepted"] and wid not in rnd["failed"]
                       and wid in self.workers and self.workers[wid].alive]
            if not pending:
                close_reason = "all_replied"
                break
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                close_reason = "deadline"
                break
            try:
                self.handle_event(self.events.get(timeout=min(0.2, remaining)), rnd)
            except queue.Empty:
                pass
            self.check_heartbeats()
        round_time = time.monotonic() - t0

        accepted = rnd["accepted"]
        committed = len(accepted) >= a.min_participation
        train_loss = test_loss = test_acc = float("nan")
        samples = sum(n for n, _, _ in accepted.values())
        if committed:
            # FedAvg: weights renormalized over the accepted updates only.
            new_w = np.zeros(self.num_params, dtype=np.float64)
            for n, w, _ in accepted.values():
                new_w += (n / samples) * w
            self.global_w = new_w.astype(np.float32)
            train_loss = sum(n * l for n, _, l in accepted.values()) / samples
            self.version += 1
            set_weights(self.model, self.global_w)
            test_loss, test_acc = evaluate(self.model, self.test_x, self.test_y)
            self.save_checkpoint()

        traffic = ByteCounter.diff(self.counter.snapshot(), bytes_before)
        row = {
            "round_id": self.round_id, "version": self.version,
            "status": "committed" if committed else "aborted", "close_reason": close_reason,
            "invited": len(rnd["invited"]), "accepted": len(accepted),
            "rejected": sum(rnd["rejections"].values()),
            "rejections": json.dumps(dict(rnd["rejections"])),
            "accepted_workers": " ".join(str(w) for w in sorted(accepted)),
            "samples": samples, "train_loss": train_loss, "test_loss": test_loss, "test_acc": test_acc,
            "round_time_s": round(round_time, 3), "elapsed_s": round(time.time() - self.start_wall, 3),
            "bytes_sent": sum(v for (d, _), v in traffic.items() if d == "sent"),
            "bytes_recv": sum(v for (d, _), v in traffic.items() if d == "recv"),
            "bytes_model_down": traffic.get(("sent", TRAIN), 0),
            "bytes_model_up": traffic.get(("recv", UPDATE), 0),
            "bytes_heartbeat": traffic.get(("recv", HEARTBEAT), 0),
        }
        self.rounds_csv.writerow(row)
        self.rounds_file.flush()
        self.log_event("round_end", **{k: row[k] for k in ("round_id", "version", "status",
                                                           "close_reason", "accepted", "round_time_s")})
        if committed:
            log.info("round %d committed -> version %d: %d/%d updates, acc=%.4f loss=%.4f, %.2fs (%s)",
                     self.round_id, self.version, len(accepted), len(rnd["invited"]), test_acc,
                     test_loss, round_time, close_reason)
        else:
            log.warning("round %d aborted: only %d valid updates (< %d), %.2fs (%s)", self.round_id,
                        len(accepted), a.min_participation, round_time, close_reason)
        return committed

    def initial_eval(self):
        set_weights(self.model, self.global_w)
        loss, acc = evaluate(self.model, self.test_x, self.test_y)
        self.rounds_csv.writerow({k: "" for k in ROUND_FIELDS} | {
            "round_id": 0, "version": 0, "status": "init", "test_loss": loss, "test_acc": acc,
            "elapsed_s": 0.0, "bytes_sent": 0, "bytes_recv": 0})
        self.rounds_file.flush()

    def shutdown_workers(self, reason):
        for w in self._live_workers():
            try:
                w.channel.send({"type": SHUTDOWN, "reason": reason})
            except OSError:
                pass

    def run(self):
        a = self.args
        self.serve()
        fresh = self.version == 0 and self.round_id == 0
        self.wait_for_workers()
        if fresh:
            self.start_wall = time.time()  # elapsed time counts training, not worker start-up
            self.initial_eval()
        failures = 0
        while self.version < a.rounds:
            if self.run_round():
                failures = 0
                if a.crash_after_version and self.version == a.crash_after_version:
                    log.error("simulated coordinator crash after version %d", self.version)
                    self.log_event("simulated_crash", version=self.version)
                    os._exit(CRASH_EXIT_CODE)
            else:
                failures += 1
                if failures >= a.max_attempts:
                    log.error("stopping: %d consecutive rounds without minimum participation", failures)
                    self.log_event("stop", reason="insufficient_participation", version=self.version)
                    self.shutdown_workers("insufficient participation")
                    return 2
                self.pump_events(a.retry_backoff)  # give crashed workers a chance to reconnect
        log.info("training finished: %d committed versions in %d rounds", self.version, self.round_id)
        self.log_event("stop", reason="done", version=self.version)
        self.shutdown_workers("done")
        time.sleep(0.5)  # let SHUTDOWN frames drain before the process exits
        return 0


def parse_args(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=5555)
    p.add_argument("--data", default="data", help="MNIST root (only the test set is used here)")
    p.add_argument("--out", default="results/run", help="directory for rounds.csv, events.jsonl, checkpoint")
    p.add_argument("--rounds", type=int, default=30, help="number of committed rounds to train for")
    p.add_argument("--expected-workers", type=int, default=5)
    p.add_argument("--register-timeout", type=float, default=60.0)
    p.add_argument("--min-participation", type=int, default=3)
    p.add_argument("--round-timeout", type=float, default=30.0, help="per-round deadline in seconds")
    p.add_argument("--max-attempts", type=int, default=5, help="consecutive aborted rounds before giving up")
    p.add_argument("--retry-backoff", type=float, default=2.0)
    p.add_argument("--heartbeat-timeout", type=float, default=5.0, help="0 disables failure detection")
    p.add_argument("--local-epochs", type=int, default=1)
    p.add_argument("--batch-size", type=int, default=32)
    p.add_argument("--lr", type=float, default=0.05)
    p.add_argument("--momentum", type=float, default=0.0)
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--threads", type=int, default=1)
    p.add_argument("--resume", action="store_true", help="continue from checkpoint.pt in --out")
    p.add_argument("--crash-after-version", type=int, default=0,
                   help="fault injection: exit abruptly after committing this version")
    return p.parse_args(argv)


def main():
    args = parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [coordinator] %(message)s",
                        datefmt="%H:%M:%S")
    torch.set_num_threads(args.threads)
    raise SystemExit(Coordinator(args).run())


if __name__ == "__main__":
    main()
