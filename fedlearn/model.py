"""The MNIST classifier and helpers to move its weights in and out of a flat vector."""

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F


class MnistCNN(nn.Module):
    """Small CNN (~47k parameters, ~185 KB as float32)."""

    def __init__(self):
        super().__init__()
        self.conv1 = nn.Conv2d(1, 16, 5)   # 28x28 -> 24x24 -> pool -> 12x12
        self.conv2 = nn.Conv2d(16, 32, 5)  # 12x12 -> 8x8 -> pool -> 4x4
        self.fc1 = nn.Linear(32 * 4 * 4, 64)
        self.fc2 = nn.Linear(64, 10)

    def forward(self, x):
        x = F.max_pool2d(F.relu(self.conv1(x)), 2)
        x = F.max_pool2d(F.relu(self.conv2(x)), 2)
        x = F.relu(self.fc1(x.flatten(1)))
        return self.fc2(x)


def get_weights(model: nn.Module) -> np.ndarray:
    vec = torch.nn.utils.parameters_to_vector(model.parameters())
    return vec.detach().cpu().numpy().astype(np.float32)


def set_weights(model: nn.Module, vec: np.ndarray) -> None:
    tensor = torch.from_numpy(np.array(vec, dtype=np.float32, copy=True))
    torch.nn.utils.vector_to_parameters(tensor, model.parameters())


def num_params(model: nn.Module) -> int:
    return sum(p.numel() for p in model.parameters())


def train_epochs(model, loader, epochs: int, lr: float, momentum: float = 0.0, stop=None) -> float:
    """Plain SGD for `epochs` passes over `loader`; returns the mean training loss.

    `stop`, if given, is called before every batch; training ends early when it returns True.
    """
    model.train()
    opt = torch.optim.SGD(model.parameters(), lr=lr, momentum=momentum)
    total, count = 0.0, 0
    for _ in range(epochs):
        for x, y in loader:
            if stop is not None and stop():
                return total / max(count, 1)
            opt.zero_grad()
            loss = F.cross_entropy(model(x), y)
            loss.backward()
            opt.step()
            total += loss.item() * len(y)
            count += len(y)
    return total / max(count, 1)


@torch.no_grad()
def evaluate(model, x: torch.Tensor, y: torch.Tensor, batch_size: int = 1000):
    """Returns (mean cross-entropy loss, accuracy) on the given tensors."""
    model.eval()
    loss_sum, correct = 0.0, 0
    for i in range(0, len(y), batch_size):
        logits = model(x[i:i + batch_size])
        target = y[i:i + batch_size]
        loss_sum += F.cross_entropy(logits, target, reduction="sum").item()
        correct += (logits.argmax(1) == target).sum().item()
    return loss_sum / len(y), correct / len(y)
