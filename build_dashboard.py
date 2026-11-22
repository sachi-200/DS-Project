"""Bakes cluster_data/ results into dashboard/data.js so dashboard/index.html opens offline.

    python3 build_dashboard.py [--src cluster_data] [--out dashboard/data.js]
"""
import argparse, csv, glob, json, math, os

p = argparse.ArgumentParser()
p.add_argument("--src", default="cluster_data")
p.add_argument("--out", default="dashboard/data.js")
p.add_argument("--partitions", default="data/partitions")
a = p.parse_args()

KEEP = {"reject", "worker_dead", "simulated_crash", "start", "stop", "register", "round_end"}
LOG_LINES = 400
COORD_LOG_LINES = 3000


def num(v):
    if v in ("", None):
        return None
    try:
        f = float(v)
    except ValueError:
        return v
    return None if math.isnan(f) else f


def read_log(path, limit=LOG_LINES):
    try:
        lines = open(path, errors="replace").read().splitlines()
    except OSError:
        return ""
    if len(lines) > limit:
        lines = lines[:limit // 2] + [f"... [{len(lines) - limit} lines omitted] ..."] + lines[-limit // 2:]
    return "\n".join(lines)


runs = {}
for d in sorted(glob.glob(f"{a.src}/results/*/")):
    name = os.path.basename(d.rstrip("/"))
    if name == "centralized" or not os.path.exists(d + "rounds.csv"):
        continue
    rows = [{k: num(v) for k, v in r.items()} for r in csv.DictReader(open(d + "rounds.csv"))]
    events, config = [], {}
    if os.path.exists(d + "events.jsonl"):
        for line in open(d + "events.jsonl"):
            e = json.loads(line)
            if e.get("event") == "start" and not config:
                config = e.get("config", {})
            if e.get("event") in KEEP:
                e.pop("config", None)
                events.append(e)
    launcher = json.load(open(d + "launcher.json")) if os.path.exists(d + "launcher.json") else {}
    logs = {os.path.basename(f): read_log(f, COORD_LOG_LINES if os.path.basename(f) == "coordinator.log" else LOG_LINES) for f in sorted(glob.glob(d + "logs/*.log"))}
    part = os.path.basename(launcher.get("partition", "")).replace(".npz", "")
    runs[name] = {"rows": rows, "events": events, "launcher": launcher, "logs": logs, "config": config, "partition": part}

cen_dir = f"{a.src}/results/centralized/"
cen = {"rows": [{k: num(v) for k, v in r.items()} for r in csv.DictReader(open(cen_dir + "centralized.csv"))],
       "summary": json.load(open(cen_dir + "summary.json"))}

parts = {}
for f in sorted(glob.glob(f"{a.partitions}/*.json")):
    parts[os.path.basename(f)[:-5]] = json.load(open(f))

summary = [{k: num(v) for k, v in r.items()} for r in csv.DictReader(open(f"{a.src}/figures/summary.csv"))]
slurm = {os.path.basename(f): open(f, errors="replace").read()[-6000:] for f in glob.glob(f"{a.src}/slurm-*.out")}
import re
for txt in slurm.values():   # multi-node runs have no launcher.json: take the partition from the Slurm output
    m = re.search(r"partition data/partitions/(\S+?)\.npz, output in results/(\S+)", txt)
    if m and m.group(2) in runs and not runs[m.group(2)]["partition"]:
        runs[m.group(2)]["partition"] = m.group(1)

os.makedirs(os.path.dirname(a.out), exist_ok=True)
with open(a.out, "w") as f:
    f.write("window.FL_DATA = " + json.dumps({"runs": runs, "centralized": cen, "partitions": parts,
                                               "summary": summary, "slurm": slurm}, separators=(",", ":")) + ";\n")
print(f"wrote {a.out}: {len(runs)} runs, {os.path.getsize(a.out)/1024:.0f} KB")
