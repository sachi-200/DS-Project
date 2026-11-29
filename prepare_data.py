"""Download MNIST and write the worker partitions used by the experiments.

Creates, for each N in --workers (default 5), in data/partitions/:
  iid_N.npz            uniform random split
  classes2_N.npz       every worker sees only 2 digit classes
  classesK_N.npz       only when 2 classes per worker leave digits uncovered (N < 5):
                       the smallest K with N * K >= 10, so every digit is owned by someone
  dirichlet0.3_N.npz   label skew drawn from Dirichlet(0.3)
  mixed_N.npz          N-2 IID workers plus 2 workers that see only 2 classes each
Each .npz has a matching .json with shard sizes and per-worker class counts.

    python3 prepare_data.py --workers 4 5 6
"""

import argparse
import warnings
from pathlib import Path

import numpy as np

from fedlearn import data


def schemes_for(labels, n):
    schemes = {
        f"iid_{n}": (lambda rng: data.partition_iid(labels, n, rng), {"scheme": "iid"}),
        f"classes2_{n}": (lambda rng: data.partition_classes(labels, n, 2, rng),
                          {"scheme": "classes", "classes_per_worker": 2}),
    }
    if data.classes_covered(n, 2) < data.NUM_CLASSES:
        k = -(-data.NUM_CLASSES // n)
        schemes[f"classes{k}_{n}"] = (lambda rng: data.partition_classes(labels, n, k, rng),
                                      {"scheme": "classes", "classes_per_worker": k})
    schemes[f"dirichlet0.3_{n}"] = (lambda rng: data.partition_dirichlet(labels, n, 0.3, rng),
                                    {"scheme": "dirichlet", "alpha": 0.3})
    if n >= 3:
        schemes[f"mixed_{n}"] = (lambda rng: data.partition_mixed(labels, n, 2, 2, rng),
                                 {"scheme": "mixed", "num_skewed": 2, "classes_per_worker": 2})
    return schemes


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--data", default="data")
    p.add_argument("--workers", type=int, nargs="+", default=[5])
    p.add_argument("--seed", type=int, default=0)
    args = p.parse_args()
    if any(n < 2 for n in args.workers):
        raise SystemExit("--workers values must be at least 2")

    _, y = data.load_mnist(args.data, train=True, download=True)
    data.load_mnist(args.data, train=False, download=True)
    labels = y.numpy()
    out = Path(args.data) / "partitions"

    for n in args.workers:
        for name, (fn, meta) in schemes_for(labels, n).items():
            with warnings.catch_warnings(record=True) as caught:
                warnings.simplefilter("always")
                # Same seed per file, so existing partitions are reproduced bit for bit.
                parts = fn(np.random.default_rng(args.seed))
            data.save_partition(out / f"{name}.npz", parts, labels, {**meta, "seed": args.seed})
            print(f"{name:18s} sizes={[len(q) for q in parts]}")
            for w in caught:
                print(f"    WARNING: {w.message}")
            for i, counts in enumerate(data.class_histogram(labels, parts)):
                print(f"    worker {i}: {counts}")


if __name__ == "__main__":
    main()
