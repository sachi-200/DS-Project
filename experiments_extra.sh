#!/usr/bin/env bash
# Extra experiments added after the first suite (experiments.sh runs these too).
# Run on one node from the repo root, then `python3 plot_results.py`. Roughly 45 minutes.
# Run a single block by copying it.
set -euo pipefail
cd "$(dirname "$0")"

P=data/partitions
RUN="python3 run_experiment.py"

# 4-, 5- and 6-worker partitions (4 workers also get classes3_4, which covers all 10 digits).
python3 prepare_data.py --workers 4 5 6

# ---- 5. Failures under non-IID data -----------------------------------------------------
# In classes2_5 worker 2 is the only owner of digits 4 and 5. When it crashes, those digits
# drop out of training, so accuracy should fall even though the round still has quorum.
$RUN --workers 5 --name fl_classes2_crash --partition $P/classes2_5.npz \
  --fault 2:--crash-at-round=8 -- --rounds 30
# In mixed_5 the crashing worker (4) is one of the two skewed ones; its classes are also held
# by the IID workers, so the effect should be small. Contrast with the run above.
$RUN --workers 5 --name fl_mixed_crash --partition $P/mixed_5.npz \
  --fault 4:--crash-at-round=8 -- --rounds 30

# ---- 6. Number of workers (the brief allows 4-6) ----------------------------------------
$RUN --workers 4 --name fl_iid_4w --partition $P/iid_4.npz -- --rounds 30
$RUN --workers 6 --name fl_iid_6w --partition $P/iid_6.npz -- --rounds 30
# 4 workers x 3 classes covers every digit (classes2_4 only covered 0-7).
$RUN --workers 4 --name fl_classes3_4w --partition $P/classes3_4.npz -- --rounds 30

# ---- 7. Local epochs: computation vs communication --------------------------------------
for e in 2 5; do
  $RUN --workers 5 --name fl_iid_e$e --partition $P/iid_5.npz -- --rounds 15 --local-epochs $e
done

# ---- 8. Seeds: run-to-run variation (model init and batch order; partitions stay fixed) --
for s in 1 2; do
  $RUN --workers 5 --seed $s --name fl_iid_s$s     --partition $P/iid_5.npz     -- --rounds 30
  $RUN --workers 5 --seed $s --name fl_classes2_s$s --partition $P/classes2_5.npz -- --rounds 30
done

# ---- 9. Multi-node (submit from the login node; one sbatch each) -------------------------
# Uncomment on RCE. Needs 5 nodes (1 coordinator + 4 workers), as in the earlier mn_* runs.
# PARTITION=classes3 NAME=mn_classes3_4w sbatch --nodes=5 slurm/fl_multinode.sbatch
# WORKER_FAULTS="3:--slow=10" COORD_ARGS="--rounds 20 --round-timeout 12" NAME=mn_straggler_4w \
#   sbatch --nodes=5 slurm/fl_multinode.sbatch
# WORKER_FAULTS="2:--hang-at-round=8" COORD_ARGS="--rounds 20 --heartbeat-timeout 3" NAME=mn_hang_4w \
#   sbatch --nodes=5 slurm/fl_multinode.sbatch
