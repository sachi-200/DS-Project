"""Length-prefixed TCP message framing between the coordinator and workers.

Frame layout:  [u32 header_len][u64 payload_len][JSON header][payload bytes]

The JSON header carries the protocol version, message type, worker id, round id,
sample count and so on. The payload, when present, is the model as raw
little-endian float32. Nothing is unpickled, so a malformed or hostile peer can
at worst send a message that fails validation.
"""

import json
import socket
import struct
import threading
from collections import defaultdict

import numpy as np

PROTOCOL_VERSION = 1

# Message types
REGISTER = "REGISTER"    # worker -> coordinator: worker_id, num_samples
WELCOME = "WELCOME"      # coordinator -> worker: accepted registration
REJECT = "REJECT"        # coordinator -> worker: registration refused (reason), connection closes
TRAIN = "TRAIN"          # coordinator -> worker: round_id, hyperparameters + global model
UPDATE = "UPDATE"        # worker -> coordinator: round_id, num_samples, train_loss + local model
HEARTBEAT = "HEARTBEAT"  # worker -> coordinator: liveness signal
SHUTDOWN = "SHUTDOWN"    # coordinator -> worker: training finished

_PREFIX = struct.Struct("!IQ")
MAX_HEADER_BYTES = 1 << 20
MAX_PAYLOAD_BYTES = 256 << 20


class ConnectionClosed(Exception):
    pass


class ProtocolError(Exception):
    pass


def encode_weights(vec: np.ndarray) -> bytes:
    return np.asarray(vec, dtype="<f4").tobytes()


def decode_weights(payload: bytes) -> np.ndarray:
    return np.frombuffer(payload, dtype="<f4")


class ByteCounter:
    """Thread-safe byte totals, keyed by (direction, message type)."""

    def __init__(self):
        self._lock = threading.Lock()
        self._totals = defaultdict(int)

    def add(self, direction: str, msg_type: str, n: int) -> None:
        with self._lock:
            self._totals[(direction, msg_type)] += n

    def snapshot(self) -> dict:
        with self._lock:
            return dict(self._totals)

    @staticmethod
    def diff(after: dict, before: dict) -> dict:
        return {k: v - before.get(k, 0) for k, v in after.items() if v - before.get(k, 0)}


class Channel:
    """One TCP connection. send() is thread-safe; recv() must have a single reader."""

    def __init__(self, sock: socket.socket, counter: ByteCounter = None):
        self.sock = sock
        self.counter = counter
        self._send_lock = threading.Lock()
        self.peer = "%s:%s" % sock.getpeername()[:2]
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

    def send(self, header: dict, payload: bytes = b"") -> int:
        header = {"v": PROTOCOL_VERSION, **header}
        raw = json.dumps(header).encode()
        prefix = _PREFIX.pack(len(raw), len(payload))
        with self._send_lock:
            self.sock.sendall(prefix + raw)
            if payload:
                self.sock.sendall(payload)
        n = len(prefix) + len(raw) + len(payload)
        if self.counter:
            self.counter.add("sent", header.get("type", "?"), n)
        return n

    def recv(self):
        hlen, plen = _PREFIX.unpack(self._recv_exact(_PREFIX.size))
        if hlen > MAX_HEADER_BYTES or plen > MAX_PAYLOAD_BYTES:
            raise ProtocolError(f"frame too large (header={hlen}, payload={plen})")
        try:
            header = json.loads(self._recv_exact(hlen))
        except ValueError as e:
            raise ProtocolError(f"bad header: {e}") from e
        if not isinstance(header, dict):
            raise ProtocolError("header is not an object")
        payload = self._recv_exact(plen) if plen else b""
        if self.counter:
            self.counter.add("recv", str(header.get("type", "?")), _PREFIX.size + hlen + plen)
        return header, payload

    def _recv_exact(self, n: int) -> bytes:
        buf = bytearray(n)
        view = memoryview(buf)
        got = 0
        while got < n:
            r = self.sock.recv_into(view[got:], n - got)
            if r == 0:
                raise ConnectionClosed()
            got += r
        return bytes(buf)

    def close(self) -> None:
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.sock.close()
