/* Turns one run's rounds.csv rows + event stream into a per-attempt, per-worker story.
   Pure function (no DOM) so it can be tested in Node.  Exposed as window.FLDerive.derive(run). */
(function (root) {
  "use strict";

  // Rejections that mean "the content was bad". round_closed / stale_round / duplicate only mean "too late" or "already counted".
  const INVALID = ["non_finite", "bad_sample_count", "bad_shape"];

  // Worker states for one round attempt:
  //   ok        update accepted
  //   late      invited but no valid update by the time the round closed
  //   rejected  the worker sent an invalid update (NaN weights, wrong size, bad sample count)
  //             (late arrivals rejected as round_closed / stale_round, and duplicates, are listed in `rejects`
  //              but do not change the worker's own state: it stays late / ok)
  //   died      the coordinator learned during this attempt that the worker is gone
  //   dead      already gone before this attempt, not invited
  function derive(run) {
    const ev = run.events || [];
    const regs = ev.filter((e) => e.event === "register" && !e.reconnect);
    const workers = [...new Set(regs.map((e) => e.worker))].sort((a, b) => a - b);
    const samples = {};
    regs.forEach((e) => { if (!(e.worker in samples)) samples[e.worker] = e.num_samples; });

    const ends = ev.filter((e) => e.event === "round_end").map((e) => ({ id: e.round_id, t: e.t })).sort((a, b) => a.t - b.t);
    // an event at time t belongs to the first attempt that ended at or after t
    const attemptAt = (t) => { for (const e of ends) if (e.t >= t) return e.id; return ends.length ? ends[ends.length - 1].id : null; };

    const deaths = ev.filter((e) => e.event === "worker_dead").map((e) => ({ w: e.worker, id: attemptAt(e.t), reason: e.reason, t: e.t }));
    const backs = ev.filter((e) => e.event === "register" && e.reconnect).map((e) => ({ w: e.worker, id: attemptAt(e.t), t: e.t }));
    const rejects = ev.filter((e) => e.event === "reject").map((e) => ({ w: e.worker, id: e.current_round, msg_round: e.msg_round, reason: e.reason, t: e.t }));
    const crash = ev.find((e) => e.event === "simulated_crash");
    const resumed = ev.find((e) => e.event === "start" && e.resumed);
    const stop = ev.find((e) => e.event === "stop");

    const dead = new Set();
    const attempts = [];
    let version = 0;
    const rows = run.rows.filter((r) => r.status !== "init");
    for (const r of rows) {
      const id = r.round_id;
      const acc = String(r.accepted_workers || "").split(/\s+/).filter(Boolean).map(Number);
      const died = deaths.filter((d) => d.id === id).map((d) => d.w);
      const back = backs.filter((x) => x.id === id).map((x) => x.w);
      const rej = rejects.filter((x) => x.id === id);
      const states = {};
      for (const w of workers) {
        let st;
        if (dead.has(w)) st = "dead";
        else if (died.includes(w) && !back.includes(w)) st = "died";
        else if (acc.includes(w)) st = "ok";
        else if (rej.some((x) => x.w === w && INVALID.includes(x.reason))) st = "rejected";   // the update itself was invalid (e.g. NaN weights)
        else st = "late";
        states[w] = st;
      }
      died.forEach((w) => { if (!back.includes(w)) dead.add(w); });
      back.forEach((w) => dead.delete(w));

      const n = acc.reduce((a, w) => a + (samples[w] || 0), 0);
      const shares = {};
      acc.forEach((w) => { shares[w] = n ? (samples[w] || 0) / n : 0; });
      const committed = r.status === "committed";
      if (committed) version = r.version;
      attempts.push({
        id, version: r.version, committed, status: r.status, closeReason: r.close_reason,
        invited: r.invited, acceptedN: r.accepted, accepted: acc, states, shares, rejects: rej, died, back,
        acc: r.test_acc, loss: r.test_loss, trainLoss: r.train_loss, roundTime: r.round_time_s, elapsed: r.elapsed_s,
        bytesDown: r.bytes_model_down, bytesUp: r.bytes_model_up, bytesTotal: (r.bytes_sent || 0) + (r.bytes_recv || 0),
        samplesUsed: r.samples,
        crashAfter: !!(crash && committed && r.version === crash.version),
        resumedBefore: !!(resumed && id === resumed.round_id + 1),
      });
    }
    const init = run.rows.find((r) => r.status === "init") || {};
    return { workers, samples, attempts, initAcc: init.test_acc, initLoss: init.test_loss, stop: stop || null, crash: crash || null, resumed: resumed || null };
  }

  const api = { derive };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FLDerive = api;
})(typeof window !== "undefined" ? window : globalThis);
