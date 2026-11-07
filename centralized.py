"""Centralized baseline: the same CNN trained on the full MNIST training set.

One epoch here is the same amount of computation as one federated round with
--local-epochs 1 (every sample is visited once), which makes the curves comparable.
"""

import argparse
import csv
import json
import time
from pathlib import Path

import torch
from torch.utils.data import DataLoader, TensorDataset

from fedlearn.data import load_mnist
from fedlearn.model import MnistCNN, evaluate, num_params, train_epochs


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--data", default="data")
    p.add_argument("--out", default="results/centralized")
    p.add_argument("--epochs", type=int, default=30)
    p.add_argument("--batch-size", type=int, default=32)
    p.add_argument("--lr", type=float, default=0.05)
    p.add_argument("--momentum", type=float, default=0.0)
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--threads", type=int, default=1)
    args = p.parse_args()

    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    x, y = load_mnist(args.data, train=True)
    tx, ty = load_mnist(args.data, train=False)
    model = MnistCNN()
    loader = DataLoader(TensorDataset(x, y), batch_size=args.batch_size, shuffle=True,
                        generator=torch.Generator().manual_seed(args.seed))

    with open(out / "centralized.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["epoch", "train_loss", "test_loss", "test_acc", "epoch_time_s", "elapsed_s"])
        w.writeheader()
        loss, acc = evaluate(model, tx, ty)
        w.writerow({"epoch": 0, "test_loss": loss, "test_acc": acc, "elapsed_s": 0.0})
        start = time.monotonic()
        for epoch in range(1, args.epochs + 1):
            t0 = time.monotonic()
            train_loss = train_epochs(model, loader, 1, args.lr, args.momentum)
            loss, acc = evaluate(model, tx, ty)
            w.writerow({"epoch": epoch, "train_loss": train_loss, "test_loss": loss, "test_acc": acc,
                        "epoch_time_s": round(time.monotonic() - t0, 3),
                        "elapsed_s": round(time.monotonic() - start, 3)})
            f.flush()
            print(f"epoch {epoch:3d}  train_loss={train_loss:.4f}  test_loss={loss:.4f}  acc={acc:.4f}")

    # Bytes a centralized setup would move instead: every raw image (uint8) + label, once.
    (out / "summary.json").write_text(json.dumps({
        "raw_data_bytes": int(len(y) * (28 * 28 + 1)),
        "model_bytes": num_params(model) * 4,
        "config": vars(args)}, indent=2))


if __name__ == "__main__":
    main()
