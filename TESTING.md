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

## 6. Code tests: `python3 -m pytest tests` (automatic, 91 tests, ~20 s, all pass)
No MNIST files needed (the coordinator's test set is replaced by 50 random images).
- `test_protocol.py`: framing round-trip, byte counting, oversized / non-JSON / non-object headers,
  EOF mid-frame.
- `test_data.py`: every split is disjoint and complete; k classes per worker; a split that leaves
  digits uncovered warns; an impossible Dirichlet split fails instead of looping forever.
- `test_coordinator.py`: FedAvg against a hand calculation; argument checks (`--min-participation 0`
  is refused); registration (bad ids/counts refused, a live duplicate id refused, a real reconnect
  allowed); **every one of the 13 rejection reasons**, including the ones no experiment triggers
  (`bad_version`, `worker_id_mismatch`, `future_round`, `not_invited`, `bad_sample_count`,
  `sample_count_mismatch`, `bad_train_loss`, `bad_shape`, `update_too_large`).
- `test_integration.py`: a real coordinator over real TCP with scripted workers: FedAvg end to end
  (unequal shards give exactly the weighted mean), deadline + late update rejected, abort below the
  minimum then stop with the model untouched, crash closes the round early (`workers_lost`),
  heartbeats catch a hung worker, duplicate id refused over the wire, reconnect + resend accepted,
  garbage frames and a non-numeric `train_loss` don't crash it, resume continues ids and versions,
  no workers at all.
- `test_worker.py`: a failed send or a connection lost during training keeps the update for resending;
  `--drop-late` skips the upload; stale/corrupt fault flags.

Ran the suite three times in a row to check for flaky timing: 91/91 each time.

**Bugs these found and fixed:** a non-numeric `train_loss` crashed the coordinator; a worker could
claim any sample count and dominate FedAvg; `--min-participation 0` committed empty rounds (model
zeroed, division by zero); two workers with the same id kicked each other off forever; an update
lost to a real (not injected) disconnect was never resent; rounds whose workers died were labelled
`all_replied`.

**Smoke runs after the fixes** (real processes, one machine): bad messages, coordinator restart,
`--drop-late` straggler and the new non-IID crash all behave as before or as designed. The
`fl_classes2` curve is identical to the cluster run up to the crash round, so the fixes did not change
training.

## 7. `verify.py` (automatic, 103 checks on the current data, all pass)
Run `python3 verify.py` from the repo root. It checks, for every run:
1. Splits are disjoint and match the real MNIST labels.
2. Round logs: ids only go up, version +1 on commit and unchanged on abort, commit only when enough workers answered, bytes = workers × model size.
3. `summary.csv` and the dashboard data match the raw result files.
4. Centralized and federated runs use the same settings (batch 32, lr 0.05, seed 0, 1 local epoch).
5. Straggler runs close at the deadline and reject the late worker; a higher minimum-participation threshold gives more aborted rounds; heartbeats cut hang time.
6. The extra experiments, once their results are in `cluster_data/` (skipped until then): the crashed
   worker in the non-IID runs never comes back and later rounds still commit; 4/6-worker runs use every
   worker; local-epoch and seed runs used the settings their names say.

## 8. The dashboard itself (automatic)
- `node dashboard/tests/derive.test.js`: for every attempt of all 20 runs, the worker stories used by the replay
  add up (FedAvg shares sum to 1, accepted workers and sample counts match `rounds.csv`; 485 attempts, 0 mismatches).
  Across all runs it finds exactly one "invalid update" (the injected NaN) and 7 worker deaths, as injected.
- `dashboard/tests/selftest.html`: open it in a browser (about 15 s). It drives the real page with synthetic
  clicks and keys: tab shortcuts, legend toggle, drag-to-zoom, click a chart point to open the replay, replay
  play/pause/step/jump, URL state, theme, CSV and PNG export, and that all 12 sheets render. 25 checks, all pass.
- Looked at screenshots of the new sheets and the changed ones in light mode, and of the replay in dark mode (you also checked the Communication sheet in dark mode). The other sheets in dark mode were not re-checked.

## What we did NOT check
- Only one seed per experiment so far, so differences of a few hundredths of a percent are noise
  (`experiments_extra.sh` adds seeds 1 and 2 for IID and 2-classes).
- Multi-node runs have 4 workers (single-node used 5), and only a worker crash was tried across nodes
  (`experiments_extra.sh` lists straggler and hang runs for the cluster).
- The dashboard was tested in headless Chrome only (not Firefox or Safari); hover tooltips were checked by eye in screenshots, not by script.
- The final report is not written yet.
