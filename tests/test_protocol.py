import socket
import struct

import numpy as np
import pytest

from fedlearn.protocol import (MAX_PAYLOAD_BYTES, ByteCounter, Channel, ConnectionClosed, ProtocolError,
                               decode_weights, encode_weights)


@pytest.fixture
def pair():
    a, b = socket.socketpair()
    # socketpair is AF_UNIX: getpeername() returns a path string, which Channel cannot split
    # into host:port, so build Channels by hand around the sockets.
    def chan(s, counter=None):
        c = Channel.__new__(Channel)
        import threading
        c.sock, c.counter, c._send_lock, c.peer = s, counter, threading.Lock(), "local"
        return c
    ca, cb = chan(a, ByteCounter()), chan(b, ByteCounter())
    yield ca, cb
    ca.close()
    cb.close()


def test_roundtrip_header_and_payload(pair):
    a, b = pair
    w = np.arange(10, dtype=np.float32)
    n = a.send({"type": "UPDATE", "round_id": 3}, encode_weights(w))
    h, p = b.recv()
    assert h == {"v": 1, "type": "UPDATE", "round_id": 3}
    np.testing.assert_array_equal(decode_weights(p), w)
    assert n == 12 + len(b'{"v": 1, "type": "UPDATE", "round_id": 3}') + 40


def test_empty_payload(pair):
    a, b = pair
    a.send({"type": "HEARTBEAT"})
    h, p = b.recv()
    assert h["type"] == "HEARTBEAT" and p == b""


def test_byte_counting_both_sides(pair):
    a, b = pair
    sent = a.send({"type": "TRAIN"}, b"\x00" * 400)
    b.recv()
    assert a.counter.snapshot() == {("sent", "TRAIN"): sent}
    assert b.counter.snapshot() == {("recv", "TRAIN"): sent}


def test_counter_diff():
    assert ByteCounter.diff({("sent", "A"): 10, ("recv", "B"): 5}, {("sent", "A"): 4, ("recv", "B"): 5}) \
        == {("sent", "A"): 6}


def test_oversized_frame_rejected_without_reading_it(pair):
    a, b = pair
    a.sock.sendall(struct.pack("!IQ", 10, MAX_PAYLOAD_BYTES + 1))
    with pytest.raises(ProtocolError, match="too large"):
        b.recv()


def test_bad_json_header(pair):
    a, b = pair
    a.sock.sendall(struct.pack("!IQ", 5, 0) + b"{nope")
    with pytest.raises(ProtocolError, match="bad header"):
        b.recv()


def test_header_must_be_object(pair):
    a, b = pair
    a.sock.sendall(struct.pack("!IQ", 2, 0) + b"[]")
    with pytest.raises(ProtocolError, match="not an object"):
        b.recv()


def test_eof_mid_frame_is_connection_closed(pair):
    a, b = pair
    a.sock.sendall(struct.pack("!IQ", 100, 0) + b'{"v"')
    a.sock.shutdown(socket.SHUT_WR)
    with pytest.raises(ConnectionClosed):
        b.recv()


def test_weights_are_little_endian_float32():
    assert encode_weights(np.array([1.0])) == struct.pack("<f", 1.0)
