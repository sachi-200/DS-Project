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
| `experiments_extra.sh` | Non-IID crash, 4/6 workers, local epochs, extra seeds (also run by `experiments.sh`) |
| `plot_results.py` | Figures in `figures/` and `figures/summary.csv` (+ `seeds.csv` when seed repeats exist) |
| `slurm/fl_job.sbatch` | Multi-node run on RCE with Slurm (coordinator shares the first node) |
| `slurm/fl_multinode.sbatch` | Multi-node run with the coordinator alone on the first node |
| `tests/` | pytest suite: protocol, partitions, validation, FedAvg, end-to-end rounds over TCP |
| `verify.py` | Re-checks every saved result (`cluster_data/`) for invariants |
| `build_dashboard.py` | Bakes `cluster_data/` into `dashboard/data.js` |
| `dashboard/` | Offline dashboard: open `dashboard/index.html` in a browser |
| `cluster_data/` | The canonical results, figures and Slurm logs from the RCE cluster |

`results/` and `figures/` are local output (ignored by git); copy finished cluster runs into
`cluster_data/`.

## Quick start

```bash
pip install -r requirements.txt
python3 prepare_data.py --workers 4 5 6  # MNIST + partitions for 4, 5 and 6 workers
python3 run_experiment.py --name fl_iid --partition data/partitions/iid_5.npz -- --rounds 10
cat results/fl_iid/rounds.csv
./experiments.sh                        # everything (~2 hours), then figures/
python3 -m pytest tests                 # unit + end-to-end tests (~30 s)
python3 verify.py                       # invariants over the saved cluster results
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
   - the protocol version is wrong (`bad_version`);
   - the worker id doesn't match the connection (`worker_id_mismatch`);
   - the `round_id` is old or not an integer (`stale_round`), from the future (`future_round`),
     or for the current round after it already closed (`round_closed`);
   - the worker wasn't invited to this round (`not_invited`);
   - the worker already answered this round, well or badly (`duplicate`);
   - the sample count isn't a positive integer (`bad_sample_count`) or differs from the count
     the worker registered with (`sample_count_mismatch`), so a worker cannot inflate its
     FedAvg weight;
   - `train_loss` isn't a finite number (`bad_train_loss`);
   - the weights have the wrong size (`bad_shape`) or contain NaN/inf (`non_finite`);
   - with `--max-update-norm R`, the weights are further than R (L2) from the global model
     (`update_too_large`; off by default).

   Validation never raises on peer input, so a malformed message can only be rejected.
3. **Close.** The round closes when every invited worker that is still alive has replied
   (`all_replied`), when nobody is left to wait for because some invited workers died
   (`workers_lost`), or when the deadline passes (`deadline`).
4. **Decide.** With at least `--min-participation` valid updates, aggregate. Otherwise
   abort and retry with the same model. After `--max-attempts` consecutive aborts, stop.
5. **Aggregate.** FedAvg over the accepted updates only:
   w = Σ (n_i / Σ n_accepted) · w_i. Then evaluate on the test set and checkpoint.

**Failure detection.** Workers send a heartbeat every second. A worker that is silent for
`--heartbeat-timeout` seconds, or whose connection closes, is marked dead: the current
round stops waiting for it and later rounds leave it out. A worker whose connection
drops reconnects and registers again. If the drop interrupted sending its update (a
failed send, or the connection closing while it trained), it keeps the update and resends
it after reconnecting; the coordinator accepts it if that round is still open and rejects
it as stale otherwise.

**Registration.** `REGISTER` must carry a non-negative integer id and a positive sample
count. If another connection already holds the id and has been heard from within the
heartbeat timeout (5 s when heartbeats are off), the newcomer gets `REJECT
worker_id_in_use`, so two processes misconfigured with the same id cannot keep kicking
each other off. A genuine reconnect gets in as soon as the old connection closes or goes
silent. Workers retry refused registrations and give up after `--reconnect-timeout`.

**Argument checks.** The coordinator refuses `--min-participation 0` (it would commit an
empty round), non-positive timeouts, rounds or learning rate, and warns when
`--min-participation` exceeds `--expected-workers`.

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
| `--drop-late` | not a fault: stop training at the round deadline and skip the upload (saves bytes; off by default so late updates are visibly rejected) |

The coordinator flag `--crash-after-version V` simulates a coordinator crash; with
`run_experiment.py --restart-coordinator` it is restarted with `--resume`.

`run_experiment.py --seed S` seeds the coordinator (model init) and every worker (batch
order); `--worker-arg=FLAG` passes a flag to every worker. On Slurm, `WORKER_FAULTS="2:--crash-at-round=8 3:--slow=10"`
gives per-worker flags to either sbatch script.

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
- 2 classes per worker with only 4 workers covers digits 0-7, which caps accuracy near 80%.
  `prepare_data.py` now warns about this and also writes `classes3_4`, which covers all 10.

## Limitations

- **No authentication or encryption.** Anyone who can reach the port can register under
  any free worker id and send updates; traffic is plain TCP. Fine on a private cluster
  network, not on the open internet (would need TLS and per-worker credentials).
- **Single coordinator.** It is a single point of failure. A crash loses at most the open
  round: the checkpoint lets a restarted coordinator resume, and workers reconnect on their
  own, but nothing takes over automatically while it is down.
- **Not Byzantine-robust.** Validation catches malformed, stale, duplicate, non-finite and
  (optionally) oversized updates, and sample counts are pinned to registration, but a
  worker that sends plausible-looking poisoned weights is still averaged in. Robust
  aggregation (median, trimmed mean, Krum) is out of scope.
- **Sample counts are self-reported** at registration; the coordinator cannot check them
  against the data it never sees.
- A worker keeps training a round it can no longer win (unless `--drop-late`), and a
  straggler slower than the deadline is late every round.
- Possible extensions, not implemented: a Raft-replicated coordinator to remove the
  single point of failure, and gossip averaging between workers (decentralized FL).

## Dashboard

`dashboard/index.html` is a static, dependency-free page. Open it by double-clicking; it needs no server.
Thirteen sheets: overview, centralized vs FL, data splits, communication, stragglers, failures, minimum
participation, multi-node, **more experiments** (non-IID crashes, 4-6 workers, local epochs, seeds),
**round replay**, **compare runs**, run explorer, method and limits. Every run picker groups the runs by
experiment and shows a one-line description of the selected run.

- **Round replay**: an animated coordinator and workers. Play, pause, step or scrub through any run and watch
  the model go out, the updates come back (or arrive late, get rejected, or never come because the worker died),
  the FedAvg shares `n_i / N`, and the accuracy change. Space plays, arrow keys step.
- **Compare runs**: tick up to five runs plus the centralized baseline and overlay them on one chart.
- Charts: drag to zoom, click a legend entry to hide a line, click a point to open that round in the replay.
  Every card can export its data as CSV and its chart as PNG.
- Workers-by-rounds heatmaps on the Failures and Participation sheets show who answered every attempt.
- The URL records the sheet and the selections, so a view can be shared as a link. Keys: `1`-`9`,`0` jump to a
  sheet, `[` and `]` step through them. The theme button cycles system / light / dark.

To refresh it after new runs, copy `results/` and `figures/` from the cluster into `cluster_data/` and
run `python3 build_dashboard.py`.

**Live version (Streamlit).** `dashboard_app/streamlit_app.py` serves the same page through Streamlit. It
rebuilds the data from `cluster_data/` on start (into a temporary file; nothing in the repo is changed),
so after pushing new results or dashboard changes the deployed app shows them without running
`build_dashboard.py`. Deploy on [Streamlit Community Cloud](https://share.streamlit.io) with repository
this repo, branch `main` and main file `dashboard_app/streamlit_app.py`; it redeploys on every push.
`dashboard_app/requirements.txt` only lists Streamlit, so the cloud does not install PyTorch. Locally:
`pip install streamlit && streamlit run dashboard_app/streamlit_app.py`. Checks: `python3 -m pytest tests` (code), `python3 verify.py` (data),
`node dashboard/tests/derive.test.js` (replay logic) and `dashboard/tests/selftest.html` (interactions,
expect "all 25 checks passed").
