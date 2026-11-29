"""Worker behaviour that does not need a coordinator: resend after a failed send, --drop-late."""

import time

import numpy as np
import pytest
import torch

import worker as worker_mod
from fedlearn.model import MnistCNN, get_weights
from fedlearn.protocol import ConnectionClosed, decode_weights, encode_weights


@pytest.fixture
def w(monkeypatch):
    g = torch.Generator().manual_seed(0)
    x, y = torch.randn(64, 1, 28, 28, generator=g), torch.randint(0, 10, (64,), generator=g)
    monkeypatch.setattr(worker_mod, "shard_tensors", lambda root, part, wid: (x, y))

    def make(*extra):
        return worker_mod.Worker(worker_mod.parse_args(["--worker-id", "1", "--partition", "x.npz", *extra]))
    return make


class RecordingChannel:
    def __init__(self, fail=False):
        self.sent, self.fail = [], fail

    def send(self, header, payload=b""):
        if self.fail:
            raise BrokenPipeError("peer gone")
        self.sent.append((header, payload))


def train_header(rid=3, timeout=30.0):
    return {"type": "TRAIN", "round_id": rid, "version": 2, "epochs": 1, "batch_size": 16, "lr": 0.05,
            "momentum": 0.0, "timeout_s": timeout}


def payload():
    return encode_weights(get_weights(MnistCNN()))


def test_sends_update_with_round_and_sample_count(w):
    wk, ch = w(), RecordingChannel()
    wk.train_round(ch, train_header(), payload())
    (h, p), = ch.sent
    assert h["type"] == "UPDATE" and h["round_id"] == 3 and h["num_samples"] == 64
    assert np.isfinite(decode_weights(p)).all() and wk.pending_update is None


def test_failed_send_keeps_update_for_resend(w):
    wk = w()
    with pytest.raises(OSError):
        wk.train_round(RecordingChannel(fail=True), train_header(), payload())
    assert wk.pending_update is not None and wk.pending_update[0]["round_id"] == 3


def test_connection_closed_during_training_keeps_update(w):
    wk, ch = w(), RecordingChannel()
    with pytest.raises(ConnectionClosed):
        wk.train_round(ch, train_header(), payload(), closed=lambda: True)
    assert ch.sent == [] and wk.pending_update[0]["round_id"] == 3


def test_drop_late_skips_upload_after_deadline(w):
    wk, ch = w("--drop-late", "--slow", "5"), RecordingChannel()
    t0 = time.monotonic()
    wk.train_round(ch, train_header(timeout=0.3), payload(), received=time.monotonic())
    assert ch.sent == [] and time.monotonic() - t0 < 3  # slept only until the deadline


def test_without_drop_late_the_late_update_is_still_sent(w):
    wk, ch = w("--slow", "0.4"), RecordingChannel()
    wk.train_round(ch, train_header(timeout=0.1), payload(), received=time.monotonic())
    assert len(ch.sent) == 1


def test_stale_and_corrupt_faults(w):
    wk, ch = w("--stale-at-round", "3", "--corrupt-at-round", "3"), RecordingChannel()
    wk.train_round(ch, train_header(rid=3), payload())
    (h, p), = ch.sent
    assert h["round_id"] == 2 and not np.isfinite(decode_weights(p)).all()
