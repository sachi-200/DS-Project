"""MNIST loading and IID / non-IID partitioning of the training set across workers."""

import json
import warnings
from pathlib import Path

import numpy as np
import torch

NUM_CLASSES = 10
MNIST_MEAN, MNIST_STD = 0.1307, 0.3081


def load_mnist(root: str, train: bool, download: bool = False):
    """Returns normalized images (N,1,28,28) and labels (N,) as tensors."""
    from torchvision.datasets import MNIST

    ds = MNIST(root, train=train, download=download)
    x = ds.data.float().div_(255.0).sub_(MNIST_MEAN).div_(MNIST_STD).unsqueeze(1)
    return x, ds.targets.clone().long()


def _classes_for(worker_index: int, k: int) -> list:
    # Consecutive workers get consecutive class blocks, so every class is covered
    # as long as num_workers * k >= 10.
    return [(worker_index * k + j) % NUM_CLASSES for j in range(k)]


def partition_iid(labels: np.ndarray, n: int, rng) -> list:
    idx = rng.permutation(len(labels))
    return [np.sort(p) for p in np.array_split(idx, n)]


def classes_covered(n: int, k: int) -> int:
    """How many of the 10 digits a k-classes-per-worker split over n workers covers."""
    return len({c for w in range(n) for c in _classes_for(w, k)})


def partition_classes(labels: np.ndarray, n: int, k: int, rng) -> list:
    """Pathological non-IID: each worker only sees k classes.

    With n * k < 10 some digits are owned by no worker and are left out entirely.
    """
    if not 1 <= k <= NUM_CLASSES:
        raise ValueError("k must be between 1 and 10")
    if classes_covered(n, k) < NUM_CLASSES:
        warnings.warn(f"{n} workers x {k} classes covers only {classes_covered(n, k)} of 10 digits; "
                      f"use k >= {-(-NUM_CLASSES // n)} for full coverage", stacklevel=2)
    owners = {c: [] for c in range(NUM_CLASSES)}
    for w in range(n):
        for c in _classes_for(w, k):
            owners[c].append(w)
    parts = [[] for _ in range(n)]
    for c, ws in owners.items():
        if not ws:
            continue  # class seen by nobody (only when n * k < 10)
        idx = rng.permutation(np.where(labels == c)[0])
        for w, chunk in zip(ws, np.array_split(idx, len(ws))):
            parts[w].append(chunk)
    return [np.sort(np.concatenate(p)) for p in parts]


def partition_dirichlet(labels: np.ndarray, n: int, alpha: float, rng, min_size: int = 50,
                        max_tries: int = 1000) -> list:
    """Label skew: each class is split across workers with Dirichlet(alpha) proportions.

    Redraws until every worker has at least `min_size` samples; gives up after `max_tries`.
    """
    if alpha <= 0:
        raise ValueError("alpha must be positive")
    if n * min_size > len(labels):
        raise ValueError(f"cannot give {n} workers {min_size} samples each from {len(labels)}")
    for _ in range(max_tries):
        parts = [[] for _ in range(n)]
        for c in range(NUM_CLASSES):
            idx = rng.permutation(np.where(labels == c)[0])
            cuts = (np.cumsum(rng.dirichlet([alpha] * n))[:-1] * len(idx)).astype(int)
            for w, chunk in enumerate(np.split(idx, cuts)):
                parts[w].append(chunk)
        parts = [np.sort(np.concatenate(p)) for p in parts]
        if min(len(p) for p in parts) >= min_size:
            return parts
    raise RuntimeError(f"no Dirichlet({alpha}) split with >= {min_size} samples per worker "
                       f"in {max_tries} tries; lower min_size or raise alpha")


def partition_mixed(labels: np.ndarray, n: int, num_skewed: int, k: int, rng) -> list:
    """The last `num_skewed` workers see only k classes; the others stay IID.

    Samples the skewed workers drop are handed to the IID workers, so all data is
    used and shard sizes differ (which makes the sample weighting in FedAvg matter).
    """
    if not 0 < num_skewed < n:
        raise ValueError("num_skewed must be between 1 and n-1")
    parts = partition_iid(labels, n, rng)
    spill = []
    for i, w in enumerate(range(n - num_skewed, n)):
        keep = np.isin(labels[parts[w]], _classes_for(i, k))
        spill.append(parts[w][~keep])
        parts[w] = parts[w][keep]
    spill = rng.permutation(np.concatenate(spill))
    iid_workers = range(n - num_skewed)
    for w, chunk in zip(iid_workers, np.array_split(spill, len(iid_workers))):
        parts[w] = np.sort(np.concatenate([parts[w], chunk]))
    return parts


def class_histogram(labels: np.ndarray, parts: list) -> list:
    return [np.bincount(labels[p], minlength=NUM_CLASSES).tolist() for p in parts]


def save_partition(path: Path, parts: list, labels: np.ndarray, meta: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez(path, **{f"worker_{i}": p for i, p in enumerate(parts)})
    stats = {**meta, "num_workers": len(parts),
             "sizes": [int(len(p)) for p in parts],
             "class_counts": class_histogram(labels, parts)}
    path.with_suffix(".json").write_text(json.dumps(stats, indent=2))


def load_shard(path: str, worker_id: int) -> np.ndarray:
    with np.load(path) as f:
        key = f"worker_{worker_id}"
        if key not in f:
            raise KeyError(f"{path} has no shard for worker {worker_id}")
        return f[key]


def shard_tensors(root: str, partition: str, worker_id: int):
    x, y = load_mnist(root, train=True)
    idx = torch.from_numpy(load_shard(partition, worker_id)).long()
    return x[idx], y[idx]
