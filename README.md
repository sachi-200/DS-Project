# Distributed Federated Learning with Fault-Tolerant Round Coordination

Team 16: Tejasvini Ramaswamy (2023113016), Sachi Thonse Rao (2023101120)

One coordinator and 4 to 6 worker processes train a small CNN on MNIST with
sample-weighted FedAvg over TCP. The coordinator runs a round state machine with
round ids, deadlines, a minimum participation threshold, update validation,
heartbeat-based failure detection and checkpoint/resume.

## Layout

| File | What it does |
|---|---|
| `fedlearn/model.py` | CNN (~47k params, 185 KB), local training loop, evaluation, flat weight vectors |
| `fedlearn/data.py` | MNIST loading; IID, k-classes-per-worker, Dirichlet and mixed partitions |
| `fedlearn/protocol.py` | Length-prefixed frames (JSON header + float32 payload), byte counting |
| `coordinator.py` | Round state machine, validation, FedAvg, heartbeats, checkpoints, metrics |
| `worker.py` | Local training, heartbeats, reconnects, fault injection flags |
| `centralized.py` | Baseline: same model and hyperparameters on the full training set |
| `prepare_data.py` | Downloads MNIST and writes `data/partitions/*.npz` (+ class counts `.json`) |
| `run_experiment.py` | Launches coordinator + N workers locally for one experiment |
| `experiments.sh` | The full experiment suite, then `plot_results.py` |
| `plot_results.py` | Figures in `figures/` and `figures/summary.csv` |
| `slurm/fl_job.sbatch` | Multi-node run on RCE with Slurm |
| `build_dashboard.py` | Bakes `cluster_data/` into `dashboard/data.js` |
| `dashboard/` | Offline dashboard: open `dashboard/index.html` in a browser |

## Quick start

```bash
pip install -r requirements.txt
python3 prepare_data.py                 # MNIST + partitions for 5 workers
python3 run_experiment.py --name fl_iid --partition data/partitions/iid_5.npz -- --rounds 10
cat results/fl_iid/rounds.csv
./experiments.sh                        # everything (~1 hour), then figures/
```

Running the processes by hand (for example on different machines):

```bash
python3 coordinator.py --port 5555 --expected-workers 5 --min-participation 3 --round-timeout 30 --out results/manual
python3 worker.py --worker-id 0 --host <coordinator-host> --port 5555 --partition data/partitions/iid_5.npz
# ... worker ids 1-4 likewise
```

## Round protocol

Each attempt gets a fresh, strictly increasing `round_id`. The coordinator also tracks
`version`, the number of committed aggregations.

1. **Start.** Increment `round_id` and write it to the checkpoint, so a restarted
   coordinator never reuses an id. Send `TRAIN` with the global model to every live
   worker and start the deadline timer.
2. **Collect.** Each `UPDATE` is rejected (and logged in `events.jsonl`) if:
   - the protocol version is wrong;
   - the worker id doesn't match the connection;
   - the `round_id` is old (`stale_round`) or for a round that already closed (`round_closed`);
   - the worker wasn't invited;
   - it is a second update from the same worker (`duplicate`);
   - the sample count isn't a positive integer, the weights have the wrong size, or they
     contain NaN or infinite values (`non_finite`).
3. **Close.** The round closes when every invited worker that is still alive has replied,
   or when the deadline passes.
4. **Decide.** With at least `--min-participation` valid updates, aggregate. Otherwise
   abort and retry with the same model. After `--max-attempts` consecutive aborts, stop.
5. **Aggregate.** FedAvg over the accepted updates only:
   w = Σ (n_i / Σ n_accepted) · w_i. Then evaluate on the test set and checkpoint.

**Failure detection.** Workers send a heartbeat every second. A worker that is silent for
`--heartbeat-timeout` seconds, or whose connection closes, is marked dead: the current
round stops waiting for it and later rounds leave it out. A worker whose connection
drops reconnects and registers again. If it already trained for the current round, it
resends that update, which is accepted.

**Coordinator recovery.** `checkpoint.pt` holds the global model, `round_id`, `version`
and start time, and is written atomically. Start the coordinator with `--resume` and
it carries on from there; workers reconnect to it on their own.

The `min_participation` rule acts like a quorum, but it is a local check by the only
decision-maker, so no consensus protocol is involved.

## Fault injection (worker flags)

| Flag | Effect |
|---|---|
| `--slow S [--slow-prob P]` | straggler: S extra seconds per round (with probability P) |
| `--crash-at-round R` | process exits; the coordinator sees the connection close |
| `--hang-at-round R` | silent but socket open; only heartbeats can detect it |
| `--disconnect-at-round R` | drops the connection, reconnects, resends the update |
| `--duplicate-at-round R` / `--stale-at-round R` / `--corrupt-at-round R` | sends a duplicate, a stale or a NaN update |

The coordinator flag `--crash-after-version V` simulates a coordinator crash; with
`run_experiment.py --restart-coordinator` it is restarted with `--resume`.

## Outputs per run (`results/<name>/`)

- `rounds.csv`: one row per attempt with status, close reason, invited/accepted/rejected
  counts and reasons, test accuracy and loss, round time, elapsed time, and bytes
  (total sent and received, model down, model up, heartbeats).
- `events.jsonl`: registrations, accepts, rejects, deaths, crashes.
- `logs/`: one log per process. `launcher.json`: the exact configuration.

## Notes for the report

- One centralized epoch and one FL round with `--local-epochs 1` both visit every
  training sample once, so the accuracy-vs-round plot compares equal computation.
- Every process uses one thread (`--threads 1`). FL wall-clock time benefits from the
  workers training in parallel; the centralized run uses a single core.
- Bytes are counted at the coordinator's sockets, including framing. A late update is
  counted in the round in which it arrives.
- Privacy: raw data never leaves a worker, but model updates can still leak information
  about it (for example through gradient inversion). FedAvg on its own is not a privacy
  guarantee.
- Possible extensions, not implemented: a Raft-replicated coordinator to remove the
  single point of failure, and gossip averaging between workers (decentralized FL).

## Dashboard

`dashboard/index.html` is a static, dependency-free page. Open it by double-clicking; it needs no server.
Twelve sheets: overview, centralized vs FL, data splits, communication, stragglers, failures, minimum
participation, multi-node, **round replay**, **compare runs**, run explorer, method and limits.

- **Round replay**: an animated coordinator and workers. Play, pause, step or scrub through any run and watch
  the model go out, the updates come back (or arrive late, get rejected, or never come because the worker died),
  the FedAvg shares `n_i / N`, and the accuracy change. Space plays, arrow keys step.
- **Compare runs**: tick up to five runs plus the centralized baseline and overlay them on one chart.
- Charts: drag to zoom, click a legend entry to hide a line, click a point to open that round in the replay.
  Every card can export its data as CSV and its chart as PNG.
- Workers-by-rounds heatmaps on the Failures and Participation sheets show who answered every attempt.
- The URL records the sheet and the selections, so a view can be shared as a link. Keys: `1`-`9`,`0` jump to a
  sheet, `[` and `]` step through them. The theme button cycles system / light / dark.

To refresh it after new runs, copy `results/` and `figures/summary.csv` from the cluster into `cluster_data/` and
run `python3 build_dashboard.py`. Checks: `python3 verify.py` (data), `node dashboard/tests/derive.test.js`
(replay logic) and `dashboard/tests/selftest.html` (interactions, expect "all 25 checks passed").
