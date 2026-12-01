"""Turn results/* into figures and a summary table for the report.

  python plot_results.py --results results --figures figures --target-acc 0.97

Produces figures/*.png and figures/summary.csv (also printed as a Markdown table).
Missing runs are skipped, so this works on a partial set of experiments.
"""

import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from matplotlib.colors import LinearSegmentedColormap  # noqa: E402

# Categorical slots in fixed order (validated for adjacent-pair CVD separation).
SLOTS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"]
INK, INK_2, GRID, SURFACE = "#0b0b0b", "#52514e", "#e4e3df", "#fcfcfb"
SEQ_BLUE = LinearSegmentedColormap.from_list("seq_blue", ["#f4f8fd", "#86b6ef", "#2a78d6", "#104281"])

# Each run keeps one colour in every figure it appears in.
RUN_COLORS = {
    "centralized": SLOTS[0], "fl_iid": SLOTS[1], "fl_dirichlet": SLOTS[2], "fl_mixed": SLOTS[3],
    "fl_classes2": SLOTS[4],
    "fl_straggler_wait": SLOTS[2], "fl_straggler_timeout": SLOTS[3],
    "fl_worker_crash": SLOTS[2], "fl_worker_hang": SLOTS[3], "fl_worker_hang_nohb": SLOTS[4],
    "fl_coord_restart": SLOTS[5], "fl_bad_messages": SLOTS[6],
    "fl_minpart_2": SLOTS[2], "fl_minpart_4": SLOTS[3], "fl_minpart_5": SLOTS[4],
    "fl_classes2_crash": SLOTS[7], "fl_mixed_crash": SLOTS[6],
    "fl_iid_4w": SLOTS[2], "fl_iid_6w": SLOTS[3], "fl_classes3_4w": SLOTS[7],
    "fl_iid_e2": SLOTS[2], "fl_iid_e5": SLOTS[3],
}
LABELS = {
    "centralized": "Centralized", "fl_iid": "FL IID", "fl_dirichlet": "FL Dirichlet(0.3)",
    "fl_mixed": "FL mixed (2 skewed)", "fl_classes2": "FL 2 classes/worker",
    "fl_straggler_wait": "Straggler, long deadline", "fl_straggler_timeout": "Straggler, short deadline",
    "fl_worker_crash": "Worker crash", "fl_worker_hang": "Worker hang (heartbeats)",
    "fl_worker_hang_nohb": "Worker hang (no heartbeats)", "fl_coord_restart": "Coordinator restart",
    "fl_bad_messages": "Bad/late messages",
    "fl_minpart_2": "min participation 2", "fl_minpart_4": "min participation 4",
    "fl_minpart_5": "min participation 5",
    "fl_classes2_crash": "2 classes/worker, worker 2 (digits 4,5) crashes",
    "fl_mixed_crash": "mixed, skewed worker 4 crashes",
    "fl_iid_4w": "FL IID, 4 workers", "fl_iid_6w": "FL IID, 6 workers",
    "fl_classes3_4w": "FL 3 classes/worker, 4 workers",
    "fl_iid_e2": "FL IID, 2 local epochs", "fl_iid_e5": "FL IID, 5 local epochs",
}
GROUPS = {
    "data_distribution": ["centralized", "fl_iid", "fl_dirichlet", "fl_mixed", "fl_classes2"],
    "stragglers": ["fl_iid", "fl_straggler_wait", "fl_straggler_timeout"],
    "failures": ["fl_iid", "fl_worker_crash", "fl_worker_hang", "fl_worker_hang_nohb", "fl_coord_restart"],
    "min_participation": ["fl_minpart_2", "fl_minpart_4", "fl_minpart_5"],
    "noniid_failures": ["fl_classes2", "fl_classes2_crash", "fl_mixed", "fl_mixed_crash"],
    "scaling": ["fl_iid_4w", "fl_iid", "fl_iid_6w"],
    "local_epochs": ["fl_iid", "fl_iid_e2", "fl_iid_e5"],
}
# Repeats of a run with other seeds are named <run>_s<seed>; the seed-0 run is <run> itself.
SEEDED = ["fl_iid", "fl_classes2"]


def style():
    plt.rcParams.update({
        "figure.facecolor": SURFACE, "axes.facecolor": SURFACE, "savefig.facecolor": SURFACE,
        "axes.edgecolor": GRID, "axes.labelcolor": INK_2, "axes.titlecolor": INK,
        "axes.titlesize": 12, "axes.titleweight": "bold", "axes.titlelocation": "left",
        "axes.spines.top": False, "axes.spines.right": False,
        "axes.grid": True, "axes.grid.axis": "y", "grid.color": GRID, "grid.linewidth": 0.8,
        "xtick.color": INK_2, "ytick.color": INK_2, "xtick.labelsize": 9, "ytick.labelsize": 9,
        "legend.frameon": False, "legend.fontsize": 9, "lines.linewidth": 2, "font.size": 10,
    })


def load_runs(results: Path):
    runs = {}
    for d in sorted(p for p in results.iterdir() if p.is_dir()):
        if (d / "rounds.csv").exists():
            runs[d.name] = pd.read_csv(d / "rounds.csv")
        elif (d / "centralized.csv").exists():
            df = pd.read_csv(d / "centralized.csv").rename(columns={"epoch": "version"})
            df["status"] = np.where(df["version"] == 0, "init", "committed")
            runs[d.name] = df
    return runs


def curve(df):
    """One point per committed model version (plus the initial model)."""
    return df[df["status"].isin(["init", "committed"])].sort_values("version")


def color(name, i):
    return RUN_COLORS.get(name, SLOTS[i % len(SLOTS)])


def label_end(ax, x, y, text, c):
    ax.annotate(text, (x, y), xytext=(4, 0), textcoords="offset points", va="center",
                fontsize=8, color=INK_2)
    ax.plot([x], [y], "o", ms=4, color=c, mec=SURFACE, mew=1.5)


def plot_accuracy(runs, names, x_col, xlabel, title, path, ylim=(0.8, 1.0)):
    present = [n for n in names if n in runs]
    if len(present) < 2:
        return
    fig, ax = plt.subplots(figsize=(7.5, 4.2))
    for i, name in enumerate(present):
        c = curve(runs[name])
        x = c[x_col] if x_col in c else c["version"]
        ax.plot(x, c["test_acc"], color=color(name, i), label=LABELS.get(name, name))
        if len(present) <= 4:
            label_end(ax, x.iloc[-1], c["test_acc"].iloc[-1], f"{c['test_acc'].iloc[-1]:.1%}", color(name, i))
    ax.set_ylim(*ylim)
    ax.yaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1.0, decimals=0))
    ax.set_xlabel(xlabel)
    ax.set_ylabel("Test accuracy")
    ax.set_title(title)
    ax.legend(loc="lower right")
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def plot_round_metric(runs, names, col, ylabel, title, path, steps=False):
    """Per-round metric over round_id; aborted rounds are marked with an x."""
    present = [n for n in names if n in runs]
    if not present:
        return
    fig, ax = plt.subplots(figsize=(7.5, 3.8))
    for i, name in enumerate(present):
        df = runs[name]
        df = df[df["status"] != "init"]
        kw = {"drawstyle": "steps-mid"} if steps else {}
        ax.plot(df["round_id"], df[col], color=color(name, i), label=LABELS.get(name, name), **kw)
        ab = df[df["status"] == "aborted"]
        if len(ab):
            ax.plot(ab["round_id"], ab[col], "x", ms=8, mew=2, color=color(name, i))
    if any((runs[n]["status"] == "aborted").any() for n in present):
        ax.plot([], [], "x", color=INK_2, label="aborted round")
    ax.set_xlabel("Round id (every attempt, committed or aborted)")
    ax.set_ylabel(ylabel)
    ax.set_title(title)
    ax.legend(loc="best")
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def plot_bytes(runs, results, path):
    if "fl_iid" not in runs:
        return
    df = runs["fl_iid"]
    df = df[df["status"] == "committed"]
    mb = 1 / 1e6
    down, up = df["bytes_model_down"].mean() * mb, df["bytes_model_up"].mean() * mb
    hb = df["bytes_heartbeat"].mean() * mb
    rest = (df["bytes_sent"] + df["bytes_recv"]).mean() * mb - down - up - hb

    fig, (a1, a2) = plt.subplots(1, 2, figsize=(10, 3.8), gridspec_kw={"width_ratios": [1, 1.4]})
    parts = [("Model down", down), ("Model up", up), ("Heartbeats", hb), ("Other control", max(rest, 0))]
    bars = a1.barh([p[0] for p in parts][::-1], [p[1] for p in parts][::-1], color=SLOTS[0], height=0.6)
    for b, (_, v) in zip(bars, parts[::-1]):
        a1.annotate(f"{v * 1000:.1f} KB", (b.get_width(), b.get_y() + b.get_height() / 2),
                    xytext=(4, 0), textcoords="offset points", va="center", fontsize=8, color=INK_2)
    a1.set_xlabel("MB per round (mean, IID run)")
    a1.set_title("Bytes per round")
    a1.grid(axis="x")
    a1.grid(axis="y", visible=False)
    a1.set_xlim(0, max(p[1] for p in parts) * 1.3)

    names = [n for n in GROUPS["data_distribution"] if n in runs and n != "centralized"]
    for i, name in enumerate(names):
        d = runs[name]
        d = d[d["status"] != "init"]
        cum = ((d["bytes_sent"] + d["bytes_recv"]).cumsum() * mb).values
        acc = d["test_acc"].values
        ok = d["status"].values == "committed"
        a2.plot(cum[ok], acc[ok], color=color(name, i + 1), label=LABELS.get(name, name))
    summary = results / "centralized" / "summary.json"
    if summary.exists():
        raw = json.loads(summary.read_text())["raw_data_bytes"] * mb
        a2.axvline(raw, color=INK_2, lw=1, ls="--")
        a2.annotate(f"Centralized: upload\nraw data once ({raw:.0f} MB)", (raw, 0.90), xytext=(-4, 0),
                    textcoords="offset points", fontsize=8, color=INK_2, ha="right", va="center")
    a2.set_ylim(0.8, 1.0)
    a2.yaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1.0, decimals=0))
    a2.set_xlabel("Cumulative MB exchanged by the coordinator")
    a2.set_ylabel("Test accuracy")
    a2.set_title("Accuracy vs communication")
    a2.legend(loc="lower right")
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def plot_loss(runs, names, path):
    """Test loss (left) and training loss (right) per round / epoch."""
    present = [n for n in names if n in runs]
    if len(present) < 2:
        return
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(11, 4))
    for i, name in enumerate(present):
        c = curve(runs[name])
        a1.plot(c["version"], c["test_loss"], color=color(name, i), label=LABELS.get(name, name))
        t = c[c["status"] == "committed"]
        a2.plot(t["version"], t["train_loss"], color=color(name, i), label=LABELS.get(name, name))
    for ax, what in ((a1, "Test loss (cross-entropy)"), (a2, "Training loss (sample-weighted mean)")):
        ax.set_yscale("log")
        ax.set_xlabel("Round (FL) / epoch (centralized)")
        ax.set_ylabel(what)
    a1.set_title("Test loss")
    a2.set_title("Training loss on the workers' own data")
    a1.legend(loc="upper right")
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def plot_accuracy_vs_bytes(runs, names, title, path):
    """Accuracy against cumulative MB, which is what local epochs trade against."""
    present = [n for n in names if n in runs]
    if len(present) < 2:
        return
    fig, ax = plt.subplots(figsize=(7.5, 4.2))
    for i, name in enumerate(present):
        d = runs[name]
        d = d[d["status"] != "init"]
        cum = ((d["bytes_sent"] + d["bytes_recv"]).cumsum() / 1e6).values
        ok = d["status"].values == "committed"
        ax.plot(cum[ok], d["test_acc"].values[ok], color=color(name, i), label=LABELS.get(name, name))
    ax.set_ylim(0.9, 1.0)
    ax.yaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1.0, decimals=0))
    ax.set_xlabel("Cumulative MB exchanged by the coordinator")
    ax.set_ylabel("Test accuracy")
    ax.set_title(title)
    ax.legend(loc="lower right")
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def seed_groups(runs):
    """{base run: [runs for every seed]} for bases that have at least one extra seed."""
    out = {}
    for base in SEEDED:
        members = [n for n in runs if n == base or (n.startswith(base + "_s") and n[len(base) + 2:].isdigit())]
        if base in runs and len(members) > 1:
            out[base] = sorted(members)
    return out


def plot_seeds(runs, groups, path):
    """Mean test accuracy per round across seeds, with a min-max band."""
    if not groups:
        return
    fig, ax = plt.subplots(figsize=(7.5, 4.2))
    for i, (base, members) in enumerate(groups.items()):
        curves = [curve(runs[m]).set_index("version")["test_acc"] for m in members]
        df = pd.concat(curves, axis=1).dropna()
        c = color(base, i)
        ax.plot(df.index, df.mean(axis=1), color=c, label=f"{LABELS.get(base, base)} ({len(members)} seeds)")
        ax.fill_between(df.index, df.min(axis=1), df.max(axis=1), color=c, alpha=0.2, lw=0)
    ax.set_ylim(0.8, 1.0)
    ax.yaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1.0, decimals=0))
    ax.set_xlabel("Round")
    ax.set_ylabel("Test accuracy (mean, band = min to max)")
    ax.set_title("Run-to-run variation across seeds")
    ax.legend(loc="lower right")
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def seed_table(runs, groups):
    rows = []
    for base, members in groups.items():
        finals = np.array([curve(runs[m])["test_acc"].iloc[-1] for m in members])
        rows.append({"run": base, "seeds": len(members), "final_acc_mean": round(finals.mean(), 4),
                     "final_acc_std": round(finals.std(ddof=1), 4),
                     "final_acc_min": round(finals.min(), 4), "final_acc_max": round(finals.max(), 4)})
    return pd.DataFrame(rows)


def plot_partitions(data_dir: Path, path):
    files = sorted((data_dir / "partitions").glob("*.json"))
    if not files:
        return
    fig, axes = plt.subplots(1, len(files), figsize=(3.2 * len(files), 3.2), squeeze=False)
    for ax, f in zip(axes[0], files):
        stats = json.loads(f.read_text())
        counts = np.array(stats["class_counts"])
        ax.imshow(counts, cmap=SEQ_BLUE, aspect="auto", vmin=0)
        ax.set_title(f.stem, fontsize=10)
        ax.set_xticks(range(10))
        ax.set_yticks(range(len(counts)), [f"w{i} ({counts[i].sum()})" for i in range(len(counts))])
        ax.set_xlabel("Digit class")
        ax.grid(False)
        for s in ax.spines.values():
            s.set_visible(False)
    fig.suptitle("Samples per class on each worker (darker = more)", x=0.01, ha="left",
                 fontsize=12, fontweight="bold", color=INK)
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def summarize(runs, target):
    rows = []
    for name, df in runs.items():
        c = curve(df)
        hit = c[c["test_acc"] >= target]
        is_fl = "round_id" in df
        r = df[df["status"] != "init"]
        rows.append({
            "run": name,
            "final_acc": round(c["test_acc"].iloc[-1], 4),
            "best_acc": round(c["test_acc"].max(), 4),
            f"rounds_to_{target:.0%}": int(hit["version"].iloc[0]) if len(hit) else None,
            f"time_to_{target:.0%}_s": round(hit["elapsed_s"].iloc[0], 1) if len(hit) else None,
            "total_time_s": round(c["elapsed_s"].iloc[-1], 1),
            "attempts": len(r) if is_fl else None,
            "aborted": int((r["status"] == "aborted").sum()) if is_fl else None,
            "rejected_updates": int(r["rejected"].fillna(0).sum()) if is_fl else None,
            "mean_round_s": round(r["round_time_s"].mean(), 2) if is_fl else round(r["epoch_time_s"].mean(), 2),
            "total_MB": round((r["bytes_sent"] + r["bytes_recv"]).sum() / 1e6, 1) if is_fl else None,
        })
    return pd.DataFrame(rows)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--results", default="results")
    p.add_argument("--data", default="data")
    p.add_argument("--figures", default="figures")
    p.add_argument("--target-acc", type=float, default=0.97)
    args = p.parse_args()

    style()
    results, figs = Path(args.results), Path(args.figures)
    figs.mkdir(parents=True, exist_ok=True)
    runs = load_runs(results)
    if not runs:
        raise SystemExit(f"no runs found under {results}")

    dd = GROUPS["data_distribution"]
    plot_accuracy(runs, dd, "version", "Round (FL) / epoch (centralized): one pass over the data each",
                  "Accuracy: centralized vs federated, by data split", figs / "accuracy_vs_round.png")
    plot_accuracy(runs, dd, "elapsed_s", "Wall-clock seconds", "Accuracy over wall-clock time",
                  figs / "accuracy_vs_time.png")
    plot_accuracy(runs, GROUPS["failures"], "elapsed_s", "Wall-clock seconds",
                  "Accuracy under worker and coordinator failures", figs / "failures_accuracy_vs_time.png",
                  ylim=(0.9, 1.0))
    plot_round_metric(runs, GROUPS["stragglers"], "round_time_s", "Round duration (s)",
                      "Stragglers: wait for them or move on", figs / "stragglers_round_time.png")
    plot_round_metric(runs, GROUPS["failures"], "round_time_s", "Round duration (s)",
                      "Round duration under failures", figs / "failures_round_time.png")
    plot_round_metric(runs, GROUPS["failures"] + ["fl_bad_messages"], "accepted", "Accepted updates",
                      "Participation per round", figs / "failures_participation.png", steps=True)
    plot_round_metric(runs, GROUPS["min_participation"], "round_time_s", "Round duration (s)",
                      "Minimum participation threshold vs round time", figs / "minpart_round_time.png")
    plot_accuracy(runs, GROUPS["min_participation"], "elapsed_s", "Wall-clock seconds",
                  "Minimum participation threshold vs accuracy", figs / "minpart_accuracy_vs_time.png",
                  ylim=(0.9, 1.0))
    plot_bytes(runs, results, figs / "communication.png")
    plot_partitions(Path(args.data), figs / "partitions.png")
    plot_loss(runs, dd, figs / "loss_vs_round.png")
    plot_accuracy(runs, GROUPS["noniid_failures"], "version", "Committed round",
                  "A crash under non-IID data: losing a worker can lose whole classes",
                  figs / "noniid_failures_accuracy.png", ylim=(0.5, 1.0))
    plot_round_metric(runs, GROUPS["noniid_failures"], "accepted", "Accepted updates",
                      "Participation per round, non-IID crash runs", figs / "noniid_failures_participation.png",
                      steps=True)
    plot_accuracy(runs, GROUPS["scaling"], "version", "Round", "Number of workers vs accuracy (IID)",
                  figs / "scaling_accuracy.png", ylim=(0.9, 1.0))
    plot_round_metric(runs, GROUPS["scaling"], "bytes_sent", "Bytes sent by the coordinator",
                      "Number of workers vs bytes per round", figs / "scaling_bytes.png")
    plot_accuracy_vs_bytes(runs, GROUPS["local_epochs"], "Local epochs: more computation, fewer bytes",
                           figs / "local_epochs_accuracy_vs_bytes.png")
    groups = seed_groups(runs)
    plot_seeds(runs, groups, figs / "seeds_accuracy.png")
    if groups:
        seeds = seed_table(runs, groups)
        seeds.to_csv(figs / "seeds.csv", index=False)
        print(seeds.to_string(index=False), "\n")

    table = summarize(runs, args.target_acc)
    table.to_csv(figs / "summary.csv", index=False)
    try:
        print(table.to_markdown(index=False))
    except ImportError:  # to_markdown needs the optional `tabulate` package
        print(table.to_string(index=False))
    print(f"\nfigures written to {figs}/")


if __name__ == "__main__":
    main()
