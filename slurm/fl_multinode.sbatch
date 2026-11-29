#!/bin/bash
# Federated learning with a dedicated coordinator node and one worker per remaining node.
#
#   node 1        -> coordinator only
#   nodes 2..N    -> one worker each      (workers = N - 1)
#
#   sbatch slurm/fl_multinode.sbatch                              # 6 nodes = 1 master + 5 workers, IID
#   PARTITION=classes2 NAME=mn_classes2 sbatch slurm/fl_multinode.sbatch
#   sbatch --nodes=4 slurm/fl_multinode.sbatch                    # 1 master + 3 workers (needs *_3.npz)
#   WORKER_ARGS="--slow=10" COORD_ARGS="--rounds 20" sbatch slurm/fl_multinode.sbatch
#   WORKER_FAULTS="2:--crash-at-round=8 3:--slow=10" sbatch slurm/fl_multinode.sbatch   # per worker
#
# Partitions must exist for the worker count: data/partitions/<PARTITION>_<workers>.npz
# (python3 prepare_data.py --workers <workers>, run on the login node).
#SBATCH --job-name=fl-multinode
#SBATCH --nodes=6
#SBATCH --ntasks-per-node=1
#SBATCH --cpus-per-task=2
#SBATCH --time=01:00:00
#SBATCH --output=slurm-%j.out

set -euo pipefail
cd "${SLURM_SUBMIT_DIR}"

# Python environment (venv lives in the home directory on RCE).
if [ -f "$HOME/fl-venv/bin/activate" ]; then
  source "$HOME/fl-venv/bin/activate"
fi

NUM_NODES=${SLURM_JOB_NUM_NODES}
if [ "$NUM_NODES" -lt 3 ]; then
  echo "need at least 3 nodes (1 coordinator + 2 workers), got $NUM_NODES" >&2
  exit 1
fi
NUM_WORKERS=$((NUM_NODES - 1))

PARTITION=${PARTITION:-iid}
NAME=${NAME:-mn_${PARTITION}_${NUM_WORKERS}w_${SLURM_JOB_ID}}
PORT=${PORT:-$((20000 + SLURM_JOB_ID % 20000))}
PART_FILE=data/partitions/${PARTITION}_${NUM_WORKERS}.npz

if [ ! -f "$PART_FILE" ]; then
  echo "missing $PART_FILE; run: python3 prepare_data.py --workers $NUM_WORKERS" >&2
  exit 1
fi

NODES=($(scontrol show hostnames "$SLURM_JOB_NODELIST"))
COORD_HOST=${NODES[0]}
WORKER_NODES=$(IFS=,; echo "${NODES[*]:1}")

OUT=results/$NAME
mkdir -p "$OUT/logs"
echo "coordinator on $COORD_HOST:$PORT (alone), workers on: $WORKER_NODES"
echo "partition $PART_FILE, output in $OUT"

# Coordinator: node 1 only.
srun --nodes=1 --ntasks=1 --nodelist="$COORD_HOST" --exact \
  python3 -u coordinator.py --host 0.0.0.0 --port "$PORT" --out "$OUT" \
    --expected-workers "$NUM_WORKERS" ${COORD_ARGS:-} > "$OUT/logs/coordinator.log" 2>&1 &
COORD_PID=$!
sleep 5

# Workers: one per remaining node. SLURM_PROCID is 0..NUM_WORKERS-1 inside this step.
srun --nodes="$NUM_WORKERS" --ntasks="$NUM_WORKERS" --ntasks-per-node=1 \
     --nodelist="$WORKER_NODES" --exact \
  bash -c "
    FAULTS=''
    for spec in ${WORKER_FAULTS:-}; do
      [ \"\${spec%%:*}\" = \"\$SLURM_PROCID\" ] && FAULTS=\"\$FAULTS \${spec#*:}\"
    done
    python3 -u worker.py --worker-id \$SLURM_PROCID --host $COORD_HOST --port $PORT \
      --partition $PART_FILE ${WORKER_ARGS:-} \$FAULTS \
      > $OUT/logs/worker_\$SLURM_PROCID.log 2>&1" &
WORKERS_PID=$!

wait $COORD_PID || echo "coordinator exited with $?"
wait $WORKERS_PID || true
echo "done; see $OUT/rounds.csv"
