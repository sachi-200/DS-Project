// Run: node dashboard/tests/derive.test.js   (prints each failure story and a consistency check over every attempt of every run)
global.window = {}; const fs = require("fs");
eval(fs.readFileSync(__dirname + "/../data.js", "utf8")); const { derive } = require("../derive.js");
const D = window.FL_DATA;
const show = (run, ids) => { const d = derive(D.runs[run]); console.log("\n" + run, "workers", d.workers.join(","), "samples", JSON.stringify(d.samples));
  d.attempts.filter((a) => !ids || ids.includes(a.id)).forEach((a) => console.log(" att", a.id, a.status, "inv", a.invited, "acc", a.acceptedN, d.workers.map((w) => a.states[w][0]).join(""), a.rejects.map((r) => `${r.w}:${r.reason}`).join(","), a.crashAfter ? "CRASH-AFTER" : "", a.resumedBefore ? "RESUMED" : "", a.back.length ? "back" + a.back : "")); return d; };
show("fl_worker_crash", [7, 8, 9, 10]); show("fl_worker_hang", [7, 8, 9, 10]); show("fl_worker_hang_nohb", [7, 8, 9, 10]);
show("fl_coord_restart", [7, 8, 9, 10]); show("fl_bad_messages", [2, 3, 4, 5, 6, 7, 10, 11]); show("fl_quorum_lost", null);
show("fl_straggler_timeout", [1, 2, 3]); show("mn_crash_4w", [7, 8, 9]);
// consistency: shares sum to 1, samplesUsed == sum of registered samples of accepted workers, accepted count matches
let bad = 0, total = 0;
for (const [name, run] of Object.entries(D.runs)) { const d = derive(run); for (const a of d.attempts) { total++;
  const sum = Object.values(a.shares).reduce((x, y) => x + y, 0); const used = a.accepted.reduce((x, w) => x + d.samples[w], 0);
  if ((a.accepted.length && Math.abs(sum - 1) > 1e-9) || used !== a.samplesUsed || a.accepted.length !== a.acceptedN) { bad++; if (bad < 6) console.log("MISMATCH", name, a.id, sum, used, a.samplesUsed, a.accepted.length, a.acceptedN); } } }
console.log("\nconsistency:", total, "attempts checked,", bad, "mismatches");
process.exit(bad ? 1 : 0);
