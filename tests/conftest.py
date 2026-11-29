import socket
import sys
import threading
import time
from pathlib import Path

import numpy as np
import pytest
import torch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import coordinator as coord_mod  # noqa: E402
from fedlearn.model import MnistCNN, num_params  # noqa: E402
from fedlearn.protocol import (HEARTBEAT, REGISTER, REJECT, SHUTDOWN, TRAIN, UPDATE,  # noqa: E402
                               WELCOME, Channel, ConnectionClosed, decode_weights, encode_weights)

NUM_PARAMS = num_params(MnistCNN())


@pytest.fixture(autouse=True)
def tiny_test_set(monkeypatch):
    """The coordinator evaluates on MNIST's test set; a 50-image stand-in keeps tests fast
    and independent of the dataset files."""
    g = torch.Generator().manual_seed(0)
    x = torch.randn(50, 1, 28, 28, generator=g)
    y = torch.randint(0, 10, (50,), generator=g)
    monkeypatch.setattr(coord_mod, "load_mnist", lambda root, train: (x, y))


def make_args(tmp_path, *extra):
    return coord_mod.parse_args(["--port", "0", "--host", "127.0.0.1", "--out", str(tmp_path / "run"),
                                 "--register-timeout", "10", "--retry-backoff", "0.1", *extra])


class RunningCoordinator:
    """Runs Coordinator.run() in a background thread."""

    def __init__(self, args):
        self.c = coord_mod.Coordinator(args)
        self.rc = None
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()
        end = time.monotonic() + 5
        while not hasattr(self.c, "port"):
            if time.monotonic() > end:
                raise RuntimeError("coordinator did not start listening")
            time.sleep(0.01)
        self.port = self.c.port

    def _run(self):
        self.rc = self.c.run()

    def join(self, timeout=30):
        self.thread.join(timeout)
        assert not self.thread.is_alive(), "coordinator did not finish"
        return self.rc


class FakeWorker:
    """A scripted worker speaking the real protocol over a real socket.

    `on_train(fw, header, weights)` decides what to do with each TRAIN; the default sends
    back a constant vector equal to `value` with `num_samples`.
    """

    def __init__(self, port, wid, num_samples=100, value=None, on_train=None, heartbeat=0.0):
        self.port, self.wid, self.n = port, wid, num_samples
        self.value = float(wid + 1) if value is None else value
        self.on_train = on_train or FakeWorker.reply
        self.heartbeat = heartbeat
        self.trains, self.sent = [], []
        self.welcome = None
        self.stop_heartbeat = threading.Event()
        self.connect()
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()
        if heartbeat:
            threading.Thread(target=self._beat, daemon=True).start()

    def connect(self):
        self.ch = Channel(socket.create_connection(("127.0.0.1", self.port), timeout=10))
        self.ch.send({"type": REGISTER, "worker_id": self.wid, "num_samples": self.n})
        self.welcome, _ = self.ch.recv()
        assert self.welcome["type"] == WELCOME, self.welcome

    def _beat(self):
        while not self.stop_heartbeat.wait(self.heartbeat):
            try:
                self.ch.send({"type": HEARTBEAT, "worker_id": self.wid})
            except OSError:
                return

    def _loop(self):
        try:
            while True:
                h, p = self.ch.recv()
                if h["type"] == SHUTDOWN:
                    return
                if h["type"] == TRAIN:
                    self.trains.append(h)
                    self.on_train(self, h, decode_weights(p))
        except (OSError, ConnectionClosed):
            pass

    def send_update(self, round_id, weights=None, payload=None, **overrides):
        if payload is None:
            if weights is None:
                weights = np.full(NUM_PARAMS, self.value, dtype=np.float32)
            payload = encode_weights(weights)
        header = {"type": UPDATE, "worker_id": self.wid, "round_id": round_id,
                  "num_samples": self.n, "train_loss": 0.5, **overrides}
        self.ch.send(header, payload)
        self.sent.append(header)

    @staticmethod
    def reply(fw, header, weights):
        fw.send_update(header["round_id"])

    @staticmethod
    def silent(fw, header, weights):
        pass

    def close(self):
        self.stop_heartbeat.set()
        self.ch.close()


def try_register(port, wid, n=100):
    """Register on a fresh connection and return the coordinator's reply header."""
    ch = Channel(socket.create_connection(("127.0.0.1", port), timeout=10))
    try:
        ch.send({"type": REGISTER, "worker_id": wid, "num_samples": n})
        h, _ = ch.recv()
        return h
    finally:
        ch.close()


def read_rounds(out):
    import csv
    return list(csv.DictReader(open(out / "rounds.csv")))


def read_events(out):
    import json
    return [json.loads(line) for line in open(out / "events.jsonl")]


__all__ = ["NUM_PARAMS", "RunningCoordinator", "FakeWorker", "make_args", "try_register", "read_rounds",
           "read_events", "REJECT", "WELCOME"]
