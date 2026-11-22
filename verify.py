"""Independent sanity checks on the data and results. Needs only the standard library + numpy.

    python3 verify.py                 # uses data/ and cluster_data/
    python3 verify.py --results results --figures figures/summary.csv

Prints PASS/FAIL per check and exits 1 if anything failed.
"""
import argparse, csv, glob, json, math, os, sys
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("--data", default="data")
ap.add_argument("--partitions", default="data/partitions")
ap.add_argument("--results", default="cluster_data/results")
ap.add_argument("--summary", default="cluster_data/figures/summary.csv")
ap.add_argument("--dashboard", default="dashboard/data.js")
a = ap.parse_args()

MODEL_BYTES = 186920
FAILS = []


def check(name, ok, detail=""):
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  ({detail})" if detail else ""))
    if not ok:
        FAILS.append(name)


def f(v):
    try:
        x = float(v)
        return None if math.isnan(x) else x
    except (TypeError, ValueError):
        return None


def rows_of(run):
    return list(csv.DictReader(open(f"{a.results}/{run}/rounds.csv")))


def events_of(run):
    p = f"{a.results}/{run}/events.jsonl"
    return [json.loads(l) for l in open(p)] if os.path.exists(p) else []


def coord_cfg(run):
    for e in events_of(run):
        if e["event"] == "start":
            return e.get("config", {})
    return {}


runs = sorted(os.path.basename(p.rstrip("/")) for p in glob.glob(f"{a.results}/*/") if os.path.exists(p + "rounds.csv"))

# ---------------------------------------------------------------------------------------
print("\n1. Partitions are disjoint and match the real MNIST labels")
labels = np.frombuffer(open(f"{a.data}/MNIST/raw/train-labels-idx1-ubyte", "rb").read(), dtype=np.uint8, offset=8)
check("MNIST train set has 60000 labels", len(labels) == 60000, str(len(labels)))
for pf in sorted(glob.glob(f"{a.partitions}/*.npz")):
    n = os.path.basename(pf)[:-4]
    z = np.load(pf)
    meta = json.load(open(pf[:-4] + ".json"))
    parts = [z[k] for k in sorted(z.files)]
    allidx = np.concatenate(parts)
    disjoint = len(allidx) == len(set(allidx.tolist()))
    in_range = allidx.min() >= 0 and allidx.max() < len(labels)
    counts = [np.bincount(labels[p], minlength=10).tolist() for p in parts]
    complete = len(allidx) == len(labels)
    covered = sorted({d for c in counts for d in range(10) if c[d] > 0})
    nworkers = len(parts)
    expect_complete = not n.startswith("classes2") or nworkers * 2 >= 10   # k=2 classes per worker
    check(f"{n}: disjoint, in range, json counts match real labels", disjoint and in_range and counts == meta["class_counts"])
    check(f"{n}: covers all 60000 samples" if expect_complete else f"{n}: incomplete by design (only {nworkers} x 2 = {nworkers*2} digits)",
          complete == expect_complete, f"{len(allidx)} samples, digits {covered}")

# ---------------------------------------------------------------------------------------
print("\n2. Round-log invariants, every run")
for r in runs:
    rows = rows_of(r)
    cfg = coord_cfg(r)
    minp = cfg.get("min_participation", 3)
    ids = [int(x["round_id"]) for x in rows]
    ok_ids = all(b > a_ for a_, b in zip(ids, ids[1:]))
    ok_ver, ok_quorum, ok_inv, ok_count = True, True, True, True
    prev_ver = 0
    for x in rows:
        if x["status"] == "init":
            continue
        ver = int(x["version"]); acc = int(x["accepted"]); inv = int(x["invited"])
        if x["status"] == "committed":
            ok_ver &= ver == prev_ver + 1
            ok_quorum &= acc >= minp
        else:
            ok_ver &= ver == prev_ver
            ok_quorum &= acc < minp
        ok_inv &= acc <= inv
        ok_count &= len(x["accepted_workers"].split()) == acc
        prev_ver = ver
    bad_bytes = [x["round_id"] for x in rows if x["status"] != "init" and f(x["bytes_model_down"]) is not None
                 and int(x["invited"]) and abs(f(x["bytes_model_down"]) / (MODEL_BYTES * int(x["invited"])) - 1) > 0.01]
    check(f"{r}: ids increase, version +1 per commit/0 per abort, quorum rule, accepted<=invited, bytes=invited*model",
          ok_ids and ok_ver and ok_quorum and ok_inv and ok_count and not bad_bytes,
          f"ids={ok_ids} ver={ok_ver} quorum={ok_quorum} inv={ok_inv} cnt={ok_count} badbytes={bad_bytes[:3]}")

# ---------------------------------------------------------------------------------------
print("\n3. Dashboard data and summary.csv agree with the raw CSVs")
summ = {x["run"]: x for x in csv.DictReader(open(a.summary))} if os.path.exists(a.summary) else {}
dash = None
if os.path.exists(a.dashboard):
    dash = json.loads(open(a.dashboard).read()[len("window.FL_DATA = "):].rstrip().rstrip(";"))
for r in runs:
    rows = rows_of(r)
    com = [x for x in rows if x["status"] == "committed"]
    final = round(f(com[-1]["test_acc"]), 4)
    mb = round(sum((f(x["bytes_sent"]) or 0) + (f(x["bytes_recv"]) or 0) for x in rows) / 1e6, 1)
    if r in summ and not r.startswith("mn_"):
        s = summ[r]
        check(f"{r}: summary.csv final_acc / total_MB / aborted / rejected match raw",
              abs(float(s["final_acc"]) - final) < 1e-4 and abs(float(s["total_MB"]) - mb) < 0.11
              and int(float(s["aborted"])) == sum(x["status"] == "aborted" for x in rows)
              and int(float(s["rejected_updates"])) == sum(int(f(x["rejected"]) or 0) for x in rows),
              f"acc {final}, {mb} MB")
    if dash:
        d = dash["runs"].get(r)
        ok = d is not None and len(d["rows"]) == len(rows) and abs([q for q in d["rows"] if q["status"] == "committed"][-1]["test_acc"] - f(com[-1]["test_acc"])) < 1e-9
        check(f"{r}: dashboard data.js rows match raw rounds.csv", ok)
if dash:
    check("dashboard contains every run", set(dash["runs"]) == set(runs), f"{len(dash['runs'])} vs {len(runs)}")
cen = list(csv.DictReader(open(f"{a.results}/centralized/centralized.csv")))
if "centralized" in summ:
    check("centralized: summary.csv final_acc matches raw", abs(float(summ["centralized"]["final_acc"]) - round(f(cen[-1]["test_acc"]), 4)) < 1e-4,
          cen[-1]["test_acc"])

# ---------------------------------------------------------------------------------------
print("\n4. Centralized and FL use the same settings")
cs = json.load(open(f"{a.results}/centralized/summary.json"))["config"]
for r in runs:
    c = coord_cfg(r)
    if not c:
        print(f"  [skip] {r}: no start config recorded")
        continue
    same = all(c.get(k) == cs[k] for k in ("batch_size", "lr", "momentum", "seed", "threads")) and c.get("local_epochs") == 1
    check(f"{r}: batch {c.get('batch_size')}, lr {c.get('lr')}, momentum {c.get('momentum')}, seed {c.get('seed')}, 1 local epoch == centralized", same)
print(f"  centralized: batch {cs['batch_size']}, lr {cs['lr']}, momentum {cs['momentum']}, seed {cs['seed']}, threads {cs['threads']}, {cs['epochs']} epochs")

# ---------------------------------------------------------------------------------------
print("\n5. Straggler and minimum-participation runs behave as designed")
def rj(run):
    return [x for x in rows_of(run) if x["status"] != "init"]
def rejects(run):
    return [e for e in events_of(run) if e["event"] == "reject"]

w, t = rj("fl_straggler_wait"), rj("fl_straggler_timeout")
check("straggler_wait: every round waits for all 5, nothing rejected or aborted, rounds >= 10 s",
      all(x["accepted"] == "5" and x["status"] == "committed" and f(x["round_time_s"]) >= 10 for x in w) and not rejects("fl_straggler_wait"))
check("straggler_timeout: rounds close at the 12 s deadline without the slow worker",
      sum(x["close_reason"] == "deadline" for x in t) >= len(t) - 2 and all(abs(f(x["round_time_s"]) - 12) < 1 for x in t if x["close_reason"] == "deadline"),
      f"{sum(x['close_reason'] == 'deadline' for x in t)}/{len(t)} closed by deadline")
tr = rejects("fl_straggler_timeout")
check("straggler_timeout: the straggler's late updates are rejected as stale", len(tr) >= 15 and {e['worker'] for e in tr} == {4}
      and {e["reason"] for e in tr} <= {"stale_round", "round_closed"}, f"{len(tr)} rejects, reasons {sorted({e['reason'] for e in tr})}")
check("straggler_timeout is faster than straggler_wait", float(rows_of('fl_straggler_timeout')[-1]['elapsed_s']) < float(rows_of('fl_straggler_wait')[-1]['elapsed_s']))

ab = {}
for m in (2, 4, 5):
    run = f"fl_minpart_{m}"
    cfg_m = coord_cfg(run).get("min_participation")
    rr = rj(run)
    ab[m] = sum(x["status"] == "aborted" for x in rr)
    ok = cfg_m == m and all((int(x["accepted"]) >= m) == (x["status"] == "committed") for x in rr)
    check(f"{run}: threshold is {m}; commit iff accepted >= {m}", ok, f"{ab[m]} aborted of {len(rr)}")
check("aborts grow with the threshold (m=2 <= m=4 <= m=5)", ab[2] <= ab[4] <= ab[5], str(ab))

nohb, hb = rj("fl_worker_hang_nohb"), rj("fl_worker_hang")
check("hang without heartbeats: later rounds wait out the deadline; with heartbeats they do not",
      sum(x["close_reason"] == "deadline" for x in nohb) >= 5 and sum(x["close_reason"] == "deadline" for x in hb) <= 2,
      f"nohb {sum(x['close_reason'] == 'deadline' for x in nohb)} deadline rounds, hb {sum(x['close_reason'] == 'deadline' for x in hb)}")

# ---------------------------------------------------------------------------------------
print()
if FAILS:
    print(f"{len(FAILS)} check(s) FAILED:")
    for n in FAILS:
        print("  -", n)
    sys.exit(1)
print("All checks passed.")
