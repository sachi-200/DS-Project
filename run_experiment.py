"""Launch one coordinator plus N worker processes on this machine for one experiment.

Arguments after `--` are passed to coordinator.py unchanged. Worker faults are given as
WORKER_ID:FLAG, for example:

  python run_experiment.py --name fl_crash --partition data/partitions/iid_5.npz \\
      --fault 2:--crash-at-round=8 --fault 4:--slow=6 -- --rounds 30 --round-timeout 20

With --restart-coordinator, a coordinator that exits via --crash-after-version is
started again with --resume, and the workers reconnect to it.
"""

import argparse
import json
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

from coordinator import CRASH_EXIT_CODE

HERE = Path(__file__).resolve().parent


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--name", required=True)
    p.add_argument("--partition", required=True)
    p.add_argument("--workers", type=int, default=5)
    p.add_argument("--results", default="results")
    p.add_argument("--data", default="data")
    p.add_argument("--fault", action="append", default=[], metavar="ID:FLAG")
    p.add_argument("--worker-arg", action="append", default=[], metavar="FLAG",
                   help="extra flag for every worker, e.g. --worker-arg=--drop-late")
    p.add_argument("--seed", type=int, default=0, help="seed for the coordinator and every worker")
    p.add_argument("--restart-coordinator", action="store_true")
    p.add_argument("--restart-delay", type=float, default=3.0)
    args, coord_args = p.parse_known_args()
    if coord_args[:1] == ["--"]:
        coord_args = coord_args[1:]

    if not Path(args.partition).exists():
        p.error(f"partition {args.partition} not found; run prepare_data.py --workers {args.workers}")
    out = Path(args.results) / args.name
    if out.exists():
        shutil.rmtree(out)
    (out / "logs").mkdir(parents=True)
    port = free_port()

    faults = {}
    for spec in args.fault:
        wid, sep, flag = spec.partition(":")
        if not sep or not wid.isdigit() or not 0 <= int(wid) < args.workers:
            p.error(f"--fault {spec!r}: expected WORKER_ID:FLAG with 0 <= WORKER_ID < {args.workers}")
        faults.setdefault(int(wid), []).append(flag)
    (out / "launcher.json").write_text(json.dumps({
        "name": args.name, "partition": args.partition, "workers": args.workers, "seed": args.seed,
        "faults": {str(k): v for k, v in faults.items()}, "worker_args": args.worker_arg,
        "coordinator_args": coord_args, "restart_coordinator": args.restart_coordinator}, indent=2))

    py = [sys.executable, "-u"]
    coord_cmd = py + [str(HERE / "coordinator.py"), "--host", "127.0.0.1", "--port", str(port),
                      "--data", args.data, "--out", str(out), "--seed", str(args.seed),
                      "--expected-workers", str(args.workers)] + coord_args
    coord_log = open(out / "logs" / "coordinator.log", "w")
    coord = subprocess.Popen(coord_cmd, stdout=coord_log, stderr=subprocess.STDOUT)

    workers = []
    for i in range(args.workers):
        cmd = py + [str(HERE / "worker.py"), "--worker-id", str(i), "--host", "127.0.0.1",
                    "--port", str(port), "--data", args.data, "--partition", args.partition,
                    "--seed", str(args.seed)]
        cmd += args.worker_arg + faults.get(i, [])
        log_f = open(out / "logs" / f"worker_{i}.log", "w")
        workers.append(subprocess.Popen(cmd, stdout=log_f, stderr=subprocess.STDOUT))

    print(f"[{args.name}] coordinator on port {port}, {args.workers} workers, logs in {out}/logs")
    t0 = time.monotonic()
    while True:
        rc = coord.wait()
        if rc == CRASH_EXIT_CODE and args.restart_coordinator:
            print(f"[{args.name}] coordinator crashed; restarting in {args.restart_delay:.0f}s with --resume")
            time.sleep(args.restart_delay)
            coord = subprocess.Popen(coord_cmd + ["--resume"], stdout=coord_log, stderr=subprocess.STDOUT)
            continue
        break

    for w in workers:  # workers exit on SHUTDOWN; hung or orphaned ones are killed
        try:
            w.wait(timeout=10)
        except subprocess.TimeoutExpired:
            w.kill()
    print(f"[{args.name}] finished with exit code {rc} in {time.monotonic() - t0:.1f}s")
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
