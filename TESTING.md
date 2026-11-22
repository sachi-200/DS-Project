# What we tested and how

Short version: we checked that the system does what the proposal says, using small manual tests on the
cluster plus one script (`verify.py`) that re-checks all saved results.

## 1. Quick run on the cluster (manual)
- Ran 3 rounds with 5 workers on a compute node (`run_experiment.py`).
- Result: all 5 workers answered every round, accuracy went 96.4% → 97.8% → 98.2%.
- Round 0 (untrained model) was identical to our saved runs, so runs are reproducible.

## 2. FedAvg is correct (code read)
- In `coordinator.py` each update is weighted by its sample count and only accepted updates are used.
- A round that is aborted does not change the model.

## 3. Data splits (manual + `verify.py`)
- All splits (IID, Dirichlet, mixed, 2-classes) hold exactly 60,000 samples with no sample on two workers.
- The class counts we report match the real MNIST labels.
- IID workers see all 10 digits; the 2-classes split gives each worker exactly 2.
- **Finding:** the 4-worker 2-classes split only covers digits 0–7, so its accuracy cannot pass about 80%.
  That is why the multi-node run got 78%. The 5-worker version covers all 10 digits (95%).

## 4. Failures (read from the saved event logs)
| Test | What we saw |
|---|---|
| Duplicate / old / NaN update | all three rejected, model unharmed |
| Worker crash | noticed immediately, training continues with the rest |
| Worker hang | noticed in about 3 s by missing heartbeats; without heartbeats every round waits the full 30 s |
| Coordinator crash | restarted from checkpoint, round ids carried on |
| Worker reconnects | re-registered and its update was accepted |
| Too many workers lost | rounds abort, then the coordinator stops cleanly |

## 5. Multi-node runs on real cluster nodes
Coordinator on its own node, 4 workers on 4 other nodes. Five runs, each checked (30 or 20 rounds, no errors):
IID (twice, identical results), 2-classes (78%, see finding above), worker crash, mixed (99.3%).

## 6. `verify.py` (automatic, 103 checks, all pass)
Run `python3 verify.py` from the repo root. It checks, for every run:
1. Splits are disjoint and match the real MNIST labels.
2. Round logs: ids only go up, version +1 on commit and unchanged on abort, commit only when enough workers answered, bytes = workers × model size.
3. `summary.csv` and the dashboard data match the raw result files.
4. Centralized and federated runs use the same settings (batch 32, lr 0.05, seed 0, 1 local epoch).
5. Straggler runs close at the deadline and reject the late worker; a higher minimum-participation threshold gives more aborted rounds; heartbeats cut hang time.

## 7. The dashboard itself (automatic)
- `node dashboard/tests/derive.test.js`: for every attempt of all 20 runs, the worker stories used by the replay
  add up (FedAvg shares sum to 1, accepted workers and sample counts match `rounds.csv`; 485 attempts, 0 mismatches).
  Across all runs it finds exactly one "invalid update" (the injected NaN) and 7 worker deaths, as injected.
- `dashboard/tests/selftest.html`: open it in a browser (about 15 s). It drives the real page with synthetic
  clicks and keys: tab shortcuts, legend toggle, drag-to-zoom, click a chart point to open the replay, replay
  play/pause/step/jump, URL state, theme, CSV and PNG export, and that all 12 sheets render. 25 checks, all pass.
- Looked at screenshots of the new sheets and the changed ones in light mode, and of the replay in dark mode (you also checked the Communication sheet in dark mode). The other sheets in dark mode were not re-checked.

## What we did NOT check
- Only one seed per experiment, so differences of a few hundredths of a percent are noise.
- Multi-node runs have 4 workers (single-node used 5), and only a worker crash was tried across nodes.
- The dashboard was tested in headless Chrome only (not Firefox or Safari); hover tooltips were checked by eye in screenshots, not by script.
- The final report is not written yet.
