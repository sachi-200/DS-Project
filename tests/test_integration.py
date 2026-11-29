"""End-to-end round coordination: a real Coordinator over real TCP sockets, with scripted workers."""

import socket
import struct
import threading
import time

import numpy as np
import torch

import coordinator as coord_mod
from conftest import (NUM_PARAMS, REJECT, FakeWorker, RunningCoordinator, make_args, read_events,
                      read_rounds, try_register)


def start(tmp_path, *extra):
    return RunningCoordinator(make_args(tmp_path, "--heartbeat-timeout", "0", *extra))


def committed(rows):
    return [r for r in rows if r["status"] == "committed"]


def test_fedavg_end_to_end_and_metrics(tmp_path):
    rc = start(tmp_path, "--rounds", "2", "--expected-workers", "3", "--min-participation", "3")
    sizes = {0: 100, 1: 300, 2: 600}
    ws = [FakeWorker(rc.port, w, num_samples=n) for w, n in sizes.items()]  # sends value w+1
    assert rc.join() == 0
    rows = read_rounds(rc.c.out)
    assert [r["status"] for r in rows] == ["init", "committed", "committed"]
    assert [int(r["round_id"]) for r in rows] == [0, 1, 2] and rows[-1]["version"] == "2"
    assert all(r["close_reason"] == "all_replied" and r["accepted_workers"] == "0 1 2" for r in rows[1:])
    expected = sum(n * (w + 1) for w, n in sizes.items()) / sum(sizes.values())
    ck = torch.load(rc.c.ckpt_path, weights_only=False)
    np.testing.assert_allclose(ck["weights"], np.full(NUM_PARAMS, expected, np.float32), rtol=1e-6)
    # bytes: 3 models down per round, 3 up, framed
    r = rows[1]
    assert 3 * NUM_PARAMS * 4 < int(r["bytes_model_down"]) < 3 * (NUM_PARAMS * 4 + 400)
    assert 3 * NUM_PARAMS * 4 < int(r["bytes_model_up"]) < 3 * (NUM_PARAMS * 4 + 400)
    assert all(w.trains[0]["round_id"] == 1 and w.trains[1]["round_id"] == 2 for w in ws)


def test_deadline_rejects_late_update_and_proceeds_with_quorum(tmp_path):
    def late(fw, header, weights):
        def later():
            time.sleep(1.5)
            fw.send_update(header["round_id"])
        threading.Thread(target=later, daemon=True).start()

    rc = start(tmp_path, "--rounds", "3", "--expected-workers", "3", "--min-participation", "2",
               "--round-timeout", "1")
    FakeWorker(rc.port, 0)
    FakeWorker(rc.port, 1)
    FakeWorker(rc.port, 2, on_train=late)
    assert rc.join() == 0
    rows = read_rounds(rc.c.out)[1:]
    assert all(r["status"] == "committed" and r["close_reason"] == "deadline" and r["accepted"] == "2"
               for r in rows)
    rejects = [e for e in read_events(rc.c.out) if e["event"] == "reject"]
    assert rejects and {e["worker"] for e in rejects} == {2}
    assert {e["reason"] for e in rejects} <= {"stale_round", "round_closed"}


def test_abort_below_minimum_then_stop(tmp_path):
    rc = start(tmp_path, "--rounds", "5", "--expected-workers", "3", "--min-participation", "3",
               "--round-timeout", "0.5", "--max-attempts", "2")
    FakeWorker(rc.port, 0)
    FakeWorker(rc.port, 1)
    FakeWorker(rc.port, 2, on_train=FakeWorker.silent)
    assert rc.join() == 2
    rows = read_rounds(rc.c.out)[1:]
    assert [r["status"] for r in rows] == ["aborted", "aborted"]
    assert all(r["version"] == "0" and r["accepted"] == "2" for r in rows)
    assert [int(r["round_id"]) for r in rows] == [1, 2]  # a retry gets a fresh round id
    ck = torch.load(rc.c.ckpt_path, weights_only=False)
    np.testing.assert_array_equal(ck["weights"], rc.c.global_w)  # model untouched
    assert ck["version"] == 0
    stop = [e for e in read_events(rc.c.out) if e["event"] == "stop"][-1]
    assert stop["reason"] == "insufficient_participation"


def test_crashed_worker_closes_round_early(tmp_path):
    def crash(fw, header, weights):
        fw.close()

    rc = start(tmp_path, "--rounds", "2", "--expected-workers", "3", "--min-participation", "2",
               "--round-timeout", "20")
    FakeWorker(rc.port, 0)
    FakeWorker(rc.port, 1)
    FakeWorker(rc.port, 2, on_train=crash)
    t0 = time.monotonic()
    assert rc.join() == 0
    assert time.monotonic() - t0 < 10  # did not wait for the 20 s deadline
    rows = read_rounds(rc.c.out)[1:]
    assert rows[0]["close_reason"] == "workers_lost" and rows[0]["accepted"] == "2"
    assert rows[1]["invited"] == "2"  # dead worker left out of later rounds
    assert any(e["event"] == "worker_dead" and e["worker"] == 2 for e in read_events(rc.c.out))


def test_heartbeat_detects_hung_worker(tmp_path):
    rc = RunningCoordinator(make_args(tmp_path, "--rounds", "2", "--expected-workers", "3",
                                      "--min-participation", "2", "--round-timeout", "20",
                                      "--heartbeat-timeout", "1"))
    FakeWorker(rc.port, 0, heartbeat=0.2)
    FakeWorker(rc.port, 1, heartbeat=0.2)
    hung = FakeWorker(rc.port, 2, heartbeat=0.2,
                      on_train=lambda fw, h, w: fw.stop_heartbeat.set())  # silent, socket open
    t0 = time.monotonic()
    assert rc.join() == 0
    assert time.monotonic() - t0 < 10
    rows = read_rounds(rc.c.out)[1:]
    assert rows[0]["close_reason"] == "workers_lost" and rows[0]["status"] == "committed"
    dead = [e for e in read_events(rc.c.out) if e["event"] == "worker_dead"]
    assert dead[0]["worker"] == 2 and "heartbeat" in dead[0]["reason"]
    hung.close()


def test_duplicate_worker_id_refused_over_the_wire(tmp_path):
    rc = start(tmp_path, "--rounds", "1", "--expected-workers", "2", "--min-participation", "2",
               "--register-timeout", "3")
    holder = FakeWorker(rc.port, 0, heartbeat=0.2)
    reply = try_register(rc.port, 0)
    assert reply["type"] == REJECT and reply["reason"] == "worker_id_in_use"
    FakeWorker(rc.port, 1)
    assert rc.join() == 0
    assert read_rounds(rc.c.out)[1]["accepted_workers"] == "0 1"
    holder.close()


def test_reconnect_and_resend_accepted(tmp_path):
    def drop_then_resend(fw, header, weights):
        if header["round_id"] != 1:
            return fw.send_update(header["round_id"])
        def go():
            fw.ch.close()
            time.sleep(0.3)
            fw.connect()  # registers again on a new connection
            threading.Thread(target=fw._loop, daemon=True).start()
            fw.send_update(1)
        threading.Thread(target=go, daemon=True).start()

    def slow(fw, header, weights):
        # Keeps the round open while worker 1 reconnects: a round with nobody left to wait
        # for closes at once, and only an open round can accept the resent update.
        threading.Timer(1.5, fw.send_update, args=(header["round_id"],)).start()

    rc = start(tmp_path, "--rounds", "2", "--expected-workers", "2", "--min-participation", "2",
               "--round-timeout", "10")
    FakeWorker(rc.port, 0, on_train=slow)
    FakeWorker(rc.port, 1, on_train=drop_then_resend)
    assert rc.join() == 0
    rows = read_rounds(rc.c.out)[1:]
    assert rows[0]["status"] == "committed" and rows[0]["accepted_workers"] == "0 1"
    regs = [e for e in read_events(rc.c.out) if e["event"] == "register" and e["worker"] == 1]
    assert len(regs) == 2 and regs[1]["reconnect"]


def test_garbage_and_malformed_messages_do_not_crash(tmp_path):
    def evil(fw, header, weights):
        rid = header["round_id"]
        fw.send_update(rid, train_loss="abc")           # used to crash the coordinator
        fw.send_update(rid, num_samples=10 ** 9)        # inflated FedAvg weight

    rc = start(tmp_path, "--rounds", "2", "--expected-workers", "3", "--min-participation", "2")
    FakeWorker(rc.port, 0)
    FakeWorker(rc.port, 1)
    FakeWorker(rc.port, 2, on_train=evil)
    # A raw connection that sends an oversized frame and one that sends nonsense first.
    for blob in (struct.pack("!IQ", 10, 1 << 40), b"hello world, not a frame at all"):
        s = socket.create_connection(("127.0.0.1", rc.port))
        s.sendall(blob)
        s.close()
    assert rc.join() == 0
    rows = read_rounds(rc.c.out)[1:]
    assert all(r["status"] == "committed" and r["accepted_workers"] == "0 1" for r in rows)
    reasons = [e["reason"] for e in read_events(rc.c.out) if e["event"] == "reject"]
    # The first bad update counts as worker 2's answer, so the round stops waiting for it; its
    # second message is a duplicate, or round_closed if the round already finished.
    assert reasons.count("bad_train_loss") == 2
    # (the very last one can arrive after training finished, when nothing is logged)
    assert len(reasons) >= 3 and set(reasons) <= {"bad_train_loss", "duplicate", "round_closed"}


def test_resume_continues_ids_and_versions(tmp_path):
    rc = start(tmp_path, "--rounds", "2", "--expected-workers", "2", "--min-participation", "2")
    FakeWorker(rc.port, 0)
    FakeWorker(rc.port, 1)
    assert rc.join() == 0
    w_after_2 = rc.c.global_w.copy()

    args = make_args(tmp_path, "--heartbeat-timeout", "0", "--rounds", "3", "--expected-workers", "2",
                     "--min-participation", "2", "--resume")
    rc2 = RunningCoordinator(args)
    assert rc2.c.version == 2 and rc2.c.round_id == 2
    np.testing.assert_array_equal(rc2.c.global_w, w_after_2)
    FakeWorker(rc2.port, 0)
    FakeWorker(rc2.port, 1)
    assert rc2.join() == 0
    rows = read_rounds(rc2.c.out)
    assert [int(r["round_id"]) for r in rows] == [0, 1, 2, 3]  # appended, not rewritten
    assert rows[-1]["version"] == "3"
    starts = [e for e in read_events(rc2.c.out) if e["event"] == "start"]
    assert [s["resumed"] for s in starts] == [False, True]


def test_no_workers_aborts_cleanly(tmp_path):
    rc = start(tmp_path, "--rounds", "2", "--expected-workers", "1", "--register-timeout", "0.3",
               "--max-attempts", "2")
    assert rc.join() == 2
    rows = read_rounds(rc.c.out)[1:]
    assert all(r["status"] == "aborted" and r["invited"] == "0" for r in rows)


def test_port_zero_and_listen_socket_closed_after_run(tmp_path):
    rc = start(tmp_path, "--rounds", "1", "--expected-workers", "1", "--min-participation", "1")
    FakeWorker(rc.port, 0)
    assert rc.join() == 0
    assert rc.c.srv.fileno() == -1
    assert isinstance(coord_mod.CONTENT_REJECTIONS, set)
