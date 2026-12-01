// Builds report/FL_Report_Team16.docx from the figures in cluster_data/figures.
//   npm install docx   (once, anywhere on NODE_PATH)
//   node report/build_report.js
// Text marked TODO (yellow) is filled in after experiments_extra.sh has run.

const fs = require("fs");
const path = require("path");
const {
  Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell, WidthType,
  ShadingType, AlignmentType, HeadingLevel, LevelFormat, BorderStyle, Footer, PageNumber,
  TableOfContents, PageBreak,
} = require("docx");

const ROOT = path.join(__dirname, "..");
const FIG = path.join(ROOT, "cluster_data", "figures");
const OUT = path.join(__dirname, "FL_Report_Team16.docx");
const CONTENT_W = 9026; // A4 width minus two 1-inch margins, in DXA
const FONT = "Arial";

// ---------------------------------------------------------------- helpers
// References, numbered in this order. Cite in text with {{key}} or {{key1,key2}}.
const REFS = [
  ["fedavg", "H. B. McMahan, E. Moore, D. Ramage, S. Hampson and B. Ag\u00fcera y Arcas. Communication-efficient learning of deep networks from decentralized data. In Proc. AISTATS, 2017."],
  ["kairouz", "P. Kairouz, H. B. McMahan, B. Avent et al. Advances and open problems in federated learning. Foundations and Trends in Machine Learning, 14(1\u20132):1\u2013210, 2021."],
  ["course", "Distributed Systems, course project brief \u201cDistributed Federated Learning\u201d. International Institute of Information Technology (IIIT) Hyderabad, Monsoon 2026."],
  ["proposal", "T. Ramaswamy and S. Thonse Rao. Project proposal: Distributed Federated Learning with Fault-Tolerant Round Coordination. Team 16, Distributed Systems, IIIT Hyderabad, 2026."],
  ["bonawitz", "K. Bonawitz, H. Eichner, W. Grieskamp et al. Towards federated learning at scale: System design. In Proc. MLSys, 2019."],
  ["ps", "M. Li, D. G. Andersen, J. W. Park et al. Scaling distributed machine learning with the parameter server. In Proc. USENIX OSDI, 2014."],
  ["mapreduce", "J. Dean and S. Ghemawat. MapReduce: Simplified data processing on large clusters. In Proc. USENIX OSDI, 2004."],
  ["chandra", "T. D. Chandra and S. Toueg. Unreliable failure detectors for reliable distributed systems. Journal of the ACM, 43(2):225\u2013267, 1996."],
  ["pytorch", "A. Paszke, S. Gross, F. Massa et al. PyTorch: An imperative style, high-performance deep learning library. In Proc. NeurIPS, 2019."],
  ["lecun", "Y. LeCun, L. Bottou, Y. Bengio and P. Haffner. Gradient-based learning applied to document recognition. Proceedings of the IEEE, 86(11):2278\u20132324, 1998."],
  ["hsu", "T.-M. H. Hsu, H. Qi and M. Brown. Measuring the effects of non-identical data distribution for federated visual classification. arXiv:1909.06335, 2019."],
  ["zhao", "Y. Zhao, M. Li, L. Lai, N. Suda, D. Civin and V. Chandra. Federated learning with non-IID data. arXiv:1806.00582, 2018."],
  ["fedprox", "T. Li, A. K. Sahu, M. Zaheer, M. Sanjabi, A. Talwalkar and V. Smith. Federated optimization in heterogeneous networks. In Proc. MLSys, 2020."],
  ["raft", "D. Ongaro and J. Ousterhout. In search of an understandable consensus algorithm. In Proc. USENIX ATC, 2014."],
  ["yin", "D. Yin, Y. Chen, K. Ramchandran and P. Bartlett. Byzantine-robust distributed learning: Towards optimal statistical rates. In Proc. ICML, 2018."],
  ["krum", "P. Blanchard, E. M. El Mhamdi, R. Guerraoui and J. Stainer. Machine learning with adversaries: Byzantine tolerant gradient descent. In Proc. NeurIPS, 2017."],
  ["zhu", "L. Zhu, Z. Liu and S. Han. Deep leakage from gradients. In Proc. NeurIPS, 2019."],
  ["abadi", "M. Abadi, A. Chu, I. Goodfellow et al. Deep learning with differential privacy. In Proc. ACM CCS, 2016."],
  ["secagg", "K. Bonawitz, V. Ivanov, B. Kreuter et al. Practical secure aggregation for privacy-preserving machine learning. In Proc. ACM CCS, 2017."],
];
const REF_NO = Object.fromEntries(REFS.map(([k], i) => [k, i + 1]));
const cite = (text) => text.replace(/\{\{([a-z0-9,]+)\}\}/g, (_, ks) => "[" + ks.split(",").map((k) => { if (!REF_NO[k]) throw new Error("unknown ref " + k); return REF_NO[k]; }).join(", ") + "]");

// Inline markup: **bold**, `code`, [[TODO text]] (highlighted placeholder), {{ref}} citations.
function runs(text, base = {}) {
  text = cite(text);
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\])/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(new TextRun({ text: text.slice(last, m.index), ...base }));
    const t = m[0];
    if (t.startsWith("**")) out.push(new TextRun({ text: t.slice(2, -2), bold: true, ...base }));
    else if (t.startsWith("`")) out.push(new TextRun({ text: t.slice(1, -1), font: "Consolas", size: 20, ...base }));
    else out.push(new TextRun({ text: "TODO: " + t.slice(2, -2), highlight: "yellow", ...base }));
    last = m.index + t.length;
  }
  if (last < text.length) out.push(new TextRun({ text: text.slice(last), ...base }));
  return out;
}

const P = (text, opts = {}) => new Paragraph({ children: runs(text), spacing: { after: 120 }, ...opts });
const H1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(t)] });
const H2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(t)] });
const bullet = (t, level = 0) => new Paragraph({ numbering: { reference: "bullets", level }, children: runs(t), spacing: { after: 60 } });
const numbered = (t) => new Paragraph({ numbering: { reference: "steps", level: 0 }, children: runs(t), spacing: { after: 60 } });
const eq = (t) => new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 120 },
  children: [new TextRun({ text: t, italics: true })] });

let figNo = 0, tabNo = 0;
function figure(file, caption, widthPx = 600) {
  const p = fs.existsSync(path.join(FIG, file)) ? path.join(FIG, file) : path.join(__dirname, file);
  const buf = fs.readFileSync(p);
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20); // PNG IHDR
  figNo += 1;
  return [
    new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 120, after: 60 },
      children: [new ImageRun({ type: "png", data: buf, transformation: { width: widthPx, height: Math.round(widthPx * h / w) },
        altText: { title: `Figure ${figNo}`, description: caption, name: file } })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 },
      children: [new TextRun({ text: `Figure ${figNo}. `, bold: true, size: 19 }), ...runs(caption, { size: 19 })] }),
  ];
}

const border = { style: BorderStyle.SINGLE, size: 4, color: "B7B7B7" };
const borders = { top: border, bottom: border, left: border, right: border };
function table(headers, rows, widths, caption) {
  const total = widths.reduce((a, b) => a + b, 0);
  widths = widths.map((w) => Math.round(w * CONTENT_W / total));
  widths[widths.length - 1] += CONTENT_W - widths.reduce((a, b) => a + b, 0);
  const cell = (text, i, head) => new TableCell({
    borders, width: { size: widths[i], type: WidthType.DXA },
    shading: head ? { fill: "DCE6F2", type: ShadingType.CLEAR, color: "auto" } : undefined,
    margins: { top: 50, bottom: 50, left: 90, right: 90 },
    children: [new Paragraph({ children: runs(String(text), { size: 18, bold: head || undefined }) })],
  });
  tabNo += 1;
  return [
    new Paragraph({ keepNext: true, spacing: { before: 120, after: 60 },
      children: [new TextRun({ text: `Table ${tabNo}. `, bold: true, size: 19 }), ...runs(caption, { size: 19 })] }),
    new Table({
      width: { size: CONTENT_W, type: WidthType.DXA }, columnWidths: widths,
      rows: [new TableRow({ tableHeader: true, children: headers.map((h, i) => cell(h, i, true)) }),
        ...rows.map((r) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, i, false)) }))],
    }),
    new Paragraph({ spacing: { after: 120 }, children: [] }),
  ];
}

// ---------------------------------------------------------------- content
const body = [];
const add = (...xs) => xs.flat().forEach((x) => body.push(x));

// Title block
add(
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 1800, after: 200 },
    children: [new TextRun({ text: "Distributed Federated Learning with", size: 40, bold: true })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 480 },
    children: [new TextRun({ text: "Fault-Tolerant Round Coordination", size: 40, bold: true })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 },
    children: [new TextRun({ text: "Final project report, Distributed Systems, IIIT Hyderabad · Team 16", size: 26 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 },
    children: [new TextRun({ text: "Tejasvini Ramaswamy (2023113016)", size: 24 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 720 },
    children: [new TextRun({ text: "Sachi Thonse Rao (2023101120)", size: 24 })] }),
);

add(new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: "Abstract", bold: true, size: 24 })] }));
add(P("We built a federated-learning system in which one coordinator and 4 to 6 worker processes train a " +
  "small convolutional network on MNIST. Each worker keeps a private shard of the training data; only model " +
  "weights travel over the network. The coordinator runs a round state machine with strictly increasing round " +
  "identifiers, a per-round deadline, a minimum-participation threshold, validation of every incoming update, " +
  "heartbeat-based failure detection and checkpoint/resume. Updates are combined with sample-weighted FedAvg."));
add(P("On the RCE cluster, federated training on an IID split reaches 99.28% test accuracy after 30 rounds, " +
  "against 99.33% for centralized training with the same model and hyperparameters, in less than half the " +
  "wall-clock time. Non-IID data slows convergence, and an extreme split with two digits per worker ends at " +
  "95.1%. Each round moves about 1.87 MB for five workers. The system keeps training through stragglers, worker " +
  "crashes and hangs, malformed or stale updates and a coordinator crash, and stops cleanly when too few workers " +
  "remain. With non-IID data, however, a crash can remove whole classes from training: losing the only worker " +
  "that holds two digits drops final accuracy from 95.1% to 78.4%. We report each of these behaviours with " +
  "measurements, together with the effect of 4 to 6 workers, more local epochs and different seeds, and " +
  "describe how the code was tested."));

add(new Paragraph({ children: [new PageBreak()] }));
add(new TableOfContents("Contents", { hyperlink: true, headingStyleRange: "1-2" }));
add(new Paragraph({ children: [new PageBreak()] }));

// 1 Introduction
add(H1("1. Introduction"));
add(P("In federated learning (FL) {{fedavg,kairouz}} the training data stays on the devices that own it. A central server sends the " +
  "current model to the clients, each client trains on its own data, and the server combines the returned models. " +
  "This makes model training a distributed-systems problem: the server must coordinate rounds among clients that " +
  "can be slow, crash, hang, reconnect or send bad data, and every round costs network traffic."));
add(P("The project brief {{course}} and our proposal {{proposal}} asked for a coordinator and 4 to 6 workers with private shards, sample-weighted FedAvg, " +
  "uniform and non-IID splits, round identifiers and timeouts so that late updates are rejected, a stated minimum " +
  "participation, a comparison with centralized training, and measurements of bytes per round, convergence and " +
  "behaviour under slow or crashed workers. This report describes the design (Section 2), the implementation " +
  "(Section 3), the experimental setup (Section 4), the results (Section 5), how we tested the system (Section 6) " +
  "and its limitations (Section 7)."));

// 2 Design
add(H1("2. System design"));
add(H2("2.1 Architecture"));
add(P("The system has two kinds of processes (Figure 1). The **coordinator** owns the global model and makes every " +
  "decision about rounds. Each **worker** owns one data shard, which it loads from disk and never sends anywhere. " +
  "Workers connect to the coordinator over TCP and keep the connection open for the whole run. Training runs in " +
  "rounds: the coordinator sends the global model to the live workers, each trains locally for a fixed number of " +
  "epochs, and the coordinator aggregates the valid replies into a new global model. This is the client-server " +
  "structure of production FL systems {{bonawitz}}. It resembles a parameter server {{ps}}, except that workers never " +
  "share data and the coordinator exchanges whole models once per round instead of gradients after every step."));
add(figure("architecture.png", "System architecture. The coordinator is the only decision-maker; workers only talk to the coordinator.", 560));
add(P("Messages are length-prefixed frames: a 4-byte header length and an 8-byte payload length, a JSON header and " +
  "an optional raw float32 payload holding the flattened model weights. Every header carries a protocol version. " +
  "Frame sizes are bounded so a corrupt or hostile length field cannot make the receiver allocate gigabytes."));
add(table(["Message", "Direction", "Contents"], [
  ["REGISTER", "worker → coordinator", "worker id, number of local samples"],
  ["WELCOME / REJECT", "coordinator → worker", "accepted, or refused with a reason (bad registration, id already in use)"],
  ["TRAIN", "coordinator → worker", "round_id, model version, hyperparameters, deadline; payload: global weights"],
  ["UPDATE", "worker → coordinator", "round_id, sample count, training loss; payload: local weights"],
  ["HEARTBEAT", "worker → coordinator", "sent every second, used for failure detection"],
  ["SHUTDOWN", "coordinator → worker", "training finished"],
], [2, 2.2, 5.8], "Protocol messages."));

add(H2("2.2 Round state machine"));
add(P("The coordinator keeps two counters. `round_id` identifies an attempt and never repeats, even across a " +
  "coordinator restart. `version` counts committed aggregations, so it only moves when the model changes. Each " +
  "attempt goes through five steps:"));
add(numbered("**Start.** Increment `round_id` and write it to the checkpoint before sending anything. Send TRAIN to every live worker (the invited set) and start the deadline timer."));
add(numbered("**Collect.** Validate each UPDATE (Section 2.3). Valid updates are kept; invalid ones are rejected and logged with a reason."));
add(numbered("**Close.** The round closes when every invited worker that is still alive has answered (`all_replied`), when nobody is left to wait for because invited workers died (`workers_lost`), or when the deadline passes (`deadline`)."));
add(numbered("**Decide.** With at least `min_participation` valid updates the round commits. Otherwise it aborts, the model is unchanged, and a new attempt with a fresh `round_id` starts after a short back-off. After `max_attempts` consecutive aborts the coordinator stops."));
add(numbered("**Aggregate.** Apply FedAvg to the accepted updates, evaluate on the test set, increment `version` and write the checkpoint atomically."));
add(P("FedAvg {{fedavg}} weights each accepted update by the number of samples it was trained on:"));
add(eq("w(t+1) = Σ_i (n_i / N) · w_i,   N = Σ_i n_i over accepted updates only"));
add(P("The minimum-participation rule works like a quorum, but it is a local check made by the only " +
  "decision-maker, so no consensus protocol is needed."));
add(P("Structurally, a round is one map-reduce step {{mapreduce}}: local training is the map and weighted averaging " +
  "the reduce. We do not use a MapReduce framework, because its fault tolerance re-executes a failed task on " +
  "another copy of the data, and here each shard exists only on its own worker. Deadlines and minimum " +
  "participation take the place of re-execution."));

add(H2("2.3 Update validation"));
add(P("Validation never raises an exception on peer input, so a malformed message can only be rejected; it cannot " +
  "crash the coordinator. Checks run in this order, and the first failure decides the reason:"));
add(table(["Reason", "Meaning"], [
  ["bad_version", "protocol version is not the one we speak"],
  ["worker_id_mismatch", "header claims a different worker id than the one registered on this connection"],
  ["stale_round", "round_id is older than the current round, or not an integer"],
  ["future_round", "round_id is newer than the current round"],
  ["round_closed", "right round, but it has already closed (a late update)"],
  ["not_invited", "worker joined after the round started"],
  ["duplicate", "worker already answered this round, validly or not"],
  ["bad_sample_count / sample_count_mismatch", "sample count is not a positive integer, or differs from the count given at registration (stops a worker from inflating its FedAvg weight)"],
  ["bad_train_loss", "training loss is not a finite number"],
  ["bad_shape / non_finite", "wrong number of weights, or NaN/inf values"],
  ["update_too_large", "optional: weights further than a set L2 distance from the global model"],
], [3, 7], "Rejection reasons, in the order they are checked."));
add(P("An update rejected for its content (sample count, loss, shape, values) still counts as that worker's answer, " +
  "so the round does not wait for it until the deadline. A stale or misrouted update does not count, because " +
  "the worker may still send its real answer."));

add(H2("2.4 Failure detection and recovery"));
add(bullet("**Crashed worker.** The coordinator sees the TCP connection close and marks the worker dead at once. The open round stops waiting for it, and later rounds do not invite it."));
add(bullet("**Hung worker.** A process that stops responding but keeps its socket open is only caught by heartbeats, a timeout-based failure detector {{chandra}}. A worker silent for longer than the heartbeat timeout is marked dead. Without heartbeats, each round waits for the full deadline."));
add(bullet("**Disconnected worker.** The worker reconnects and registers again under the same id. If the drop interrupted sending its update, it resends it; the coordinator accepts it if that round is still open. A second process using an id that is held by a live connection is refused (`worker_id_in_use`), so two misconfigured workers cannot keep kicking each other off."));
add(bullet("**Coordinator crash.** The checkpoint holds the global model, `round_id`, `version` and start time, written atomically (write to a temporary file, then rename). Restarted with `--resume`, the coordinator continues from the last committed version with a fresh round id; workers reconnect by themselves."));
add(bullet("**Too few workers.** If fewer than `min_participation` workers remain, rounds abort, and after `max_attempts` aborts the coordinator stops with `insufficient_participation` instead of looping forever."));

// 3 Implementation
add(H1("3. Implementation"));
add(P("The system is about 1,350 lines of Python (plus 870 lines of tests) using PyTorch {{pytorch}} for the model and the standard library for " +
  "networking (one thread per connection feeding a single event queue, so all round state is touched by one thread)."));
add(table(["File", "Role"], [
  ["fedlearn/model.py", "CNN, local training loop, evaluation, flat weight vectors"],
  ["fedlearn/data.py", "MNIST loading; IID, k-classes-per-worker, Dirichlet and mixed partitions"],
  ["fedlearn/protocol.py", "framing, message types, byte counters"],
  ["coordinator.py", "round state machine, validation, FedAvg, heartbeats, checkpoints, metrics"],
  ["worker.py", "local training, heartbeats, reconnects, fault-injection flags"],
  ["centralized.py", "baseline: same model and hyperparameters on the full training set"],
  ["prepare_data.py, run_experiment.py", "write partitions; launch one experiment locally"],
  ["slurm/*.sbatch", "multi-node runs on the RCE cluster"],
  ["plot_results.py, verify.py, dashboard/", "figures, automatic checks over saved results, interactive dashboard"],
], [3.2, 6.8], "Main components."));
add(H2("3.1 Model and data"));
add(P("The model is a small CNN with two convolutional layers and two fully connected layers: 46,730 parameters, " +
  "186,920 bytes as float32. MNIST {{lecun}} has 60,000 training and 10,000 test images. The coordinator holds only the test " +
  "set, for evaluation. We generate four kinds of splits (Figure 2):"));
add(bullet("**IID:** shuffled and cut into equal shards; every worker sees all 10 digits."));
add(bullet("**Dirichlet(0.3):** class proportions per worker drawn from a Dirichlet distribution, a common way to simulate non-IID clients {{hsu}}; shard sizes range from 6,624 to 23,910."));
add(bullet("**Mixed:** three IID workers with large shards and two skewed workers that hold only two digits each."));
add(bullet("**k classes per worker:** each worker holds only k digits. With 5 workers and k = 2 every digit is covered exactly once."));
add(figure("partitions_5.png", "Class distribution per worker for each split (5 workers)."));
add(P("Every partition file stores the class counts per worker, and the splits are checked to be disjoint and to " +
  "cover the training set. One problem we found: with 4 workers and 2 classes each, only digits 0 to 7 are " +
  "covered, so no model trained on that split can recognise 8 or 9. `prepare_data.py` now warns about this and " +
  "also writes a 3-classes split for 4 workers that covers all digits."));
add(H2("3.2 Fault injection"));
add(P("Faults are injected with worker flags, so every failure experiment uses the real code paths:"));
add(table(["Flag", "Effect"], [
  ["--slow S [--slow-prob P]", "straggler: S extra seconds per round (with probability P)"],
  ["--crash-at-round R", "the process exits; the coordinator sees the connection close"],
  ["--hang-at-round R", "stops responding and stops heartbeats, but keeps the socket open"],
  ["--disconnect-at-round R", "drops the connection, reconnects and resends its update"],
  ["--duplicate / --stale / --corrupt-at-round R", "sends a duplicate, an old-round or a NaN update"],
  ["coordinator --crash-after-version V", "coordinator exits after committing version V; restarted with --resume"],
], [4, 6], "Fault-injection options."));
add(H2("3.3 Metrics"));
add(P("For every attempt the coordinator writes one row to `rounds.csv`: status and close reason, invited, accepted " +
  "and rejected counts with reasons, test accuracy and loss, round time, elapsed time, and bytes sent and received " +
  "split into model downloads, model uploads and heartbeats. Bytes are counted at the coordinator's sockets and " +
  "include framing. Registrations, accepts, rejects, deaths and restarts go to `events.jsonl`."));

// 4 Setup
add(H1("4. Experimental setup"));
add(P("All runs used the IIIT RCE cluster. The single-node experiments ran the coordinator and five workers as " +
  "separate processes on one compute node, talking over TCP on localhost. The multi-node experiments put the " +
  "coordinator alone on one node and one worker on each of four other nodes, so all traffic crossed the cluster " +
  "network. Every process used one CPU thread, so workers train in parallel but each one is no faster than the " +
  "centralized baseline."));
add(table(["Setting", "Value"], [
  ["Local training", "SGD, learning rate 0.05, batch size 32, no momentum, 1 local epoch per round"],
  ["Centralized baseline", "same model and settings, 30 epochs over all 60,000 images"],
  ["FL defaults", "5 workers, 30 rounds, minimum participation 3, round deadline 30 s, heartbeat timeout 5 s, max 5 consecutive aborts"],
  ["Seed", "0 for model initialisation and batch order (partitions are fixed files)"],
], [2.6, 7.4], "Training settings."));
add(P("With one local epoch, one FL round and one centralized epoch both visit every training sample once, so " +
  "plotting accuracy against round or epoch compares equal amounts of computation."));
add(table(["Group", "Runs"], [
  ["Data distribution", "IID, Dirichlet(0.3), mixed, 2 classes per worker; centralized"],
  ["Stragglers", "one worker 10 s slower: wait for it (60 s deadline) vs 12 s deadline"],
  ["Failures", "worker crash at round 8; worker hang with and without heartbeats; coordinator crash after version 8; bad messages; 3 of 5 workers crash"],
  ["Minimum participation", "two workers 10 s slower with probability 0.5, 12 s deadline, threshold 2, 4, 5"],
  ["Multi-node", "IID (twice), 2 classes, mixed, worker crash; 4 workers on 4 nodes"],
  ["Additional", "non-IID crashes, 4 and 6 workers, 2 and 5 local epochs, seeds 1 and 2 (Section 5.7)"],
], [2.4, 7.6], "Experiments."));

// 5 Results
add(H1("5. Results"));
add(H2("5.1 Centralized vs federated, and the effect of data distribution"));
add(table(["Run", "Final acc.", "Rounds to 97%", "Rounds to 99%", "Total time", "Time per round"], [
  ["Centralized (30 epochs)", "99.33%", "1", "5", "332 s", "11.1 s"],
  ["FL IID", "99.28%", "2", "10", "146 s", "3.8 s"],
  ["FL mixed", "99.25%", "2", "7", "158 s", "4.2 s"],
  ["FL Dirichlet(0.3)", "99.11%", "3", "13", "199 s", "5.6 s"],
  ["FL 2 classes/worker", "95.13%", "never", "never", "153 s", "4.1 s"],
], [3, 1.5, 1.6, 1.6, 1.4, 1.6], "Accuracy and time, 5 workers, 30 rounds (single node)."));
add(figure("accuracy_vs_round.png", "Test accuracy per round (FL) or epoch (centralized)."));
add(P("**IID data costs almost nothing in accuracy.** After 30 rounds, FL on the IID split is 0.05 percentage " +
  "points below centralized training, which is less than the variation between seeds (Section 5.7). It needs one more round to reach 97% and five more to reach 99%, because " +
  "averaging five models that each took 375 SGD steps is less effective than 1,875 sequential steps on one " +
  "model. In wall-clock time FL is 2.3 times faster (146 s vs 332 s), because five workers train in parallel on " +
  "one fifth of the data each. The gap is smaller than 5 times because each round also includes sending the " +
  "model, waiting for the slowest worker, aggregating and evaluating."));
add(P("**Heterogeneity slows convergence, and extreme heterogeneity limits accuracy.** The mixed split behaves " +
  "like IID because the three IID workers hold 92% of the data. Dirichlet(0.3) starts lower (86% after round 1) " +
  "and shows dips at rounds 11 and 18 where the average is pulled towards the workers with the largest, most " +
  "skewed shards, but it ends within 0.2 points of IID. With 2 classes per worker, accuracy after the first " +
  "round is only 21%: each worker's model learns to output just its own two digits, and their average is poor. " +
  "Accuracy keeps rising slowly and is still improving at round 30 (95.1%). This matches earlier findings that " +
  "FedAvg loses accuracy when clients hold very different label distributions {{zhao}}, which has motivated " +
  "methods such as FedProx {{fedprox}} that limit how far each local model drifts."));
add(figure("loss_vs_round.png", "Left: test loss. Right: training loss on the data each model was trained on."));
add(P("The loss curves show a second effect. The centralized model's training loss keeps falling (to 6·10⁻⁵), " +
  "while its test loss rises after epoch 9, from 0.030 to 0.037: it starts to overfit. The FL models end with a lower " +
  "test loss (0.025 for IID) because averaging acts as a regulariser. For the 2-classes split, the training loss is " +
  "low while the test loss stays high: each worker fits its own two digits well, but the averaged model does not."));
add(figure("accuracy_vs_time.png", "Test accuracy against wall-clock time.", 470));

add(H2("5.2 Communication cost"));
add(figure("communication.png", "Left: bytes per round in the IID run. Right: accuracy against cumulative bytes."));
add(P("Each round sends the model to every worker and receives one model back from each: 5 × 187 KB ≈ 935 KB in " +
  "each direction, about **1.87 MB per round** for five workers. Framing adds 145 bytes per message (0.08%), and " +
  "heartbeats add 1.4 KB per round, which is negligible. Cost grows linearly with the number of workers and " +
  "with model size, and does not depend on the data split. Rejected and late updates are still received and " +
  "counted, so a straggler that is always late still costs its upload every round."));
add(P("Thirty rounds move 56 MB, more than the 47 MB it would take to upload the raw training set once. But FL reaches " +
  "97% after 3.7 MB and 99% after 18.7 MB (IID) or 13.1 MB (mixed), so stopping at a target accuracy is much cheaper " +
  "than centralizing the data. The comparison also understates FL's case: the data never leaves the workers, which is " +
  "the reason to use FL in the first place."));

add(H2("5.3 Stragglers"));
add(P("Worker 4 was slowed by 10 seconds every round. We compared waiting for it (60 s deadline) with a 12 s deadline."));
add(table(["Run", "Round time", "Updates used", "Late updates rejected", "Total time (20 rounds)", "Final acc."], [
  ["FL IID, no straggler", "3.8 s", "5 of 5", "0", "98 s", "99.21%"],
  ["Wait for straggler", "13.3 s", "5 of 5", "0", "291 s", "99.21%"],
  ["12 s deadline", "12.0 s", "4 of 5", "19", "261 s", "99.16%"],
], [2.6, 1.4, 1.4, 1.8, 1.8, 1.3], "Straggler handling (IID, 5 workers)."));
add(figure("stragglers_round_time.png", "Round duration with one straggler.", 500));
add(P("Without a deadline, every round takes as long as the slowest worker, here 3.5 times longer. With the 12 s " +
  "deadline the round closes without the straggler, and its update, which arrives after the next round has " +
  "started, is rejected as `stale_round` every time (19 rejections over 20 rounds; the last one arrived after " +
  "training ended). The model is trained on 4 of 5 shards each round; the 0.05-point difference in final accuracy is within seed-to-seed noise. In this run the time " +
  "saved is small (12.0 s vs 13.3 s) because we set the deadline only just below the straggler's round time; the " +
  "saving grows with how much slower the straggler is than the deadline. The worker flag `--drop-late` makes a " +
  "late worker skip the upload altogether, which saves its 187 KB per round."));

add(H2("5.4 Worker and coordinator failures"));
add(table(["Experiment", "What happened", "Effect"], [
  ["Worker crash at round 8", "connection close detected immediately; round 8 committed with 4 workers; later rounds invite 4", "round time 4.0 s → 3.0 s; final 99.17% vs 99.21%"],
  ["Worker hang, heartbeats (3 s)", "declared dead after 3.1 s without heartbeats", "same as a crash: no round waits for it"],
  ["Worker hang, no heartbeats", "not detectable; it stays invited", "every round from 8 waits the full 30 s deadline"],
  ["Coordinator crash after version 8", "restarted with --resume 6 s later; workers reconnected; round ids continued", "accuracy at every round identical to the uninterrupted run"],
  ["Bad messages", "duplicate (r3), stale (r4) and NaN (r5) updates rejected; disconnect at r6: reconnected and resent update accepted; crash at r10", "model never affected; 15 rounds committed"],
  ["3 of 5 workers crash at round 5 (min. participation 3)", "rounds 5, 6 and 7 aborted with 2 updates; then stop", "model kept at version 4 (98.51%); clean exit with insufficient_participation"],
], [2.5, 4.3, 3.2], "Failure experiments (5 workers, IID)."));
add(figure("failures_round_time.png", "Round duration under failures.", 500));
add(P("Two points stand out. First, a hung worker is only harmless if something detects it: with heartbeats it costs " +
  "one 3-second wait, without them it costs 26 extra seconds in every later round. Second, recovering the " +
  "coordinator from its checkpoint is exact: with the same seed, the accuracy at every one of the 20 rounds matches " +
  "the run without a crash, so no update was lost or applied twice. One cost is visible in the bad-messages run: " +
  "the worker that sent a stale update never sent its real one, so round 4 waited for the 30 s deadline. A stale " +
  "message does not count as an answer, because a worker may still send its real update."));
add(figure("failures_participation.png", "Workers accepted per round in the failure experiments.", 470));

add(H2("5.5 Minimum participation"));
add(P("Workers 3 and 4 were each slowed by 10 s with probability 0.5 per round, with a 12 s deadline, so in a " +
  "given round 3, 4 or 5 workers answer in time. We varied the threshold."));
add(table(["Threshold", "Attempts for 15 commits", "Aborted", "Total time", "Final acc."], [
  ["2", "15", "0", "180 s", "99.06%"],
  ["4", "21", "6", "240 s", "99.16%"],
  ["5 (all workers)", "52", "37", "595 s", "99.20%"],
], [2, 2.4, 1.4, 1.6, 1.6], "Effect of the minimum-participation threshold."));
add(figure("minpart_accuracy_vs_time.png", "Accuracy against time for different thresholds.", 470));
add(P("A higher threshold makes each committed round use more data, which may give slightly better accuracy (0.14 " +
  "points from 2 to 5, close to the 0.11-point seed variation), but it aborts more rounds, and each abort wastes a full deadline plus the traffic of the " +
  "attempt. Requiring all five workers took 3.3 times as long and 37 aborted rounds. A threshold just above half " +
  "the workers is a reasonable trade-off: it tolerates the usual stragglers but still refuses to update the model " +
  "from a small minority."));

add(H2("5.6 Multi-node runs"));
add(table(["Run (4 workers, 5 nodes)", "Final acc.", "Rounds", "Time per round", "Notes"], [
  ["IID, run 1", "99.20%", "30", "4.1 s", ""],
  ["IID, run 2", "99.20%", "30", "3.2 s", "same accuracy curve as run 1"],
  ["Mixed", "99.27%", "30", "7.2 s", ""],
  ["2 classes per worker", "77.97%", "30", "2.9 s", "digits 8 and 9 not in any shard"],
  ["Worker crash at round 8", "99.07%", "20", "3.5 s", "continued with 3 workers"],
], [2.8, 1.3, 1, 1.5, 3.4], "Multi-node runs: coordinator alone on one node, one worker per node."));
add(P("The system behaves the same when every message crosses the cluster network: the two IID runs produce " +
  "identical accuracy curves, the crash is detected and training continues, and each round moves 4 × 187 KB in " +
  "each direction. The 2-classes result is not a bug but the coverage problem from Section 3.1: with 4 workers " +
  "and 2 digits each, digits 8 and 9 are never seen, which caps accuracy near 80%."));

add(H2("5.7 Additional experiments"));
add(P("These runs were added after the main suite, on a single node with the same settings as Section 4 unless stated."));
add(P("**Crashes under non-IID data.** The crash experiments in Section 5.4 used IID data, where every worker holds " +
  "every digit and losing one costs almost nothing. We repeated the crash at round 8 on two non-IID splits (Figure 11)."));
add(figure("noniid_failures_accuracy.png", "A worker crash at round 8 under non-IID data, compared with the same split without a crash.", 470));
add(P("In the 2-classes split, worker 2 is the only owner of digits 4 and 5. When it crashed, accuracy fell from " +
  "89.6% to 77.8% in the next round and stayed there, ending at 78.4% against 95.1% without the crash. The " +
  "coordinator behaved correctly (the crash was detected and every later round committed with 4 workers), but " +
  "the model can no longer learn two of the ten digits, which caps accuracy near 80%. In the mixed split, the " +
  "crashed worker 4 is one of the two skewed workers, and its digits are also held by the three IID workers; " +
  "final accuracy was 99.25% with or without the crash. So fault tolerance at the protocol level is not enough on " +
  "its own: with non-IID data, the effect of a failure depends on whether the lost worker's data exists anywhere else."));
add(P("**Number of workers.** The brief allows 4 to 6 workers, so we repeated the IID run with 4 and 6."));
add(table(["Workers", "Accuracy after round 1", "Final accuracy (30 rounds)", "Mean round time", "MB per round"], [
  ["4", "96.71%", "99.20%", "3.6 s", "1.50"],
  ["5", "96.41%", "99.28%", "3.8 s", "1.87"],
  ["6", "95.74%", "99.24%", "3.1 s", "2.25"],
], [1.4, 2.2, 2.4, 2, 1.6], "Number of workers (IID)."));
add(P("Bytes per round grow exactly linearly, by 0.37 MB (one model down and one up) per worker. Final accuracy " +
  "does not change beyond seed-to-seed variation (see below). Early rounds are slightly worse with more workers, " +
  "because each local model is trained on a smaller shard before averaging. Rounds get shorter as shards get " +
  "smaller (3.6 s with 4 workers, 3.1 s with 6); the 5-worker run was made in an earlier job and its timing is " +
  "not directly comparable. We also ran 4 workers with 3 classes each, which covers every digit: it reaches " +
  "96.1% (best 97.1%), against 78.0% for the 4-worker 2-classes split that misses digits 8 and 9 (Section 5.6)."));
add(P("**Local epochs.** Training longer on each worker between rounds trades computation for communication."));
add(table(["Local epochs", "Accuracy after round 1", "Rounds to 99%", "MB to 99%", "Time to 99%", "Time per round", "Accuracy after 15 rounds"], [
  ["1", "96.41%", "10", "18.7", "49 s", "3.8 s", "99.06%"],
  ["2", "97.20%", "5", "9.4", "40 s", "6.9 s", "99.22%"],
  ["5", "98.24%", "3", "5.6", "57 s", "17.4 s", "99.21%"],
], [1.3, 1.6, 1.3, 1.2, 1.2, 1.3, 1.6], "Local epochs per round (IID, 5 workers)."));
add(figure("local_epochs_accuracy_vs_bytes.png", "Accuracy against cumulative bytes for 1, 2 and 5 local epochs.", 430));
add(P("With 5 local epochs the model reaches 99% after 3 rounds and 5.6 MB, a third of the traffic needed with one " +
  "epoch, consistent with the communication savings reported for FedAvg {{fedavg}}. Each round takes 4.5 times longer, so wall-clock time to 99% is about the same. On IID data, more local " +
  "work is a good trade when the network is the bottleneck. On non-IID data it is riskier, because each worker " +
  "drifts further towards its own classes before averaging {{fedprox}}; we did not test that combination."));
add(P("**Run-to-run variation.** All other runs use seed 0. We repeated the IID and 2-classes runs with seeds 1 and 2, " +
  "which change the initial model and the batch order (the partitions stay fixed)."));
add(table(["Split", "Seed 0", "Seed 1", "Seed 2", "Mean ± std. dev."], [
  ["IID", "99.28%", "99.32%", "99.12%", "99.24% ± 0.11"],
  ["2 classes per worker", "95.13%", "95.82%", "94.86%", "95.27% ± 0.50"],
], [2.6, 1.4, 1.4, 1.4, 2.2], "Final accuracy over three seeds."));
add(figure("seeds_accuracy.png", "Mean accuracy over three seeds; the band shows the minimum and maximum.", 430));
add(P("On IID data the seed changes final accuracy by about 0.1 points, so differences of that size between runs " +
  "in this report (for example FL vs centralized, 0.05 points, or the straggler deadline, 0.05 points) are within " +
  "noise. Non-IID training is much less stable: the spread is five times larger and, as the band shows, " +
  "individual rounds can differ by several points."));

// 6 Testing
add(H1("6. Testing and verification"));
add(P("We tested the system at three levels."));
add(bullet("**Unit and integration tests** (`pytest`, 91 tests, about 20 s, no dataset needed). They cover framing (including oversized and malformed frames), every partition scheme (disjoint, complete, correct class coverage), FedAvg against a hand calculation, argument checks, registration rules, all 13 rejection reasons, and end-to-end rounds over real TCP sockets with scripted workers: weighted averaging with unequal shards, deadlines and late updates, aborts and clean stop, crash and heartbeat detection, duplicate ids, reconnect and resend, garbage input, and resume. The suite passed three times in a row, so it is not timing-sensitive."));
add(bullet("**Checks over the saved results** (`verify.py`, 172 checks over 31 runs). For every run it re-checks invariants from the raw logs: round ids strictly increase, version increases by one on commit and is unchanged on abort, a round commits only with enough updates, bytes match workers × model size, splits match the real MNIST labels, the summary table and dashboard match the raw files, and each experiment shows the behaviour it was designed to show."));
add(bullet("**Dashboard tests.** A Node script checks that the per-worker data shown in the round replay adds up for all 785 attempts, and a browser self-test (25 checks) drives the real page: switching sheets, zooming, legends, the replay player, URL state and CSV/PNG export. The dashboard (`dashboard/index.html`, 13 sheets, including an animated replay of every round) is part of the submission and needs no server."));
add(P("Writing the tests found six bugs, all fixed before the final runs: a non-numeric training loss crashed the " +
  "coordinator; a worker could claim any sample count and dominate FedAvg; a minimum participation of 0 committed " +
  "empty rounds; two workers with the same id kicked each other off forever; an update lost to a real (not " +
  "injected) disconnect was never resent; and rounds whose workers had died were logged as `all_replied`. None of " +
  "these is triggered by the experiments above (the last one only changes a label in the older logs), and rerunning " +
  "the 2-classes experiment with the fixed code reproduces the same accuracy curve."));

// 7 Limitations
add(H1("7. Limitations"));
add(bullet("**Single coordinator.** It is a single point of failure. The checkpoint bounds the loss to the open round, but nothing takes over while it is down. Replicating it with a consensus protocol such as Raft {{raft}} would remove this."));
add(bullet("**No authentication or encryption.** Anyone who can reach the port can register a free worker id. This is acceptable on a private cluster network but not on the internet, where TLS and per-worker credentials would be needed."));
add(bullet("**Not robust to malicious workers.** Validation catches malformed, stale, duplicate and non-finite updates and pins sample counts to registration, but a worker that sends plausible poisoned weights is still averaged in. Robust aggregation such as the coordinate-wise median or trimmed mean {{yin}} or Krum {{krum}} is out of scope."));
add(bullet("**Self-reported sample counts.** The coordinator cannot check them against data it never sees."));
add(bullet("**Privacy.** Raw data stays on the workers, but model updates can still leak information about it, for example through gradient inversion {{zhu}} or membership inference. FedAvg alone is not a privacy guarantee; differential privacy {{abadi}} or secure aggregation {{secagg}} would be needed."));
add(bullet("**Experimental coverage.** Only the IID and 2-classes runs were repeated over three seeds; every other experiment ran once, so differences of about 0.1 points between IID-like runs are within noise. Across nodes we tested only a worker crash; stragglers, hangs, coordinator restarts and bad messages were tested with all processes on one node."));
add(bullet("**Scale.** We used at most 6 workers and one small model. With thousands of clients, client sampling and hierarchical aggregation would be needed, and the per-round cost would be dominated by model size."));

// 8 Conclusion
add(H1("8. Conclusion"));
add(P("We built a federated-learning system whose coordinator handles the failure modes listed in the brief: late " +
  "updates are rejected by round id and deadline, rounds proceed with a stated minimum participation, crashed and " +
  "hung workers are detected, and the coordinator itself recovers from a checkpoint without losing or repeating " +
  "work. On IID data FL matches centralized accuracy to within 0.05 points at about 1.9 MB per round, and finishes " +
  "faster in wall-clock time. Data heterogeneity is the main threat to accuracy: moderate skew only slows " +
  "convergence, but workers that each see only a few classes give a much worse model, and a split that leaves " +
  "some classes uncovered caps accuracy no matter how long training runs. Heterogeneity also changes what a " +
  "failure costs: the protocol survives any single crash, but if the crashed worker held data nobody else has, " +
  "the model loses those classes. The minimum-participation threshold trades time and aborted rounds against " +
  "how many workers each update reflects, and more local epochs cut communication by up to three times on IID data."));

// References
add(H1("References"));
REFS.forEach(([, text], i) => add(new Paragraph({ spacing: { after: 80 }, indent: { left: 500, hanging: 500 },
  children: [new TextRun({ text: `[${i + 1}]`, size: 20 }), new TextRun({ text: "\t" + text, size: 20 })],
  tabStops: [{ type: "left", position: 500 }] })));

// ---------------------------------------------------------------- document
const doc = new Document({
  creator: "Team 16",
  title: "Distributed Federated Learning with Fault-Tolerant Round Coordination",
  styles: {
    default: { document: { run: { font: FONT, size: 22 } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: FONT, size: 30, bold: true, color: "1F3864" },
        paragraph: { spacing: { before: 360, after: 140 }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: FONT, size: 25, bold: true, color: "2E5395" },
        paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 1 } },
    ],
  },
  numbering: { config: [
    { reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 540, hanging: 270 } } } }] },
    { reference: "steps", levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 540, hanging: 300 } } } }] },
  ] },
  features: { updateFields: true },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER,
      children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: "666666" })] })] }) },
    children: body,
  }],
});

Packer.toBuffer(doc).then((buf) => { fs.writeFileSync(OUT, buf); console.log("wrote", OUT); });
