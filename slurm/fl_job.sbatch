#!/bin/bash
# Federated learning across several nodes: the coordinator runs on the first node of the
# allocation and the workers are spread across all nodes.
#
#   sbatch slurm/fl_job.sbatch                          # IID, 5 workers
#   PARTITION=classes2 NAME=fl_classes2 sbatch slurm/fl_job.sbatch
#   WORKER_ARGS="--slow=10" sbatch slurm/fl_job.sbatch  # extra flags for every worker
#   WORKER_FAULTS="2:--crash-at-round=8 4:--slow=10" sbatch slurm/fl_job.sbatch  # per worker
#   sbatch --ntasks=7 slurm/fl_job.sbatch               # 6 workers (needs *_6.npz)
#
# Run `python3 prepare_data.py` once on the login node first (compute nodes often have
# no internet access), from a directory on the shared filesystem.
#SBATCH --job-name=fedlearn
#SBATCH --nodes=3
#SBATCH --ntasks=6
#SBATCH --cpus-per-task=1
#SBATCH --time=01:00:00
#SBATCH --output=slurm-%j.out

set -euo pipefail
cd "${SLURM_SUBMIT_DIR}"
# module load python/3.10      # adjust to the cluster's environment
# source venv/bin/activate

NUM_WORKERS=$((SLURM_NTASKS - 1))
PARTITION=${PARTITION:-iid}
NAME=${NAME:-slurm_${PARTITION}_${SLURM_JOB_ID}}
PORT=${PORT:-$((20000 + SLURM_JOB_ID % 20000))}
COORD_HOST=$(scontrol show hostnames "$SLURM_JOB_NODELIST" | head -n1)
OUT=results/$NAME
mkdir -p "$OUT/logs"
echo "coordinator on $COORD_HOST:$PORT, $NUM_WORKERS workers, output in $OUT"

srun --nodes=1 --ntasks=1 --nodelist="$COORD_HOST" --exact \
  python3 -u coordinator.py --host 0.0.0.0 --port "$PORT" --out "$OUT" \
    --expected-workers "$NUM_WORKERS" ${COORD_ARGS:-} > "$OUT/logs/coordinator.log" 2>&1 &
COORD_PID=$!
sleep 5

# SLURM_PROCID numbers the workers 0..NUM_WORKERS-1.
srun --ntasks="$NUM_WORKERS" --exact bash -c "
  FAULTS=''
  for spec in ${WORKER_FAULTS:-}; do
    [ \"\${spec%%:*}\" = \"\$SLURM_PROCID\" ] && FAULTS=\"\$FAULTS \${spec#*:}\"
  done
  python3 -u worker.py --worker-id \$SLURM_PROCID --host $COORD_HOST --port $PORT \
    --partition data/partitions/${PARTITION}_${NUM_WORKERS}.npz ${WORKER_ARGS:-} \$FAULTS \
    > $OUT/logs/worker_\$SLURM_PROCID.log 2>&1" &
WORKERS_PID=$!

wait $COORD_PID || echo "coordinator exited with $?"
wait $WORKERS_PID || true
