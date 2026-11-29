"""Unit tests for the coordinator's validation, registration and FedAvg, without sockets."""

import time
from collections import Counter

import numpy as np
import pytest

import coordinator as coord_mod
from conftest import NUM_PARAMS, make_args
from fedlearn.protocol import REGISTER, REJECT, UPDATE, WELCOME, encode_weights


class FakeChannel:
    def __init__(self, peer="1.2.3.4:5"):
        self.peer, self.sent, self.closed = peer, [], False
        self.last_heard = time.monotonic()

    def send(self, header, payload=b""):
        self.sent.append(header)

    def close(self):
        self.closed = True


@pytest.fixture
def c(tmp_path):
    co = coord_mod.Coordinator(make_args(tmp_path))
    yield co
    co.rounds_file.close()
    co.events_file.close()


def register(c, wid, n=100, ch=None, **extra):
    ch = ch or FakeChannel()
    c.handle_event(("register", ch, {"v": 1, "type": REGISTER, "worker_id": wid, "num_samples": n, **extra}))
    return ch


def open_round(c, invited, round_id=5):
    c.round_id = round_id
    return {"invited": {w: c.workers[w] for w in invited}, "accepted": {}, "failed": set(),
            "rejections": Counter()}


def update(wid, rid=5, n=100, weights=None, payload=None, **extra):
    if payload is None:
        payload = encode_weights(np.full(NUM_PARAMS, 0.1, np.float32) if weights is None else weights)
    return {"v": 1, "type": UPDATE, "worker_id": wid, "round_id": rid, "num_samples": n,
            "train_loss": 0.3, **extra}, payload


def send(c, ch, rnd, header, payload):
    c.handle_event(("msg", ch, header, payload), rnd)


# ---------------------------------------------------------------- FedAvg

def test_fedavg_weights_by_sample_count():
    a, b = np.full(4, 1.0), np.full(4, 4.0)
    np.testing.assert_allclose(coord_mod.fedavg([(100, a), (300, b)]), np.full(4, 0.25 * 1 + 0.75 * 4))


def test_fedavg_single_update_is_identity_and_float32():
    w = np.random.default_rng(0).standard_normal(10).astype(np.float32)
    out = coord_mod.fedavg([(7, w)])
    assert out.dtype == np.float32
    np.testing.assert_allclose(out, w, rtol=1e-6)


def test_fedavg_rejects_empty():
    with pytest.raises(ValueError):
        coord_mod.fedavg([])
    with pytest.raises(ValueError):
        coord_mod.fedavg([(0, np.zeros(3))])


# ---------------------------------------------------------------- arguments

@pytest.mark.parametrize("bad", [["--min-participation", "0"], ["--rounds", "0"], ["--round-timeout", "0"],
                                 ["--max-attempts", "0"], ["--heartbeat-timeout", "-1"], ["--lr", "0"],
                                 ["--max-update-norm", "-1"]])
def test_validate_args_rejects(tmp_path, bad):
    with pytest.raises(SystemExit):
        coord_mod.validate_args(make_args(tmp_path, *bad))


def test_validate_args_warns_when_quorum_unreachable(tmp_path, caplog):
    coord_mod.validate_args(make_args(tmp_path, "--min-participation", "6", "--expected-workers", "5"))
    assert "no round can commit" in caplog.text


# ---------------------------------------------------------------- registration

def test_register_ok(c):
    ch = register(c, 1)
    assert ch.sent[0]["type"] == WELCOME and c.workers[1].alive and c.workers[1].num_samples == 100


@pytest.mark.parametrize("extra", [{"worker_id": -1}, {"worker_id": True}, {"worker_id": "1"},
                                   {"num_samples": 0}, {"num_samples": None}, {"num_samples": True},
                                   {"v": 2}])
def test_bad_register_refused(c, extra):
    ch = FakeChannel()
    header = {"v": 1, "type": REGISTER, "worker_id": 1, "num_samples": 100, **extra}
    c.handle_event(("register", ch, header))
    assert ch.sent[-1] == {"type": REJECT, "reason": "bad_register"} and ch.closed
    assert 1 not in c.workers


def test_duplicate_live_id_refused_and_original_kept(c):
    first = register(c, 1)
    second = register(c, 1, ch=FakeChannel("9.9.9.9:1"))
    assert second.sent[-1]["reason"] == "worker_id_in_use" and second.closed
    assert c.workers[1].channel is first and c.workers[1].alive and not first.closed


def test_reconnect_allowed_once_old_connection_is_silent(c):
    first = register(c, 1)
    first.last_heard -= c.args.heartbeat_timeout + 1  # old connection has gone quiet
    second = register(c, 1, ch=FakeChannel("9.9.9.9:1"))
    assert second.sent[-1]["type"] == WELCOME and c.workers[1].channel is second and first.closed


def test_reconnect_allowed_after_old_connection_closed(c):
    first = register(c, 1)
    c.handle_event(("closed", first))
    assert not c.workers[1].alive
    second = register(c, 1, ch=FakeChannel("9.9.9.9:1"))
    assert second.sent[-1]["type"] == WELCOME and c.workers[1].alive


def test_close_of_replaced_connection_does_not_kill_new_one(c):
    first = register(c, 1)
    first.last_heard -= 100
    register(c, 1, ch=FakeChannel("9.9.9.9:1"))
    c.handle_event(("closed", first))
    assert c.workers[1].alive


# ---------------------------------------------------------------- update validation

def rejected(c, reason):
    return any(e for e in _events(c) if e["event"] == "reject" and e["reason"] == reason)


def _events(c):
    import json
    c.events_file.flush()
    return [json.loads(line) for line in open(c.out / "events.jsonl")]


def test_valid_update_accepted(c):
    ch = register(c, 1)
    rnd = open_round(c, [1])
    send(c, ch, rnd, *update(1))
    assert 1 in rnd["accepted"] and rnd["accepted"][1][0] == 100


@pytest.mark.parametrize("change,reason", [
    ({"v": 9}, "bad_version"),
    ({"worker_id": 2}, "worker_id_mismatch"),
    ({"rid": 4}, "stale_round"),
    ({"rid": "5"}, "stale_round"),
    ({"rid": True}, "stale_round"),
    ({"rid": None}, "stale_round"),
    ({"rid": 6}, "future_round"),
    ({"n": 0}, "bad_sample_count"),
    ({"n": -3}, "bad_sample_count"),
    ({"n": True}, "bad_sample_count"),
    ({"n": "100"}, "bad_sample_count"),
    ({"n": 10 ** 6}, "sample_count_mismatch"),
    ({"train_loss": "abc"}, "bad_train_loss"),
    ({"train_loss": {"x": 1}}, "bad_train_loss"),
    ({"train_loss": None}, "bad_train_loss"),
    ({"train_loss": float("inf")}, "bad_train_loss"),
    ({"train_loss": True}, "bad_train_loss"),
    ({"payload": b"\x00" * 12}, "bad_shape"),
    ({"payload": b"\x00" * (4 * NUM_PARAMS + 1)}, "bad_shape"),
    ({"weights": np.full(NUM_PARAMS, np.nan, np.float32)}, "non_finite"),
    ({"weights": np.full(NUM_PARAMS, np.inf, np.float32)}, "non_finite"),
])
def test_rejections(c, change, reason):
    ch = register(c, 1)
    register(c, 2)
    rnd = open_round(c, [1, 2])
    kw = {k: change.pop(k) for k in ("rid", "n", "weights", "payload") if k in change}
    header, payload = update(1, **kw)
    header.update(change)
    send(c, ch, rnd, header, payload)  # must never raise
    assert rnd["accepted"] == {} and rnd["rejections"] == Counter({reason: 1})
    assert rejected(c, reason)
    if reason in coord_mod.CONTENT_REJECTIONS:
        assert 1 in rnd["failed"]  # answered badly: the round stops waiting for it


def test_round_closed(c):
    ch = register(c, 1)
    c.round_id = 5
    send(c, ch, None, *update(1, rid=5))
    assert rejected(c, "round_closed")


def test_not_invited(c):
    register(c, 1)
    ch3 = register(c, 3)  # joined after the round started
    rnd = open_round(c, [1])
    send(c, ch3, rnd, *update(3))
    assert rnd["rejections"] == Counter({"not_invited": 1})


def test_duplicate_after_accept(c):
    ch = register(c, 1)
    rnd = open_round(c, [1])
    send(c, ch, rnd, *update(1))
    send(c, ch, rnd, *update(1))
    assert len(rnd["accepted"]) == 1 and rnd["rejections"] == Counter({"duplicate": 1})


def test_valid_update_after_bad_one_is_duplicate(c):
    ch = register(c, 1)
    rnd = open_round(c, [1])
    send(c, ch, rnd, *update(1, weights=np.full(NUM_PARAMS, np.nan, np.float32)))
    send(c, ch, rnd, *update(1))
    assert rnd["accepted"] == {} and rnd["rejections"] == Counter({"non_finite": 1, "duplicate": 1})


def test_update_too_large(tmp_path):
    co = coord_mod.Coordinator(make_args(tmp_path, "--max-update-norm", "1.0"))
    ch = register(co, 1)
    rnd = open_round(co, [1])
    send(co, ch, rnd, *update(1, weights=co.global_w + 10.0))
    assert rnd["rejections"] == Counter({"update_too_large": 1})
    ch2 = register(co, 2)
    rnd2 = open_round(co, [1, 2])
    send(co, ch2, rnd2, *update(2, weights=co.global_w + 1e-4))
    assert 2 in rnd2["accepted"]
    co.rounds_file.close()
    co.events_file.close()


def test_resent_update_on_new_connection_accepted(c):
    first = register(c, 1)
    rnd = open_round(c, [1])
    c.handle_event(("closed", first), rnd)
    second = register(c, 1, ch=FakeChannel("9.9.9.9:1"))
    send(c, second, rnd, *update(1))
    assert 1 in rnd["accepted"]
