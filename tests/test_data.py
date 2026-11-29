import warnings

import numpy as np
import pytest

from fedlearn import data

# Synthetic labels shaped like MNIST's (6000 per class) so the tests need no dataset files.
LABELS = np.repeat(np.arange(10), 600)


def rng():
    return np.random.default_rng(0)


def assert_disjoint_complete(parts, total=len(LABELS)):
    allidx = np.concatenate(parts)
    assert len(allidx) == len(set(allidx.tolist())), "a sample is on two workers"
    assert len(allidx) == total


@pytest.mark.parametrize("n", [4, 5, 6])
def test_iid(n):
    parts = data.partition_iid(LABELS, n, rng())
    assert_disjoint_complete(parts)
    assert max(map(len, parts)) - min(map(len, parts)) <= 1
    for c in data.class_histogram(LABELS, parts):
        assert all(v > 0 for v in c)


@pytest.mark.parametrize("n,k", [(5, 2), (6, 2), (4, 3), (4, 4)])
def test_classes_full_coverage(n, k):
    with warnings.catch_warnings():
        warnings.simplefilter("error")  # no coverage warning expected
        parts = data.partition_classes(LABELS, n, k, rng())
    assert_disjoint_complete(parts)
    for c in data.class_histogram(LABELS, parts):
        assert sum(v > 0 for v in c) == k


def test_classes_partial_coverage_warns():
    with pytest.warns(UserWarning, match="covers only 8 of 10"):
        parts = data.partition_classes(LABELS, 4, 2, rng())
    assert_disjoint_complete(parts, total=8 * 600)
    assert data.classes_covered(4, 2) == 8 and data.classes_covered(4, 3) == 10


def test_classes_bad_k():
    with pytest.raises(ValueError):
        data.partition_classes(LABELS, 5, 0, rng())


def test_dirichlet():
    parts = data.partition_dirichlet(LABELS, 5, 0.3, rng())
    assert_disjoint_complete(parts)
    assert min(map(len, parts)) >= 50


def test_dirichlet_impossible_min_size_fails_instead_of_looping():
    with pytest.raises(ValueError):
        data.partition_dirichlet(LABELS, 5, 0.3, rng(), min_size=len(LABELS))
    with pytest.raises(RuntimeError, match="no Dirichlet"):
        data.partition_dirichlet(LABELS, 5, 0.01, rng(), min_size=1100, max_tries=3)


def test_mixed():
    parts = data.partition_mixed(LABELS, 5, 2, 2, rng())
    assert_disjoint_complete(parts)
    hist = data.class_histogram(LABELS, parts)
    assert [sum(v > 0 for v in h) for h in hist] == [10, 10, 10, 2, 2]
    assert len(parts[0]) > len(parts[4])  # unequal sizes: FedAvg weighting matters


def test_mixed_bad_num_skewed():
    with pytest.raises(ValueError):
        data.partition_mixed(LABELS, 5, 5, 2, rng())


def test_save_and_load_roundtrip(tmp_path):
    parts = data.partition_iid(LABELS, 3, rng())
    path = tmp_path / "p" / "iid_3.npz"
    data.save_partition(path, parts, LABELS, {"scheme": "iid"})
    np.testing.assert_array_equal(data.load_shard(str(path), 1), parts[1])
    with pytest.raises(KeyError):
        data.load_shard(str(path), 7)
