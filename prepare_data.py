"""Download MNIST and write the worker partitions used by the experiments.

Creates, for --workers N (default 5), in data/partitions/:
  iid_N.npz            uniform random split
  classes2_N.npz       every worker sees only 2 digit classes
  dirichlet0.3_N.npz   label skew drawn from Dirichlet(0.3)
  mixed_N.npz          N-2 IID workers plus 2 workers that see only 2 classes each
Each .npz has a matching .json with shard sizes and per-worker class counts.
"""

import argparse
from pathlib import Path

import numpy as np

from fedlearn import data


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--data", default="data")
    p.add_argument("--workers", type=int, default=5)
    p.add_argument("--seed", type=int, default=0)
    args = p.parse_args()

    _, y = data.load_mnist(args.data, train=True, download=True)
    data.load_mnist(args.data, train=False, download=True)
    labels = y.numpy()
    n, out = args.workers, Path(args.data) / "partitions"

    schemes = {
        f"iid_{n}": (lambda rng: data.partition_iid(labels, n, rng), {"scheme": "iid"}),
        f"classes2_{n}": (lambda rng: data.partition_classes(labels, n, 2, rng),
                          {"scheme": "classes", "classes_per_worker": 2}),
        f"dirichlet0.3_{n}": (lambda rng: data.partition_dirichlet(labels, n, 0.3, rng),
                              {"scheme": "dirichlet", "alpha": 0.3}),
        f"mixed_{n}": (lambda rng: data.partition_mixed(labels, n, 2, 2, rng),
                       {"scheme": "mixed", "num_skewed": 2, "classes_per_worker": 2}),
    }
    for name, (fn, meta) in schemes.items():
        parts = fn(np.random.default_rng(args.seed))
        data.save_partition(out / f"{name}.npz", parts, labels, {**meta, "seed": args.seed})
        print(f"{name:18s} sizes={[len(q) for q in parts]}")
        for i, counts in enumerate(data.class_histogram(labels, parts)):
            print(f"    worker {i}: {counts}")


if __name__ == "__main__":
    main()
