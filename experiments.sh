#!/usr/bin/env bash
# Runs every experiment in the report on one machine, then draws the figures.
# Takes roughly an hour on an 8-core laptop. Run a single block by copying it.
set -euo pipefail
cd "$(dirname "$0")"

N=5
P=data/partitions
RUN="python3 run_experiment.py --workers $N"

python3 prepare_data.py --workers $N

# ---- 1. Centralized baseline vs FL under different data distributions -------------------
python3 centralized.py --epochs 30
for split in iid dirichlet0.3 mixed classes2; do
  name=fl_${split%0.3}
  $RUN --name "$name" --partition $P/${split}_$N.npz -- --rounds 30
done

# ---- 2. Stragglers: worker 4 is 10 s slow every round -----------------------------------
# Long deadline: every round waits for it. Short deadline: rounds close without it and its
# late update is rejected as stale.
$RUN --name fl_straggler_wait    --partition $P/iid_$N.npz --fault 4:--slow=10 -- --rounds 20 --round-timeout 60
$RUN --name fl_straggler_timeout --partition $P/iid_$N.npz --fault 4:--slow=10 -- --rounds 20 --round-timeout 12

# ---- 3. Partial failures ---------------------------------------------------------------
# Crash: the connection closes, so the coordinator notices at once.
$RUN --name fl_worker_crash --partition $P/iid_$N.npz --fault 2:--crash-at-round=8 -- --rounds 20
# Hang: the socket stays open. Heartbeats detect it within a few seconds...
$RUN --name fl_worker_hang --partition $P/iid_$N.npz --fault 2:--hang-at-round=8 -- --rounds 20 --heartbeat-timeout 3
# ...without heartbeats every later round waits out the full 30 s deadline.
$RUN --name fl_worker_hang_nohb --partition $P/iid_$N.npz --fault 2:--hang-at-round=8 -- --rounds 15 --heartbeat-timeout 0
# Coordinator crashes after version 8 and is restarted from its checkpoint.
$RUN --name fl_coord_restart --partition $P/iid_$N.npz --restart-coordinator -- --rounds 20 --crash-after-version 8
# Duplicate, stale, NaN and reconnect-and-resend updates; worker 4 crashes later.
$RUN --name fl_bad_messages --partition $P/iid_$N.npz \
  --fault 0:--duplicate-at-round=3 --fault 1:--stale-at-round=4 --fault 2:--corrupt-at-round=5 \
  --fault 3:--disconnect-at-round=6 --fault 4:--crash-at-round=10 -- --rounds 15
# Too few survivors: three workers crash, so rounds abort and the coordinator gives up.
$RUN --name fl_quorum_lost --partition $P/iid_$N.npz \
  --fault 1:--crash-at-round=5 --fault 2:--crash-at-round=5 --fault 3:--crash-at-round=5 \
  -- --rounds 20 --min-participation 3 --max-attempts 3 || true

# ---- 4. Minimum participation threshold -------------------------------------------------
# Workers 3 and 4 straggle on half of the rounds; the deadline is shorter than their delay.
for m in 2 4 5; do
  $RUN --name fl_minpart_$m --partition $P/iid_$N.npz \
    --fault 3:--slow=10 --fault 3:--slow-prob=0.5 --fault 4:--slow=10 --fault 4:--slow-prob=0.5 \
    -- --rounds 15 --round-timeout 12 --min-participation $m --max-attempts 10 || true
done

# ---- 5-9. Non-IID failures, worker count, local epochs, seeds ---------------------------
./experiments_extra.sh

python3 plot_results.py
