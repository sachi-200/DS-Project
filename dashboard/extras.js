/* Extra sheets: Round replay, Compare runs, and the workers-by-rounds heatmap. Loaded after app.js and derive.js. */
(function () {
  "use strict";
  const FL = window.FL, D = FL.D, { h, s, css, slot, esc, fmtPct, fmtMB, fmtS, RUN, STATE, card, lineChart, nm, seg, showTip, hideTip, go } = FL;
  const { derive } = window.FLDerive;
  const cache = new Map();
  const story = (name) => { if (!cache.has(name)) cache.set(name, derive(RUN(name))); return cache.get(name); };
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
  const STATE_TEXT = { ok: "answered", late: "late: missed the deadline", rejected: "update rejected", died: "died this round", dead: "dead, not invited" };
  let uid = 0;

  // ===========================================================================================
  // Heatmap: which worker answered which attempt
  // ===========================================================================================
  function gridCard(runName, title, sub) {
    return card(title, sub, (b) => {
      const st = story(runName), A = st.attempts, Wk = st.workers;
      const Wd = 760, cellH = 26, m = { l: 40, r: 10, t: 24, b: 34 }, H = m.t + Wk.length * cellH + m.b, pw = Wd - m.l - m.r, cw = pw / A.length, id = ++uid;
      b.append(FL.legend([{ name: "answered", color: slot(0), box: 1 }, { name: "late (hatched)", color: slot(4), box: 1 }, { name: "invalid update rejected !", color: slot(1), box: 1 }, { name: "died ×", color: css("--ink-2"), box: 1 }, { name: "dead, not invited", color: css("--rule"), box: 1 }]));
      const svg = s("svg", { class: "chart", viewBox: `0 0 ${Wd} ${H}`, role: "img", "aria-label": "Which worker answered each attempt" }, b);
      const defs = s("defs", {}, svg), pat = s("pattern", { id: "hl" + id, width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
      s("rect", { width: 6, height: 6, fill: slot(4) }, pat); s("line", { x1: 0, y1: 0, x2: 0, y2: 6, stroke: css("--card"), "stroke-width": 2.5 }, pat);
      Wk.forEach((w, j) => s("text", { x: m.l - 8, y: m.t + j * cellH + cellH / 2 + 4, "text-anchor": "end" }, svg).textContent = "W" + w);
      A.forEach((a, i) => {
        const x = m.l + i * cw;
        if (!a.committed) s("text", { x: x + cw / 2, y: m.t - 8, "text-anchor": "middle", style: `fill:${slot(1)};font-weight:700` }, svg).textContent = "A";
        Wk.forEach((w, j) => {
          const stt = a.states[w], y = m.t + j * cellH;
          const fill = stt === "ok" ? slot(0) : stt === "late" ? `url(#hl${id})` : stt === "rejected" ? slot(1) : stt === "died" ? css("--ink-2") : css("--paper-2");
          s("rect", { x: x + 1, y: y + 1, width: Math.max(1, cw - 2), height: cellH - 2, rx: 2, fill, stroke: stt === "late" ? slot(4) : stt === "dead" ? css("--rule") : "none", "stroke-width": 1 }, svg);
          if (cw >= 9 && (stt === "died" || stt === "rejected")) s("text", { x: x + cw / 2, y: y + cellH / 2 + 4, "text-anchor": "middle", style: `fill:#fff;font-weight:700` }, svg).textContent = stt === "died" ? "×" : "!";
        });
        const hit = s("rect", { x, y: m.t, width: cw, height: Wk.length * cellH, fill: "transparent", style: "cursor:pointer" }, svg);
        hit.addEventListener("mousemove", (ev) => showTip(ev, `<div class="hd">attempt ${a.id} · ${esc(a.status)}</div>${Wk.map((w) => `W${w}: ${STATE_TEXT[a.states[w]]}`).join("<br>")}${a.rejects.map((r) => `<br>W${r.w}'s update rejected: ${esc(r.reason)}${r.msg_round !== a.id ? ` (from round ${r.msg_round})` : ""}`).join("")}<br>closed by ${esc(a.closeReason || "n/a")}<div class="hint">click to replay this attempt</div>`));
        hit.addEventListener("mouseleave", hideTip);
        hit.addEventListener("click", () => go("replay", { rpRun: runName, rpAtt: a.id }));
        if (A.length <= 40 || i % 2 === 0) s("text", { x: x + cw / 2, y: H - m.b + 16, "text-anchor": "middle" }, svg).textContent = a.id;
      });
      s("text", { class: "axis-title", x: m.l + pw / 2, y: H - 4, "text-anchor": "middle" }, svg).textContent = "round attempt (A = aborted)";
      return { headers: ["attempt", "status", ...Wk.map((w) => "W" + w)], rows: A.map((a) => [a.id, a.status, ...Wk.map((w) => a.states[w])]) };
    });
  }

  // ===========================================================================================
  // Round replay
  // ===========================================================================================
  const NN_COLS = [5, 6, 6, 5, 10];
  function nnLayout(x, y, w, hgt) {
    const nodes = NN_COLS.map((n, c) => Array.from({ length: n }, (_, j) => ({ x: x + (c / (NN_COLS.length - 1)) * w, y: y + (n === 1 ? hgt / 2 : (j / (n - 1)) * hgt) })));
    const edges = [];
    for (let c = 0; c < NN_COLS.length - 1; c++) for (const a of nodes[c]) for (const b of nodes[c + 1]) edges.push([a, b]);
    return { nodes, edges };
  }
  const NN_E = nnLayout(0, 0, 1, 1).edges.length;
  const delta = (w, id, e) => Math.sin(e * 7.13 + w * 3.77 + id * 1.91 + 0.5);
  const init0 = (e) => 0.6 * Math.sin(e * 12.9898 + 1.3);

  // Illustrative global-model trajectory: each committed attempt moves the model by the FedAvg-weighted
  // mean of the accepted workers' updates (real shares n_i/N, real set of accepted workers).
  function trajectory(st) {
    const A = st.attempts, G = [Float64Array.from({ length: NN_E }, (_, e) => init0(e))], prevAcc = [], scale = [];
    let acc = st.initAcc == null ? 0.1 : st.initAcc;
    A.forEach((a, i) => {
      prevAcc.push(acc);
      const sc = 0.9 * (1 - acc) + 0.1; scale.push(sc);
      const g = Float64Array.from(G[i]);
      if (a.committed) {
        for (let e = 0; e < NN_E; e++) { let d = 0; for (const w of a.accepted) d += a.shares[w] * delta(w, a.id, e); g[e] += sc * d; }
        acc = a.acc != null ? a.acc : acc;
      }
      G.push(g);
    });
    return { G, prevAcc, scale };
  }

  function buildScene(host, name, st, run) {
    const A = st.attempts, Wk = st.workers, n = Wk.length, W = 900, H = 570, tr = trajectory(st);
    const col = { c0: slot(0), c1: slot(1), c4: slot(4), ink: css("--ink"), ink2: css("--ink-2"), ink3: css("--ink-3"), card: css("--card"), rule: css("--rule"), p2: css("--paper-2"), good: css("--good"), bad: css("--bad") };
    const svg = s("svg", { class: "scene", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Coordinator and workers exchanging model updates" }, host);
    const part = D.partitions[run.partition] || null, hmax = part ? Math.max(...part.class_counts.flat()) : 1;
    const cfg = run.config || {}, minp = cfg.min_participation;

    // ---- coordinator ----
    const CX = 450, cy0 = 34;
    s("rect", { x: 150, y: cy0, width: 600, height: 236, rx: 8, fill: col.card, stroke: col.ink3, "stroke-width": 1.4 }, svg);
    s("text", { class: "cap", x: 166, y: cy0 + 20 }, svg).textContent = "COORDINATOR · global model (schematic)";
    const cnn = nnLayout(176, cy0 + 50, 250, 140);
    const cLines = cnn.edges.map(([a, b]) => s("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: col.ink3, "stroke-opacity": 0.2 }, svg));
    cnn.nodes.forEach((layer, c) => layer.forEach((p, j) => {
      s("circle", { cx: p.x, cy: p.y, r: c === 4 ? 4.2 : 4.8, fill: col.card, stroke: col.ink2, "stroke-width": 1 }, svg);
      if (c === 4) s("text", { class: "tiny", x: p.x + 9, y: p.y + 3 }, svg).textContent = j;
    }));
    ["pixels", "conv 1", "conv 2", "dense", "digit"].forEach((t, c) => s("text", { class: "tiny", x: 176 + (c / 4) * 250, y: cy0 + 212, "text-anchor": "middle" }, svg).textContent = t);
    const pulse = s("rect", { x: 150, y: cy0, width: 600, height: 236, rx: 8, fill: "none", stroke: col.c0, "stroke-width": 3, opacity: 0 }, svg);
    const tRound = s("text", { class: "cap", x: 480, y: cy0 + 46 }, svg), tVer = s("text", { class: "tiny", x: 480, y: cy0 + 60 }, svg);
    const tAcc = s("text", { class: "big", x: 480, y: cy0 + 106 }, svg); s("text", { class: "tiny", x: 480, y: cy0 + 120 }, svg).textContent = "test accuracy";
    const tNeed = s("text", { class: "tiny", x: 480, y: cy0 + 142 }, svg), tShare1 = s("text", { class: "tiny", x: 480, y: cy0 + 168 }, svg), tShare2 = s("text", { class: "tiny", x: 480, y: cy0 + 181 }, svg);
    s("text", { class: "tiny", x: 480, y: cy0 + 156 }, svg).textContent = "w = Σ (nᵢ / N) · wᵢ   over accepted";
    const chip = s("rect", { x: 480, y: cy0 + 192, width: 160, height: 24, rx: 4, fill: col.ink3 }, svg), tChip = s("text", { x: 560, y: cy0 + 209, "text-anchor": "middle", style: "fill:#fff;font-weight:700;font-size:11px" }, svg);
    const banner = s("g", { opacity: 0 }, svg);
    s("rect", { x: 200, y: 4, width: 500, height: 24, rx: 4, fill: col.bad }, banner);
    const tBanner = s("text", { x: 450, y: 20, "text-anchor": "middle", style: "fill:#fff;font-weight:700;font-size:11px" }, banner);

    // ---- workers ----
    const cw = Math.min(160, Math.floor((W - 40) / n) - 12), gap = 12, left = (W - (n * cw + (n - 1) * gap)) / 2, WY = 372, WH = 186;
    const workers = Wk.map((w, i) => {
      const x = left + i * (cw + gap), cx = x + cw / 2, g = s("g", {}, svg);
      const link = s("line", { x1: CX, y1: cy0 + 236, x2: cx, y2: WY, stroke: col.rule, "stroke-width": 1.5, "stroke-dasharray": "3 4" }, g);
      const frame = s("rect", { x, y: WY, width: cw, height: WH, rx: 6, fill: col.card, stroke: col.ink3, "stroke-width": 1.3 }, g);
      s("text", { class: "cap", x: x + 10, y: WY + 18 }, g).textContent = `W${w} · ${(st.samples[w] || 0).toLocaleString()}`;
      const sc = s("rect", { x: x + 8, y: WY + 24, width: cw - 16, height: 18, rx: 3, fill: col.ink3 }, g), sct = s("text", { x: cx, y: WY + 37, "text-anchor": "middle", style: "fill:#fff;font-weight:700;font-size:10px" }, g);
      const nn = nnLayout(x + 12, WY + 52, cw - 24, 44), lines = nn.edges.map(([a, b]) => s("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: col.ink3, "stroke-opacity": 0.2 }, g));
      nn.nodes.forEach((layer, c) => layer.forEach((p) => s("circle", { cx: p.x, cy: p.y, r: 1.6, fill: col.card, stroke: col.ink2, "stroke-width": 0.6 }, g)));
      s("rect", { x: x + 12, y: WY + 102, width: cw - 24, height: 4, rx: 2, fill: col.p2 }, g);
      const prog = s("rect", { x: x + 12, y: WY + 102, width: 0, height: 4, rx: 2, fill: col.c0 }, g);
      if (part) { const bw = (cw - 24) / 10; part.class_counts[i].forEach((c, d) => { const bh = (c / hmax) * 40; s("rect", { x: x + 12 + d * bw + 1, y: WY + 152 - bh, width: bw - 2, height: Math.max(0.5, bh), fill: col.ink3, opacity: 0.8 }, g); s("text", { class: "tiny", x: x + 12 + d * bw + bw / 2, y: WY + 164, "text-anchor": "middle", style: "font-size:8px" }, g).textContent = d; });
        s("text", { class: "tiny", x: cx, y: WY + 180, "text-anchor": "middle", style: "font-size:9px" }, g).textContent = "digits this worker holds"; }
      const cross = s("text", { x: cx, y: WY + 92, "text-anchor": "middle", style: `fill:${col.bad};font:700 34px var(--serif)`, opacity: 0 }, g); cross.textContent = "×";
      const down = s("rect", { width: 12, height: 8, rx: 2, fill: col.ink, opacity: 0 }, svg), up = s("rect", { width: 12, height: 8, rx: 2, fill: slot(i), opacity: 0, stroke: col.card, "stroke-width": 1 }, svg);
      const ghost = s("rect", { width: 12, height: 8, rx: 2, fill: "none", stroke: col.c4, "stroke-dasharray": "2 2", opacity: 0 }, svg);
      const rejTxt = s("text", { class: "tiny", "text-anchor": "middle", style: `fill:${col.bad};font-weight:700`, opacity: 0 }, svg);
      const hit = s("rect", { x, y: WY, width: cw, height: WH, fill: "transparent" }, g);
      return { w, i, x, cx, g, link, frame, sc, sct, lines, prog, cross, down, up, ghost, rejTxt, hit, last: new Float64Array(NN_E).fill(NaN) };
    });
    const lastC = new Float64Array(NN_E).fill(NaN);

    function paint(lines, vals, last, dim) {
      for (let e = 0; e < NN_E; e++) {
        const v = vals[e], key = dim ? -999 : Math.round(v * 200);
        if (last[e] === key) continue; last[e] = key;
        const t = Math.tanh(v), a = Math.abs(t), l = lines[e];
        l.setAttribute("stroke", dim ? col.ink3 : t >= 0 ? col.c0 : col.c1);
        l.setAttribute("stroke-width", dim ? 0.4 : (0.4 + 1.6 * a).toFixed(2));
        l.setAttribute("stroke-opacity", dim ? 0.1 : (0.18 + 0.7 * a).toFixed(2));
      }
    }
    const put = (el, p, opacity) => { el.setAttribute("x", p.x - 6); el.setAttribute("y", p.y - 4); el.setAttribute("opacity", opacity); };
    const along = (wk, u) => ({ x: CX + (wk.cx - CX) * u, y: cy0 + 236 + (WY - cy0 - 236) * u });
    const tmpV = new Float64Array(NN_E);

    function update(idx, tt) {
      const a = A[idx], t = clamp(tt, 0, 1), eAgg = ease(clamp((t - 0.82) / 0.18)), Gi = tr.G[idx], Gn = tr.G[idx + 1];
      // coordinator
      for (let e = 0; e < NN_E; e++) tmpV[e] = Gi[e] + (Gn[e] - Gi[e]) * eAgg;
      paint(cLines, tmpV, lastC, false);
      pulse.setAttribute("opacity", t > 0.82 && t < 1 ? 0.6 * Math.sin(Math.PI * clamp((t - 0.82) / 0.18)) : 0);
      pulse.setAttribute("stroke", a.committed ? col.c0 : col.bad);
      tRound.textContent = `ROUND ${a.id}`; tVer.textContent = `version ${t >= 0.82 && a.committed ? a.version : tr.G.length ? (a.committed ? a.version - 1 : a.version) : 0} · ${a.committed ? "model updates" : "model unchanged"}`;
      const pa = tr.prevAcc[idx], target = a.committed && a.acc != null ? a.acc : pa;
      tAcc.textContent = fmtPct(pa + (target - pa) * eAgg);
      const need = minp != null ? ` · need ${minp}` : "";
      tNeed.textContent = `valid updates: ${t >= 0.58 ? a.acceptedN : "…"} of ${a.invited} invited${need}`;
      const sh = a.accepted.map((w) => `W${w} ${(a.shares[w] * 100).toFixed(0)}%`), half = Math.ceil(sh.length / 2);
      tShare1.textContent = t >= 0.58 ? sh.slice(0, half).join("  ") : ""; tShare2.textContent = t >= 0.58 ? sh.slice(half).join("  ") : "";
      const done = t >= 0.9;
      chip.setAttribute("fill", !done ? col.ink3 : a.committed ? col.good : col.bad);
      tChip.textContent = !done ? "collecting…" : a.committed ? "COMMITTED" : `ABORTED · ${a.acceptedN} < ${minp != null ? minp : "min"}`;
      // banners for the coordinator-crash story
      let msg = "";
      if (a.resumedBefore && t < 0.35) msg = `coordinator restarted: resumed from checkpoint at round ${a.id - 1}`;
      else if (a.crashAfter && t >= 0.9) msg = "coordinator crashes after this commit; it will restart from checkpoint.pt";
      else if (!a.committed && t >= 0.9 && idx > 0 && !A[idx - 1].committed && A[idx - 1].acceptedN === a.acceptedN) msg = "retrying with the same model (no progress without a quorum)";
      tBanner.textContent = msg; banner.setAttribute("opacity", msg ? 1 : 0);
      banner.firstChild.setAttribute("fill", a.resumedBefore && t < 0.35 ? col.c0 : col.bad);
      // workers
      for (const wk of workers) {
        const stt = a.states[wk.w], dead = stt === "dead", invited = !dead;
        wk.g.setAttribute("opacity", dead ? 0.5 : 1);
        wk.link.setAttribute("stroke", dead ? col.rule : col.ink3); wk.link.setAttribute("stroke-opacity", dead ? 0.4 : 0.8);
        // download packet
        if (invited && t < 0.22) put(wk.down, along(wk, ease(clamp(t / 0.2))), 1); else wk.down.setAttribute("opacity", 0);
        // local training progress
        let p = 0;
        if (invited && t >= 0.2) p = stt === "ok" || stt === "rejected" ? clamp((t - 0.2) / 0.38) : stt === "late" ? Math.min(0.55, 0.55 * clamp((t - 0.2) / 0.38)) : 0.25 * clamp((t - 0.2) / 0.1);
        wk.prog.setAttribute("width", Math.max(0, (cw - 24) * p));
        wk.prog.setAttribute("fill", stt === "late" ? col.c4 : stt === "died" ? col.bad : col.c0);
        // worker's local model
        const sc = tr.scale[idx], blend = stt === "ok" || stt === "rejected" ? eAgg : 0;
        for (let e = 0; e < NN_E; e++) { const loc = Gi[e] + sc * delta(wk.w, a.id, e) * (invited ? p : 0); tmpV[e] = loc + (Gn[e] - loc) * blend; }
        paint(wk.lines, tmpV, wk.last, dead);
        // upload packet / rejection / ghost
        wk.up.setAttribute("opacity", 0); wk.ghost.setAttribute("opacity", 0); wk.rejTxt.setAttribute("opacity", 0);
        if (stt === "ok" && t >= 0.58 && t < 0.82) put(wk.up, along(wk, 1 - ease(clamp((t - 0.58) / 0.24))), 1);
        const r = a.rejects.find((q) => q.w === wk.w);
        if (r) {
          if (t >= 0.58 && t < 0.86) { const u = t < 0.72 ? ease((t - 0.58) / 0.14) * 0.88 : 0.88 * (1 - ease(clamp((t - 0.72) / 0.14))); put(wk.up, along(wk, 1 - u), 1); wk.up.setAttribute("fill", col.bad); } else wk.up.setAttribute("fill", slot(wk.i));
          if (t >= 0.7) { const mid = along(wk, 0.5); wk.rejTxt.setAttribute("x", mid.x); wk.rejTxt.setAttribute("y", mid.y); wk.rejTxt.textContent = r ? r.reason + (r.msg_round !== a.id ? ` (from round ${r.msg_round})` : "") : "rejected"; wk.rejTxt.setAttribute("opacity", 1); }
        }
        if (stt === "late" && t >= 0.58) put(wk.ghost, along(wk, 0.15), 1);
        wk.cross.setAttribute("opacity", stt === "died" && t >= 0.28 || dead ? 0.9 : 0);
        // state chip
        let label, fill = col.ink3;
        if (dead) label = "dead · not invited";
        else if (t < 0.2) label = "waiting";
        else if (stt === "died") { label = t >= 0.28 ? "died" : "training…"; if (t >= 0.28) fill = col.bad; }
        else if (stt === "ok") { label = t >= 0.82 ? (a.back.includes(wk.w) ? "answered · reconnected" : "answered") : "training…"; fill = t >= 0.82 ? col.good : col.ink3; }
        else if (stt === "rejected") { label = t >= 0.7 ? "update rejected" : "training…"; fill = t >= 0.7 ? col.bad : col.ink3; }
        else if (stt === "late") { label = t >= 0.58 ? (a.closeReason === "deadline" ? "late: deadline" : "late") : "training…"; fill = t >= 0.58 ? col.c4 : col.ink3; }
        wk.sc.setAttribute("fill", fill); wk.sct.textContent = label;
      }
    }
    // tooltips on worker cards
    workers.forEach((wk) => {
      wk.hit.addEventListener("mousemove", (ev) => {
        const counts = {}; A.forEach((a) => { counts[a.states[wk.w]] = (counts[a.states[wk.w]] || 0) + 1; });
        showTip(ev, `<div class="hd">worker ${wk.w}</div>${(st.samples[wk.w] || 0).toLocaleString()} samples<br>${Object.entries(counts).map(([k, v]) => `${v} × ${STATE_TEXT[k]}`).join("<br>")}`);
      });
      wk.hit.addEventListener("mouseleave", hideTip);
    });
    return { update };
  }

  // ----- the player -----
  let player = null;
  FL.hooks.keys.push((e) => (player && player.key ? player.key(e) : false));
  function stopPlayer() { if (player) { player.playing = false; cancelAnimationFrame(player.raf); player = null; } }

  function runOptions() {
    const groups = [["Single-node suite", FL.RUNS_NAMES.filter((n) => !n.startsWith("mn_"))], ["Multi-node (RCE)", FL.RUNS_NAMES.filter((n) => n.startsWith("mn_"))]];
    return groups.map(([g, names]) => h("optgroup", { label: g }, names.map((n) => h("option", { value: n, selected: n === STATE.rpRun }, nm(n)))));
  }
  function configChips(name, run) {
    const c = run.config || {}, L = run.launcher || {}, chips = [];
    const add = (k, v) => v != null && v !== "" && chips.push(h("span", { class: "chip" }, h("b", {}, k), " " + v));
    add("partition", run.partition); add("workers", L.workers || (story(name).workers.length));
    add("rounds", c.rounds); add("min participation", c.min_participation); add("deadline", c.round_timeout != null ? c.round_timeout + " s" : null);
    add("heartbeat timeout", c.heartbeat_timeout != null ? (c.heartbeat_timeout ? c.heartbeat_timeout + " s" : "off") : null); add("max attempts", c.max_attempts);
    add("local epochs", c.local_epochs); add("batch", c.batch_size); add("lr", c.lr); add("seed", c.seed);
    for (const [w, flags] of Object.entries(L.faults || {})) chips.push(h("span", { class: "chip warn" }, h("b", {}, "fault W" + w), " " + flags.join(" ").replace(/--/g, "")));
    if (L.restart_coordinator) chips.push(h("span", { class: "chip warn" }, h("b", {}, "fault"), " coordinator crash + restart"));
    if (/crash_4w/.test(name)) chips.push(h("span", { class: "chip warn" }, h("b", {}, "fault W2"), " crash-at-round=8"));
    return h("div", { class: "chips" }, chips);
  }

  function replayView() {
    stopPlayer();
    if (!RUN(STATE.rpRun)) STATE.rpRun = FL.DEFAULTS.rpRun;
    const name = STATE.rpRun, run = RUN(name), st = story(name), A = st.attempts;
    let idx = A.findIndex((a) => a.id === STATE.rpAtt); if (idx < 0) idx = 0;
    const v = h("div", {}, FL.sec("replay", "Round replay", "Watch one run round by round. The coordinator sends the global model to every live worker, each trains on its own shard, and the updates come back and are averaged. Workers light up when they answer, turn red when an update is rejected, and are crossed out when they die. The network drawings are schematic; the workers, timing, shares, rejections and accuracy are from the real run."));
    const P = { playing: false, speed: 1, idx, t: 1, last: 0, raf: 0 }; player = P;

    const sel = h("select", { onchange(e) { STATE.rpRun = e.target.value; STATE.rpAtt = 1; FL.render(); } }, runOptions());
    const slider = h("input", { type: "range", min: 0, max: A.length - 1, value: idx, "aria-label": "round attempt", style: "flex:1;min-width:160px" });
    const lab = h("span", { class: "rp-lab" });
    const playBtn = h("button", { class: "mini big", title: "play / pause (space)" }, "▶ play");
    const mk = (t, title, fn) => h("button", { class: "mini big", title, onclick: fn }, t);
    const speedSeg = h("div", { class: "seg" }, [0.5, 1, 2, 4].map((sp) => h("button", { "aria-pressed": String(sp === 1), onclick(e) { P.speed = sp; speedSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget))); } }, sp + "×")));
    v.append(h("div", { class: "controls" }, h("label", {}, "run ", sel), nm(name)));
    v.append(h("p", { class: "lede" }, FL.FAIL_NOTE[name] || (FL.MN.find((x) => x.id === name) || {}).note || ""));
    v.append(configChips(name, run));
    v.append(h("div", { style: "height:10px" }));
    const stats = h("div", { class: "rp-stats" });
    v.append(stats);
    const sceneWrap = h("div", { class: "card scene-card" }); v.append(sceneWrap);
    const scene = buildScene(sceneWrap, name, st, run);
    const bar = h("div", { class: "rp-bar" }, mk("⏮", "first attempt (Home)", () => seek(0)), mk("◀", "previous attempt (←)", () => seek(P.idx - 1)), playBtn, mk("▶|", "next attempt (→)", () => seek(P.idx + 1)), mk("⏭", "last attempt (End)", () => seek(A.length - 1)), slider, lab, speedSeg);
    v.append(h("div", { class: "card rp-controls" }, bar,
      h("p", { class: "note" }, "Keys: space play/pause · ← → step · Home/End jump. Packets: dark = global model going out, coloured = a worker's update coming back, dashed = update that never arrived in time, red = rejected.")));
    const spark = h("div", { class: "card" }, h("h3", {}, "Accuracy over the run"), h("p", { class: "sub" }, "click anywhere to jump to that attempt · × marks aborted attempts"));
    const sparkHost = h("div"); spark.append(sparkHost);
    const evCard = h("section", { class: "card" }, h("h3", {}, "This attempt"), h("p", { class: "sub" }, "events from events.jsonl and the coordinator's own log lines for this round"));
    const evBody = h("div"); evCard.append(evBody);
    v.append(h("div", { style: "height:16px" }), h("div", { class: "grid g2" }, spark, evCard));
    v.append(h("div", { style: "height:16px" }), gridCard(name, "Who answered each attempt", "the same story for the whole run; click a column to jump there"));

    // sparkline
    const SW = 560, SH = 150, sm = { l: 44, r: 10, t: 12, b: 26 };
    const accs = A.filter((a) => a.committed && a.acc != null).map((a) => a.acc), lo = Math.min(...(accs.slice(2).length ? accs.slice(2) : accs)), y0 = Math.max(0, Math.floor((lo - 0.01) * 50) / 50);
    const sv = s("svg", { class: "chart", viewBox: `0 0 ${SW} ${SH}` }, sparkHost);
    const SX = (i) => sm.l + (A.length <= 1 ? 0 : (i / (A.length - 1)) * (SW - sm.l - sm.r)), SY = (a) => sm.t + (1 - (a - y0) / (1 - y0)) * (SH - sm.t - sm.b);
    for (const tk of FL.niceTicks(y0, 1, 4)) { s("line", { x1: sm.l, x2: SW - sm.r, y1: SY(tk), y2: SY(tk), stroke: css("--grid"), "stroke-dasharray": "2 4" }, sv); s("text", { x: sm.l - 6, y: SY(tk) + 4, "text-anchor": "end" }, sv).textContent = (tk * 100).toFixed(0) + "%"; }
    let d = "", pen = false; A.forEach((a, i) => { if (a.committed && a.acc != null && a.acc >= y0) { d += (pen ? "L" : "M") + SX(i) + "," + SY(a.acc); pen = true; } });
    s("path", { d, fill: "none", stroke: slot(0), "stroke-width": 2 }, sv);
    A.forEach((a, i) => { if (!a.committed) s("text", { x: SX(i), y: SH - sm.b - 4, "text-anchor": "middle", style: `fill:${slot(1)};font-weight:700` }, sv).textContent = "×"; });
    const curs = s("line", { y1: sm.t, y2: SH - sm.b, stroke: slot(1), "stroke-width": 1.6 }, sv), dot = s("circle", { r: 4.5, fill: slot(1), stroke: css("--card"), "stroke-width": 2 }, sv);
    s("text", { class: "axis-title", x: sm.l + (SW - sm.l - sm.r) / 2, y: SH - 4, "text-anchor": "middle" }, sv).textContent = "round attempt";
    const hitS = s("rect", { x: sm.l, y: sm.t, width: SW - sm.l - sm.r, height: SH - sm.t - sm.b, fill: "transparent", style: "cursor:pointer" }, sv);
    hitS.addEventListener("click", (ev) => { const r = sv.getBoundingClientRect(), px = ((ev.clientX - r.left) / r.width) * SW; seek(Math.round(clamp((px - sm.l) / (SW - sm.l - sm.r)) * (A.length - 1))); });

    function panels() {
      const a = A[P.idx], tiles = [["attempt", `${a.id} of ${A[A.length - 1].id}`], ["version", a.version], ["status", a.status], ["closed by", a.closeReason || "n/a"],
        ["answered", `${a.acceptedN} / ${a.invited}`], ["test accuracy", a.acc != null ? fmtPct(a.acc) : "unchanged"], ["round time", fmtS(a.roundTime)], ["elapsed", fmtS(a.elapsed)], ["traffic", fmtMB(a.bytesTotal)]];
      stats.innerHTML = ""; tiles.forEach(([k, val]) => stats.append(h("div", { class: "rp-tile" }, h("div", { class: "k" }, k), h("div", { class: "v" }, String(val)))));
      lab.textContent = `attempt ${a.id} · ${P.idx + 1}/${A.length}`; slider.value = P.idx;
      curs.setAttribute("x1", SX(P.idx)); curs.setAttribute("x2", SX(P.idx));
      dot.setAttribute("cx", SX(P.idx)); dot.setAttribute("cy", a.committed && a.acc != null && a.acc >= y0 ? SY(a.acc) : SH - sm.b);
      evBody.innerHTML = "";
      const items = [];
      if (a.resumedBefore) items.push(["info", `coordinator resumed from checkpoint at round ${a.id - 1}`]);
      a.died.forEach((w) => items.push(["bad", `worker ${w} marked dead`])); a.back.forEach((w) => items.push(["info", `worker ${w} reconnected and re-registered`]));
      a.rejects.forEach((r) => items.push(["warn", `worker ${r.w}: update rejected (${r.reason}${r.msg_round !== a.id ? `, it was for round ${r.msg_round}` : ""})`]));
      if (a.crashAfter) items.push(["bad", "coordinator crash injected after this commit"]);
      items.push([a.committed ? "ok" : "bad", a.committed ? `committed: ${a.acceptedN} valid updates, closed by ${a.closeReason}` : `aborted: ${a.acceptedN} valid updates is below the minimum, closed by ${a.closeReason}`]);
      const box = h("div", { class: "evt" }); items.forEach(([c, t]) => box.append(h("div", {}, h("span", { class: "tag " + c }, c === "ok" ? "ok" : c), t))); evBody.append(box);
      const re = new RegExp("\\bround " + a.id + "\\b"), lines = ((run.logs || {})["coordinator.log"] || "").split("\n").filter((l) => re.test(l));
      evBody.append(h("pre", { class: "log", style: "max-height:150px" }, lines.length ? lines.join("\n") : "(no coordinator log lines kept for this attempt)"));
    }
    function draw() { scene.update(P.idx, P.t); }
    function seek(i) { P.idx = clamp(i, 0, A.length - 1); P.t = 1; STATE.rpAtt = A[P.idx].id; panels(); draw(); }
    function pause() { P.playing = false; cancelAnimationFrame(P.raf); playBtn.textContent = "▶ play"; }
    function tick(ts) {
      if (!P.playing) return;
      const dt = Math.min(0.05, (ts - P.last) / 1000); P.last = ts; P.t += (dt * P.speed) / 3.4;
      if (P.t >= 1.12) { if (P.idx < A.length - 1) { P.idx++; P.t = 0; STATE.rpAtt = A[P.idx].id; panels(); } else { P.t = 1; pause(); } }
      draw(); if (P.playing) P.raf = requestAnimationFrame(tick);
    }
    function play() {
      if (P.playing) return pause();
      if (P.t >= 1) { if (P.idx >= A.length - 1) P.idx = 0; else P.idx++; P.t = 0; STATE.rpAtt = A[P.idx].id; panels(); }
      P.playing = true; playBtn.textContent = "⏸ pause"; P.last = performance.now(); P.raf = requestAnimationFrame(tick);
    }
    playBtn.addEventListener("click", play);
    slider.addEventListener("input", (e) => { pause(); seek(+e.target.value); });
    P.key = (e) => {
      if (STATE.tab !== "replay" || player !== P) return false;
      if (e.key === " ") { play(); e.preventDefault(); return true; }
      if (e.key === "ArrowRight") { pause(); seek(P.idx + 1); e.preventDefault(); return true; }
      if (e.key === "ArrowLeft") { pause(); seek(P.idx - 1); e.preventDefault(); return true; }
      if (e.key === "Home") { pause(); seek(0); e.preventDefault(); return true; }
      if (e.key === "End") { pause(); seek(A.length - 1); e.preventDefault(); return true; }
      return false;
    };
    seek(idx);
    const tq = new URLSearchParams(location.hash.split("?")[1] || "").get("t");   // deep link to a moment inside the attempt
    if (tq != null) { P.t = clamp(+tq, 0, 1); draw(); }
    return v;
  }

  // ===========================================================================================
  // Compare runs
  // ===========================================================================================
  const GROUPS = [["Baselines", ["centralized", "fl_iid", "fl_dirichlet", "fl_mixed", "fl_classes2"]], ["Stragglers", ["fl_straggler_wait", "fl_straggler_timeout"]],
    ["Failures", ["fl_worker_crash", "fl_worker_hang", "fl_worker_hang_nohb", "fl_coord_restart", "fl_bad_messages", "fl_quorum_lost"]],
    ["Min participation", ["fl_minpart_2", "fl_minpart_4", "fl_minpart_5"]], ["Multi-node (RCE)", ["mn_iid_4w_118401", "mn_iid_4w_133035", "mn_classes2_4w", "mn_crash_4w", "mn_mixed_4w"]]];
  const PRESETS = [["Centralized vs FL", ["centralized", "fl_iid"]], ["IID vs non-IID", ["fl_iid", "fl_mixed", "fl_dirichlet", "fl_classes2"]], ["Stragglers", ["fl_iid", "fl_straggler_wait", "fl_straggler_timeout"]],
    ["Failures", ["fl_iid", "fl_worker_crash", "fl_worker_hang", "fl_worker_hang_nohb", "fl_coord_restart"]], ["Min participation", ["fl_minpart_2", "fl_minpart_4", "fl_minpart_5"]], ["Single vs multi-node", ["fl_iid", "mn_iid_4w_118401", "mn_iid_4w_133035", "mn_mixed_4w", "fl_mixed"]]];
  const METRICS = [["acc_round", "accuracy · by round"], ["acc_time", "accuracy · by time"], ["loss_round", "test loss · by round"], ["rt", "round time"], ["mb_acc", "accuracy · by MB sent"]];
  const colOf = {};   // run -> colour slot, stable while the selection changes

  function compareView() {
    const sel = STATE.cmp.filter((n) => n === "centralized" || RUN(n)).slice(0, 6); STATE.cmp = sel;
    for (const k of Object.keys(colOf)) if (!sel.includes(k)) delete colOf[k];
    for (const n of sel) if (n !== "centralized" && colOf[n] == null) { const used = new Set(Object.values(colOf)); let k = 0; while (used.has(k)) k++; colOf[n] = k; }
    const v = h("div", {}, FL.sec("compare", "Compare runs", "Tick up to five runs (plus the centralized baseline) and overlay them on one chart. Drag on a chart to zoom, click a legend entry to hide a line, click a point to replay that round."));
    const set = (list) => { STATE.cmp = list; Object.keys(colOf).forEach((k) => delete colOf[k]); FL.render(); };
    v.append(h("div", { class: "controls" }, "presets", h("div", { class: "seg" }, PRESETS.map(([lab, list]) => h("button", { "aria-pressed": String(list.join() === sel.join()), onclick() { set(list.slice()); } }, lab)))));
    const nonCen = sel.filter((n) => n !== "centralized").length;
    const picker = h("div", { class: "pick" });
    for (const [g, names] of GROUPS) picker.append(h("div", { class: "pick-g" }, h("div", { class: "pick-h" }, g), names.map((n) => {
      const on = sel.includes(n), disabled = !on && n !== "centralized" && nonCen >= 5, c = n === "centralized" ? css("--ink") : on ? slot(colOf[n]) : "transparent";
      return h("label", { class: "pick-i" + (disabled ? " dis" : "") }, h("input", { type: "checkbox", checked: on, disabled, onchange(e) { STATE.cmp = e.target.checked ? [...sel, n] : sel.filter((x) => x !== n); FL.render(); } }), h("i", { style: `background:${c}` }), nm(n));
    })));
    v.append(h("div", { class: "card" }, picker));
    v.append(h("div", { style: "height:12px" }));
    v.append(h("div", { class: "controls" }, "metric", seg(METRICS, STATE.cmpMetric, (k) => { STATE.cmpMetric = k; FL.render(); }),
      /acc/.test(STATE.cmpMetric) ? ["y-range", seg([["top", "zoom 94–100%"], ["full", "full 0–100%"]], STATE.cmpZoom, (k) => { STATE.cmpZoom = k; FL.render(); })] : null));
    if (!sel.length) { v.append(h("p", { class: "note" }, "Pick at least one run above.")); return v; }

    const m = STATE.cmpMetric, cen = FL.cenRows(), ink = css("--ink");
    const series = sel.map((n) => {
      if (n === "centralized") {
        if (m === "mb_acc") return null;
        const rows = cen.filter((r) => (m === "loss_round" ? r.test_loss : m === "rt" ? r.epoch_time_s : r.test_acc) != null);
        return { name: "centralized", color: ink, dash: true, pts: rows.map((r) => ({ x: m === "acc_time" ? r.elapsed_s : r.epoch, y: m === "loss_round" ? r.test_loss : m === "rt" ? r.epoch_time_s : r.test_acc, meta: "epoch " + r.epoch })) };
      }
      const run = RUN(n), color = slot(colOf[n]);
      if (m === "mb_acc") { let tot = 0; const pts = []; run.rows.forEach((r) => { tot += (r.bytes_sent || 0) + (r.bytes_recv || 0); if (r.test_acc != null) pts.push({ x: tot / 1e6, y: r.test_acc, att: r.status === "init" ? null : r.round_id }); }); return { name: nm(n), color, run: n, pts }; }
      if (m === "rt") return { name: nm(n), color, run: n, pts: run.rows.filter((r) => r.status !== "init").map((r) => ({ x: r.elapsed_s, y: r.round_time_s, att: r.round_id, meta: r.status })) };
      const pts = FL.curve(run).filter((r) => (m === "loss_round" ? r.test_loss : r.test_acc) != null).map((r) => ({ x: m === "acc_time" ? r.elapsed_s : r.version, y: m === "loss_round" ? r.test_loss : r.test_acc, att: r.status === "init" ? null : r.round_id, meta: `round time ${fmtS(r.round_time_s)}` }));
      return { name: nm(n), color, run: n, pts };
    }).filter(Boolean);
    const cfg = { acc_round: { xLabel: "round / epoch", yLabel: "test accuracy", ...FL.pctAxis }, acc_time: { xLabel: "elapsed (s)", yLabel: "test accuracy", xFmt: (x) => x.toFixed(0), ...FL.pctAxis },
      loss_round: { xLabel: "round / epoch", yLabel: "test loss", yDomain: [0, 0.4], yFmt: (x) => x.toFixed(2) }, rt: { xLabel: "elapsed (s)", yLabel: "seconds per round / epoch", zeroY: true, xFmt: (x) => x.toFixed(0), yFmt: (x) => x.toFixed(0), tipFmt: (x) => x.toFixed(1) + " s" },
      mb_acc: { xLabel: "cumulative MB through the coordinator", yLabel: "test accuracy", xFmt: (x) => x.toFixed(0), ...FL.pctAxis } }[m];
    if (/acc/.test(m)) cfg.yDomain = STATE.cmpZoom === "full" ? [0, 1] : [0.94, 1];
    const title = METRICS.find((x) => x[0] === m)[1];
    v.append(card(title, m === "mb_acc" ? "the centralized run sends no model updates, so it has no point here" : "", (b) => lineChart(b, { series, height: 340, ...cfg })));
    v.append(h("div", { style: "height:16px" }));
    v.append(card("Selected runs, side by side", "the target accuracy comes from the slider on the Overview sheet", (b) => {
      const rows = sel.map((n) => {
        if (n === "centralized") { const last = cen[cen.length - 1], hit = FL.timeTo(cen, STATE.target); return ["centralized", fmtPct(last.test_acc), hit ? fmtS(hit.elapsed_s) : "never", fmtS(last.elapsed_s), 0, "0", "0"]; }
        const r = RUN(n), c = FL.committed(r), hit = FL.timeTo(FL.curve(r), STATE.target);
        return [nm(n), fmtPct(c[c.length - 1].test_acc), hit ? fmtS(hit.elapsed_s) : "never", fmtS(r.rows[r.rows.length - 1].elapsed_s), FL.aborted(r), FL.rejectedN(r), (FL.totalBytes(r) / 1e6).toFixed(1)];
      });
      return { custom: FL.table(["run", "final acc", `time to ${(STATE.target * 100).toFixed(1)}%`, "total time", "aborts", "rejects", "MB"], rows, true) };
    }, { noTable: true }));
    return v;
  }

  FL.gridCard = gridCard;
  FL.registerTab("replay", "Round replay", replayView, "explore");
  FL.registerTab("compare", "Compare runs", compareView, "explore");
})();
