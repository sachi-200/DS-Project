/* FL Survey Map: dependency-free dashboard. Data comes from data.js (build_dashboard.py). */
(function () {
  "use strict";
  const D = window.FL_DATA;
  const NS = "http://www.w3.org/2000/svg";
  const $ = (s, r = document) => r.querySelector(s);

  // ---------- small helpers ----------
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const slot = (i) => css("--c" + (i % 5));
  const fmtPct = (v) => (v == null ? "n/a" : (v * 100).toFixed(2) + "%");
  const fmtMB = (b) => (b / 1e6).toFixed(b < 1e7 ? 2 : 1) + " MB";
  const fmtS = (s) => (s == null ? "n/a" : s < 100 ? s.toFixed(1) + " s" : Math.round(s) + " s");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function h(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") e.className = v;
      else if (k === "html") e.innerHTML = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
    return e;
  }
  function s(tag, attrs = {}, parent) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.append(e);
    return e;
  }
  const tip = $("#tip");
  function showTip(ev, html) {
    tip.innerHTML = html; tip.classList.add("on");
    const pad = 14, w = tip.offsetWidth, hh = tip.offsetHeight;
    let x = ev.clientX + pad, y = ev.clientY + pad;
    if (x + w > innerWidth - 8) x = ev.clientX - w - pad;
    if (y + hh > innerHeight - 8) y = ev.clientY - hh - pad;
    tip.style.left = x + "px"; tip.style.top = Math.max(4, y) + "px";
  }
  const hideTip = () => tip.classList.remove("on");

  function niceTicks(lo, hi, n = 5) {
    if (lo === hi) { hi = lo + 1; }
    const raw = (hi - lo) / n, p = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / p, step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
    const out = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }

  // ---------- run data accessors ----------
  const RUN = (n) => D.runs[n];
  const curve = (run) => run.rows.filter((r) => r.status === "init" || r.status === "committed");
  const committed = (run) => run.rows.filter((r) => r.status === "committed");
  const totalBytes = (run) => run.rows.reduce((a, r) => a + (r.bytes_sent || 0) + (r.bytes_recv || 0), 0);
  const aborted = (run) => run.rows.filter((r) => r.status === "aborted").length;
  const rejectedN = (run) => run.rows.reduce((a, r) => a + (r.rejected || 0), 0);
  function timeTo(rows, target, xKey = "elapsed_s") {
    const r = rows.find((q) => q.test_acc != null && q.test_acc >= target);
    return r ? r : null;
  }
  const cenRows = () => D.centralized.rows.map((r) => ({ ...r, version: r.epoch }));
  const worldFaults = (run) => {
    const marks = [];
    const f = (run.launcher && run.launcher.faults) || {};
    for (const [w, flags] of Object.entries(f)) for (const fl of flags) {
      const m = /--(crash|hang|disconnect|duplicate|stale|corrupt)-at-round=(\d+)/.exec(fl);
      if (m) marks.push({ x: +m[2], label: `W${w} ${m[1]}` });
    }
    const a = (run.launcher && run.launcher.coordinator_args) || [];
    const i = a.indexOf("--crash-after-version");
    if (i >= 0) marks.push({ x: +a[i + 1], label: "coordinator crash" });
    return marks;
  };

  // ---------- export helpers ----------
  function saveBlob(blob, name) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const slug = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "chart";
  function downloadCsv(t, name) {
    const q = (c) => { c = c == null ? "" : String(c); return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; };
    saveBlob(new Blob([[t.headers, ...t.rows].map((r) => r.map(q).join(",")).join("\n")], { type: "text/csv" }), name + ".csv");
  }
  function inlineStyles(src, dst) {
    const cs = getComputedStyle(src);
    for (const p of ["fill", "stroke", "stroke-width", "stroke-dasharray", "font-family", "font-size", "font-weight", "opacity", "text-anchor"]) dst.style.setProperty(p, cs.getPropertyValue(p));
    for (let i = 0; i < src.children.length; i++) if (dst.children[i]) inlineStyles(src.children[i], dst.children[i]);
  }
  function downloadPng(svg, name) {
    const clone = svg.cloneNode(true); inlineStyles(svg, clone);
    const vb = svg.viewBox.baseVal, k = 2;
    clone.setAttribute("xmlns", NS); clone.setAttribute("width", vb.width * k); clone.setAttribute("height", vb.height * k);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas"); c.width = vb.width * k; c.height = vb.height * k;
      const g = c.getContext("2d"); g.fillStyle = css("--card"); g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0);
      c.toBlob((blob) => blob && saveBlob(blob, name + ".png"));
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(clone));
  }

  // ---------- chart card with table toggle + export ----------
  function card(title, sub, build, opts = {}) {
    const body = h("div");
    const tbl = h("div", { class: "tbl-wrap", hidden: true });
    let last = null;
    const btn = h("button", { class: "mini", "aria-pressed": "false", onclick() {
      const on = tbl.hidden; tbl.hidden = !on; body.hidden = on;
      btn.textContent = on ? "chart" : "table"; btn.setAttribute("aria-pressed", String(on));
    } }, "table");
    const csvBtn = h("button", { class: "mini", title: "download the data as CSV", onclick() { if (last) downloadCsv(last, slug(title)); } }, "csv");
    const pngBtn = h("button", { class: "mini", title: "download the chart as PNG", onclick() { const sv = body.querySelector("svg.chart"); if (sv) downloadPng(sv, slug(title)); } }, "png");
    const tools = h("div", { class: "tools" });
    const el = h("section", { class: "card" }, tools, h("h3", {}, title), sub ? h("p", { class: "sub" }, sub) : null, body, tbl);
    const draw = () => {
      body.innerHTML = ""; tbl.innerHTML = ""; last = null;
      const t = build(body);
      if (t && t.custom) { body.append(t.custom); body.classList.add("tbl-wrap"); }
      else if (t && t.headers) {
        last = t;
        tbl.append(h("table", {}, h("thead", {}, h("tr", {}, t.headers.map((x) => h("th", {}, x)))),
          h("tbody", {}, t.rows.map((r) => h("tr", {}, r.map((c) => h("td", {}, c == null ? "n/a" : String(c))))))));
      }
      tools.innerHTML = "";
      if (!opts.noTable && last) tools.append(csvBtn);
      if (body.querySelector("svg.chart")) tools.append(pngBtn);
      if (!opts.noTable) tools.append(btn);
    };
    el.redraw = draw; REDRAW.push(draw); draw();
    return el;
  }
  let REDRAW = [];
  let CLIP = 0;

  function legend(items) {
    return h("div", { class: "legend" }, items.map((it) => {
      const attrs = it.onclick ? { class: "tog" + (it.hidden ? " off" : ""), role: "button", tabindex: "0", title: "click to show or hide",
        onclick: it.onclick, onkeydown(e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); it.onclick(); } } } : {};
      return h("span", attrs, h("i", { class: (it.dash ? "dash " : "") + (it.box ? "box" : ""), style: `--sw:${it.color}` }), it.name);
    }));
  }

  // ---------- line chart ----------
  // series: [{name,color,dash,step,run?,pts:[{x,y,meta,att?}]}]
  // Legend entries toggle a series; dragging on the plot zooms the x-axis; clicking a point of a series
  // that carries `run` and `att` opens that round attempt in the Round replay tab.
  function lineChart(host, o) {
    const wrap = h("div"); host.append(wrap);
    const st = { xd: null, hidden: new Set() };
    let tdata = null;
    const draw = () => { wrap.innerHTML = ""; const t = drawLine(wrap, o, st, draw); if (!tdata) tdata = t; };
    draw();
    return tdata;
  }
  function drawLine(host, o, st, redraw) {
    const W = 760, H = o.height || 300, m = { l: 54, r: o.labels === false ? 14 : 112, t: 16, b: 42 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const full = o.series.flatMap((q) => q.pts);
    if (!full.length) { host.append(h("p", { class: "note" }, "No data.")); return { headers: [], rows: [] }; }
    const vs = o.series.filter((q) => !st.hidden.has(q.name));
    const x0 = st.xd ? st.xd[0] : o.xDomain ? o.xDomain[0] : Math.min(...full.map((p) => p.x));
    const x1 = st.xd ? st.xd[1] : o.xDomain ? o.xDomain[1] : Math.max(...full.map((p) => p.x));
    const inX = (vs.length ? vs : o.series).flatMap((q) => q.pts).filter((p) => p.x >= x0 && p.x <= x1);
    const ys = (inX.length ? inX : full).map((p) => p.y);
    let y0 = o.yDomain ? o.yDomain[0] : Math.min(...ys), y1 = o.yDomain ? o.yDomain[1] : Math.max(...ys);
    if (!o.yDomain) { const pad = (y1 - y0) * 0.08 || 0.1; y0 -= pad; y1 += pad; }
    if (o.zeroY) y0 = Math.min(0, y0);
    const X = (v) => m.l + ((v - x0) / (x1 - x0 || 1)) * pw;
    const Y = (v) => m.t + ph - ((v - y0) / (y1 - y0 || 1)) * ph;
    if (o.legend !== false && o.series.length > 1) {
      host.append(legend(o.series.map((q) => ({ name: q.name, color: q.color, dash: !!q.dash, hidden: st.hidden.has(q.name),
        onclick() { st.hidden.has(q.name) ? st.hidden.delete(q.name) : st.hidden.add(q.name); redraw(); } }))));
    }
    if (st.xd) host.append(h("button", { class: "mini reset", onclick() { st.xd = null; redraw(); } }, "reset zoom"));
    const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": o.aria || o.yLabel }, host);
    const gy = s("g", { class: "grid" }, svg), ga = s("g", { class: "axis" }, svg);
    for (const t of niceTicks(y0, y1)) {
      s("line", { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t) }, gy);
      s("text", { x: m.l - 8, y: Y(t) + 4, "text-anchor": "end" }, ga).textContent = (o.yFmt || ((v) => +v.toPrecision(4)))(t);
    }
    for (const t of niceTicks(x0, x1, 7)) {
      s("line", { x1: X(t), x2: X(t), y1: H - m.b, y2: H - m.b + 4 }, ga);
      s("text", { x: X(t), y: H - m.b + 17, "text-anchor": "middle" }, ga).textContent = (o.xFmt || ((v) => v))(t);
    }
    s("line", { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b }, ga);
    s("text", { class: "axis-title", x: m.l + pw / 2, y: H - 6, "text-anchor": "middle" }, svg).textContent = o.xLabel || "";
    s("text", { class: "axis-title", transform: `translate(13 ${m.t + ph / 2}) rotate(-90)`, "text-anchor": "middle" }, svg).textContent = o.yLabel || "";
    // lines (clipped to the plot area so zoomed axes don't draw outside it)
    const cid = "clip" + (++CLIP);
    const defs = s("defs", {}, svg);
    s("rect", { x: m.l - 6, y: m.t - 6, width: pw + 12, height: ph + 12 }, s("clipPath", { id: cid }, defs));
    const plot = s("g", { "clip-path": `url(#${cid})` }, svg);
    for (const mk of o.marks || []) {
      if (mk.x < x0 || mk.x > x1) continue;
      const g = s("g", { class: "mark" }, svg);
      s("line", { x1: X(mk.x), x2: X(mk.x), y1: m.t, y2: H - m.b, stroke: slot(1), "stroke-dasharray": "4 3", "stroke-width": 1.2 }, g);
      s("text", { x: X(mk.x) + 4, y: m.t + 10 + (mk.row || 0) * 12 }, g).textContent = mk.label;
    }
    for (const q of vs) {
      let d = "";
      q.pts.forEach((p, i) => {
        if (i === 0) d += `M${X(p.x)},${Y(p.y)}`;
        else d += q.step ? `H${X(p.x)}V${Y(p.y)}` : `L${X(p.x)},${Y(p.y)}`;
      });
      s("path", { d, fill: "none", stroke: q.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", "stroke-dasharray": q.dash ? "6 4" : "none" }, plot);
      if (q.pts.length <= 45 || st.xd) for (const p of q.pts) {
        if (p.x < x0 || p.x > x1) continue;
        s("circle", { cx: X(p.x), cy: Y(p.y), r: 3, fill: q.color, stroke: css("--card"), "stroke-width": 2 }, plot);
      }
    }
    // direct labels (right edge) with collision nudging
    if (o.labels !== false && vs.length > 0) {
      const lab = vs.map((q) => ({ q, y: Y(q.pts[q.pts.length - 1].y) })).sort((a, b) => a.y - b.y);
      for (let i = 1; i < lab.length; i++) if (lab[i].y - lab[i - 1].y < 13) lab[i].y = lab[i - 1].y + 13;
      for (const l of lab) {
        const t = s("text", { class: "dlabel", x: W - m.r + 8, y: l.y + 4 }, svg);
        t.textContent = l.q.name.length > 17 ? l.q.name.slice(0, 16) + "…" : l.q.name;
      }
    }
    // hover, drag-to-zoom, click-to-replay
    const cross = s("line", { y1: m.t, y2: H - m.b, stroke: css("--ink-3"), "stroke-width": 1, opacity: 0 }, svg);
    const dots = vs.map((q) => s("circle", { r: 5, fill: q.color, stroke: css("--card"), "stroke-width": 2, opacity: 0 }, svg));
    const selBox = s("rect", { y: m.t, height: ph, fill: css("--c0"), opacity: 0.16, display: "none" }, svg);
    const rect = s("rect", { x: m.l, y: m.t, width: pw, height: ph, fill: "transparent", style: "cursor:crosshair" }, svg);
    const toX = (ev) => { const r = svg.getBoundingClientRect(); return x0 + ((((ev.clientX - r.left) / r.width) * W) - m.l) / pw * (x1 - x0); };
    const canReplay = vs.some((q) => q.run);
    let drag = null;
    const hover = (ev) => {
      const xv = toX(ev);
      let near = null, bd = Infinity;
      vs.forEach((q) => q.pts.forEach((p) => { const d = Math.abs(p.x - xv); if (d < bd) { bd = d; near = p.x; } }));
      if (near == null) return;
      cross.setAttribute("x1", X(near)); cross.setAttribute("x2", X(near)); cross.setAttribute("opacity", 1);
      const rowsHtml = [];
      vs.forEach((q, i) => {
        let best = null, b2 = Infinity;
        for (const p of q.pts) { const d = Math.abs(p.x - near); if (d < b2) { b2 = d; best = p; } }
        if (best && b2 <= Math.max(1e-9, (x1 - x0) * 0.04)) {
          dots[i].setAttribute("cx", X(best.x)); dots[i].setAttribute("cy", Y(best.y)); dots[i].setAttribute("opacity", 1);
          rowsHtml.push(`<div><span class="sw" style="background:${q.color}"></span>${esc(q.name)}: <b>${(o.tipFmt || o.yFmt || ((v) => +v.toPrecision(5)))(best.y)}</b>${best.meta ? " · " + esc(best.meta) : ""}</div>`);
        } else dots[i].setAttribute("opacity", 0);
      });
      showTip(ev, `<div class="hd">${esc(o.xLabel || "x")}: ${(o.xFmt || ((v) => v))(near)}</div>${rowsHtml.join("")}<div class="hint">drag to zoom${canReplay ? " · click to replay this round" : ""}</div>`);
    };
    rect.addEventListener("mousedown", (ev) => { drag = { x: toX(ev), px: ev.clientX }; });
    rect.addEventListener("mousemove", (ev) => {
      if (drag && Math.abs(ev.clientX - drag.px) > 4) {
        const a = Math.min(drag.x, toX(ev)), b = Math.max(drag.x, toX(ev));
        selBox.setAttribute("display", "inline"); selBox.setAttribute("x", X(a)); selBox.setAttribute("width", Math.max(1, X(b) - X(a)));
        hideTip(); return;
      }
      hover(ev);
    });
    rect.addEventListener("mouseup", (ev) => {
      if (!drag) return;
      const moved = Math.abs(ev.clientX - drag.px), a = Math.min(drag.x, toX(ev)), b = Math.max(drag.x, toX(ev));
      drag = null; selBox.setAttribute("display", "none");
      if (moved > 8 && b - a > 0) { st.xd = [a, b]; hideTip(); redraw(); return; }
      // a click: open the nearest point's round attempt in the replay
      const xv = toX(ev); let best = null, bd = Infinity;
      for (const q of vs) if (q.run) for (const p of q.pts) if (p.att != null) { const d = Math.abs(p.x - xv); if (d < bd) { bd = d; best = { q, p }; } }
      if (best) go("replay", { rpRun: best.q.run, rpAtt: best.p.att });
    });
    rect.addEventListener("mouseleave", () => { drag = null; selBox.setAttribute("display", "none"); cross.setAttribute("opacity", 0); dots.forEach((d) => d.setAttribute("opacity", 0)); hideTip(); });
    const xs = [...new Set(full.map((p) => p.x))].sort((a, b) => a - b);
    const f = o.tipFmt || o.yFmt || ((v) => +v.toPrecision(5));
    return { headers: [o.xLabel || "x", ...o.series.map((q) => q.name)],
      rows: xs.map((x) => [(o.xFmt || ((v) => v))(x), ...o.series.map((q) => { const p = q.pts.find((z) => z.x === x); return p ? f(p.y) : null; })]) };
  }

  // ---------- horizontal bars ----------
  function hbars(host, items, fmt, o = {}) {
    const max = o.max || Math.max(...items.map((i) => i.value), 1e-9);
    const g = h("div", { class: "hbars" });
    for (const it of items) {
      const bar = h("div", { class: "bar", style: `--sw:${it.color || slot(0)}` }, h("b", { style: `width:${(it.value / max) * 100}%` }));
      const row = [h("div", { class: "lab", title: it.label }, it.label), bar, h("div", { class: "val" }, fmt(it.value))];
      for (const r of row) {
        r.addEventListener("mousemove", (ev) => showTip(ev, `<div class="hd">${esc(it.label)}</div>${fmt(it.value)}${it.note ? "<br>" + esc(it.note) : ""}`));
        r.addEventListener("mouseleave", hideTip);
      }
      g.append(...row);
    }
    host.append(g);
    return { headers: ["run", o.col || "value"], rows: items.map((i) => [i.label, fmt(i.value)]) };
  }

  // ---------- per-attempt participation bars ----------
  function attemptBars(host, run, title) {
    const rows = run.rows.filter((r) => r.status !== "init");
    const W = 760, H = 250, m = { l: 40, r: 12, t: 14, b: 38 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
    const maxI = Math.max(...rows.map((r) => r.invited || 0), 1);
    host.append(legend([{ name: "accepted · committed", color: slot(0), box: 1 }, { name: "accepted · aborted (hatched)", color: slot(1), box: 1 }, { name: "invited (outline)", color: css("--ink-3"), box: 1 }]));
    const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Participation per round attempt" }, host);
    const defs = s("defs", {}, svg);
    const pat = s("pattern", { id: "hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
    s("rect", { width: 6, height: 6, fill: slot(1) }, pat); s("line", { x1: 0, y1: 0, x2: 0, y2: 6, stroke: css("--card"), "stroke-width": 2.5 }, pat);
    const Y = (v) => m.t + ph - (v / maxI) * ph, bw = pw / rows.length;
    for (let t = 0; t <= maxI; t++) {
      s("line", { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), stroke: css("--grid"), "stroke-dasharray": "2 4" }, svg);
      s("text", { x: m.l - 8, y: Y(t) + 4, "text-anchor": "end" }, svg).textContent = t;
    }
    rows.forEach((r, i) => {
      const x = m.l + i * bw + 1, w = Math.max(2, bw - 2);
      if (r.invited) s("rect", { x, y: Y(r.invited), width: w, height: Y(0) - Y(r.invited), fill: "none", stroke: css("--ink-3"), "stroke-width": 1.2, rx: 2 }, svg);
      const ab = r.status === "aborted";
      const bar = s("rect", { x: x + 1.5, y: Y(r.accepted || 0), width: Math.max(1, w - 3), height: Y(0) - Y(r.accepted || 0), fill: ab ? "url(#hatch)" : slot(0), stroke: ab ? slot(1) : "none", rx: 2 }, svg);
      const hit = s("rect", { x, y: m.t, width: w, height: ph, fill: "transparent" }, svg);
      hit.addEventListener("mousemove", (ev) => showTip(ev, `<div class="hd">attempt ${r.round_id} · ${esc(r.status)}</div>invited ${r.invited}, accepted ${r.accepted}, rejected ${r.rejected}<br>closed by: ${esc(r.close_reason || "n/a")}<br>workers: ${esc(r.accepted_workers || "none")}<br>round time ${fmtS(r.round_time_s)}${r.test_acc != null ? "<br>test acc " + fmtPct(r.test_acc) : ""}${r.rejections && r.rejections !== "{}" ? "<br>rejections " + esc(r.rejections) : ""}`));
      hit.addEventListener("mouseleave", hideTip);
      if (rows.length <= 40 || i % 2 === 0) s("text", { x: x + w / 2, y: H - m.b + 16, "text-anchor": "middle" }, svg).textContent = r.round_id;
    });
    s("text", { class: "axis-title", x: m.l + pw / 2, y: H - 4, "text-anchor": "middle" }, svg).textContent = "round attempt (round_id)";
    s("text", { class: "axis-title", transform: `translate(11 ${m.t + ph / 2}) rotate(-90)`, "text-anchor": "middle" }, svg).textContent = "workers";
    return { headers: ["attempt", "status", "invited", "accepted", "rejected", "close", "round_s"], rows: rows.map((r) => [r.round_id, r.status, r.invited, r.accepted, r.rejected, r.close_reason, r.round_time_s]) };
  }

  // ---------- stacked bytes per attempt ----------
  function bytesStack(host, run) {
    const rows = run.rows.filter((r) => r.status !== "init");
    const parts = [["bytes_model_down", "model down (TRAIN)", 0], ["bytes_model_up", "model up (UPDATE)", 1], ["bytes_heartbeat", "heartbeats", 4]];
    const W = 760, H = 260, m = { l: 56, r: 12, t: 12, b: 38 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
    host.append(legend(parts.map((p) => ({ name: p[1], color: slot(p[2]), box: 1 }))));
    const tot = rows.map((r) => parts.reduce((a, p) => a + (r[p[0]] || 0), 0));
    const maxV = Math.max(...tot, 1);
    const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Bytes per round attempt" }, host);
    const Y = (v) => m.t + ph - (v / maxV) * ph, bw = pw / rows.length;
    for (const t of niceTicks(0, maxV / 1e6, 4)) {
      s("line", { x1: m.l, x2: W - m.r, y1: Y(t * 1e6), y2: Y(t * 1e6), stroke: css("--grid"), "stroke-dasharray": "2 4" }, svg);
      s("text", { x: m.l - 8, y: Y(t * 1e6) + 4, "text-anchor": "end" }, svg).textContent = t.toFixed(1);
    }
    rows.forEach((r, i) => {
      let acc = 0; const x = m.l + i * bw + 1, w = Math.max(2, bw - 2);
      parts.forEach((p) => {
        const v = r[p[0]] || 0; if (!v) return;
        const y1 = Y(acc + v), y2 = Y(acc);
        s("rect", { x, y: y1, width: w, height: Math.max(0.5, y2 - y1 - 2), fill: slot(p[2]), rx: 2 }, svg);
        acc += v;
      });
      const hit = s("rect", { x, y: m.t, width: w, height: ph, fill: "transparent" }, svg);
      hit.addEventListener("mousemove", (ev) => showTip(ev, `<div class="hd">attempt ${r.round_id} · ${esc(r.status)}</div>down ${fmtMB(r.bytes_model_down || 0)}<br>up ${fmtMB(r.bytes_model_up || 0)}<br>heartbeat ${((r.bytes_heartbeat || 0) / 1e3).toFixed(1)} KB<br>total ${fmtMB(tot[i])}`));
      hit.addEventListener("mouseleave", hideTip);
      if (rows.length <= 40 || i % 2 === 0) s("text", { x: x + w / 2, y: H - m.b + 16, "text-anchor": "middle" }, svg).textContent = r.round_id;
    });
    s("text", { class: "axis-title", x: m.l + pw / 2, y: H - 4, "text-anchor": "middle" }, svg).textContent = "round attempt";
    s("text", { class: "axis-title", transform: `translate(12 ${m.t + ph / 2}) rotate(-90)`, "text-anchor": "middle" }, svg).textContent = "MB per attempt";
    return { headers: ["attempt", "down", "up", "heartbeat", "total"], rows: rows.map((r, i) => [r.round_id, fmtMB(r.bytes_model_down || 0), fmtMB(r.bytes_model_up || 0), ((r.bytes_heartbeat || 0) / 1e3).toFixed(1) + " KB", fmtMB(tot[i])]) };
  }

  // ---------- common series builders ----------
  const runName = (run) => Object.keys(D.runs).find((k) => D.runs[k] === run);
  const accSeries = (name, color, run, xKey, dash) => ({ name, color, dash, run: runName(run), pts: curve(run).filter((r) => r.test_acc != null).map((r) => ({ x: xKey === "time" ? r.elapsed_s : r.version, y: r.test_acc, att: r.status === "init" ? null : r.round_id, meta: `round time ${fmtS(r.round_time_s)}` })) });
  const cenAcc = (xKey) => ({ name: "centralized", color: css("--ink"), dash: true, pts: cenRows().filter((r) => r.test_acc != null).map((r) => ({ x: xKey === "time" ? r.elapsed_s : r.epoch, y: r.test_acc, meta: "epoch " + r.epoch })) });
  const seg = (opts, cur, set) => h("div", { class: "seg", role: "group" }, opts.map(([k, lab]) => h("button", { "aria-pressed": String(k === cur), onclick() { set(k); } }, lab)));
  const pctAxis = { yFmt: (v) => (v * 100).toFixed(1) + "%", tipFmt: fmtPct };
  const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV"];
  const sheetNo = (key) => ROMAN[TABS.findIndex((x) => x[0] === key)] || "";
  const sec = (key, t, lede) => [h("h2", {}, h("span", { class: "sheet" }, "Sheet " + sheetNo(key)), t), h("p", { class: "lede" }, lede)];
  function table(headers, rows, sortable) {
    const t = h("table", {}, h("thead", {}, h("tr", {}, headers.map((x, i) => h("th", sortable ? { "data-sort": i } : {}, x)))), h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c) => (c && c.nodeType ? c : h("td", {}, c == null ? "n/a" : String(c))))))));
    if (sortable) t.querySelectorAll("th").forEach((th, i) => th.addEventListener("click", () => {
      const body = t.tBodies[0], rs = [...body.rows], dir = th.dataset.dir === "a" ? -1 : 1; th.dataset.dir = dir === 1 ? "a" : "d";
      rs.sort((a, b) => { const x = a.cells[i].textContent, y = b.cells[i].textContent, nx = parseFloat(x), ny = parseFloat(y); return (isNaN(nx) || isNaN(ny) ? x.localeCompare(y) : nx - ny) * dir; });
      rs.forEach((r) => body.append(r));
    }));
    return t;
  }

  // =========================================================================
  // TABS
  // =========================================================================
  const RUNS_NAMES = Object.keys(D.runs);
  const LABEL = { fl_iid: "FL · IID", fl_dirichlet: "FL · Dirichlet 0.3", fl_mixed: "FL · mixed", fl_classes2: "FL · 2 classes/worker",
    fl_straggler_wait: "straggler · wait (60 s deadline)", fl_straggler_timeout: "straggler · drop it (12 s deadline)", fl_worker_crash: "worker crash", fl_worker_hang: "worker hang (heartbeats on)",
    fl_worker_hang_nohb: "worker hang (heartbeats off)", fl_coord_restart: "coordinator crash + restart", fl_bad_messages: "bad / duplicate / stale updates", fl_quorum_lost: "3 of 5 workers crash (too few left)",
    fl_minpart_2: "min participation = 2", fl_minpart_4: "min participation = 4", fl_minpart_5: "min participation = 5",
    fl_classes2_crash: "2 classes/worker + crash", fl_mixed_crash: "mixed + crash",
    fl_iid_4w: "IID · 4 workers", fl_iid_6w: "IID · 6 workers", fl_classes3_4w: "3 classes/worker · 4 workers",
    fl_iid_e2: "IID · 2 local epochs", fl_iid_e5: "IID · 5 local epochs",
    fl_iid_s1: "IID · seed 1", fl_iid_s2: "IID · seed 2", fl_classes2_s1: "2 classes/worker · seed 1", fl_classes2_s2: "2 classes/worker · seed 2",
    mn_iid_4w_118401: "multi-node · IID (job 118401)", mn_iid_4w_133035: "multi-node · IID repeat (job 133035)", mn_classes2_4w: "multi-node · 2 classes/worker", mn_crash_4w: "multi-node · worker crash", mn_mixed_4w: "multi-node · mixed", centralized: "centralized" };
  const nm = (n) => LABEL[n] || n;
  // One sentence per run, for someone opening the dashboard for the first time.
  const DESC = {
    centralized: "Baseline: the same CNN trained on all 60,000 images in one process, 30 epochs.",
    fl_iid: "5 workers, each with a random 1/5 of the data (all ten digits). The reference FL run: 30 rounds, no faults.",
    fl_dirichlet: "5 workers with skewed, unequal shards (Dirichlet α = 0.3): each worker has a few digits a lot and others rarely.",
    fl_mixed: "3 workers with large IID shards plus 2 small workers that each hold only two digits.",
    fl_classes2: "The extreme non-IID case: each of the 5 workers holds exactly two digits (0-1, 2-3, 4-5, 6-7, 8-9).",
    fl_straggler_wait: "Worker 4 is 10 s slower every round; the 60 s deadline means every round waits for it.",
    fl_straggler_timeout: "Same slow worker 4, but with a 12 s deadline: rounds close without it and its late update is rejected.",
    fl_worker_crash: "Worker 2's process exits at round 8; training continues with the other four.",
    fl_worker_hang: "Worker 2 freezes at round 8 but keeps its connection open; heartbeats (3 s timeout) detect it.",
    fl_worker_hang_nohb: "The same freeze with heartbeats switched off, so the coordinator cannot tell and waits out every deadline.",
    fl_coord_restart: "The coordinator itself crashes after round 8 and is restarted from its checkpoint; workers reconnect.",
    fl_bad_messages: "Workers send a duplicate (r3), an old-round (r4) and a NaN (r5) update, one disconnects and resends (r6), one crashes (r10).",
    fl_quorum_lost: "3 of 5 workers crash at round 5 with min participation 3: rounds abort and the coordinator stops cleanly.",
    fl_minpart_2: "Workers 3 and 4 are slow on half the rounds (12 s deadline); a round needs only 2 updates to commit.",
    fl_minpart_4: "Same random stragglers; a round needs 4 on-time updates to commit, otherwise it is retried.",
    fl_minpart_5: "Same random stragglers; a round needs all 5 updates, so many attempts abort.",
    fl_classes2_crash: "2 classes per worker, and worker 2 (the only one with digits 4 and 5) crashes at round 8.",
    fl_mixed_crash: "Mixed split, and skewed worker 4 crashes at round 8; its digits are also held by the IID workers.",
    fl_iid_4w: "IID with 4 workers instead of 5 (larger shards, fewer models to send).",
    fl_iid_6w: "IID with 6 workers instead of 5 (smaller shards, more models to send).",
    fl_classes3_4w: "4 workers with 3 digits each, which covers all ten digits (the 4-worker 2-classes split misses 8 and 9).",
    fl_iid_e2: "IID, but each worker trains 2 epochs per round instead of 1 (more computation, fewer rounds).",
    fl_iid_e5: "IID, but each worker trains 5 epochs per round instead of 1.",
    fl_iid_s1: "FL · IID repeated with random seed 1 (different initial model and batch order).",
    fl_iid_s2: "FL · IID repeated with random seed 2.",
    fl_classes2_s1: "FL · 2 classes/worker repeated with random seed 1.",
    fl_classes2_s2: "FL · 2 classes/worker repeated with random seed 2.",
    mn_iid_4w_118401: "Multi-node: coordinator on its own node, 4 IID workers on 4 other nodes, over the cluster network.",
    mn_iid_4w_133035: "The multi-node IID run repeated in a second Slurm job, to check reproducibility.",
    mn_classes2_4w: "Multi-node, 4 workers with 2 digits each; digits 8 and 9 are on no worker, so accuracy is capped near 80%.",
    mn_crash_4w: "Multi-node IID run where worker 2 crashes at round 8.",
    mn_mixed_4w: "Multi-node mixed split: 2 large IID workers and 2 small skewed ones.",
  };
  const desc = (n) => DESC[n] || "";
  const RUN_GROUPS = [
    ["Data splits (5 workers)", ["fl_iid", "fl_dirichlet", "fl_mixed", "fl_classes2"]],
    ["Stragglers", ["fl_straggler_wait", "fl_straggler_timeout"]],
    ["Failures (IID data)", ["fl_worker_crash", "fl_worker_hang", "fl_worker_hang_nohb", "fl_coord_restart", "fl_bad_messages", "fl_quorum_lost"]],
    ["Failures (non-IID data)", ["fl_classes2_crash", "fl_mixed_crash"]],
    ["Minimum participation", ["fl_minpart_2", "fl_minpart_4", "fl_minpart_5"]],
    ["Number of workers", ["fl_iid_4w", "fl_iid_6w", "fl_classes3_4w"]],
    ["Local epochs", ["fl_iid_e2", "fl_iid_e5"]],
    ["Seeds (repeats)", ["fl_iid_s1", "fl_iid_s2", "fl_classes2_s1", "fl_classes2_s2"]],
    ["Multi-node (RCE)", ["mn_iid_4w_118401", "mn_iid_4w_133035", "mn_classes2_4w", "mn_crash_4w", "mn_mixed_4w"]],
  ].map(([g, ns]) => [g, ns.filter((n) => D.runs[n])]).filter(([, ns]) => ns.length);
  { const seen = new Set(RUN_GROUPS.flatMap(([, ns]) => ns)), rest = Object.keys(D.runs).filter((n) => !seen.has(n)); if (rest.length) RUN_GROUPS.push(["Other", rest]); }
  function runSelect(current, onchange, filter) {
    return h("select", { onchange(e) { onchange(e.target.value); } }, RUN_GROUPS.map(([g, ns]) => {
      const list = filter ? ns.filter(filter) : ns;
      return list.length ? h("optgroup", { label: g }, list.map((n) => h("option", { value: n, selected: n === current, title: desc(n) }, nm(n)))) : null;
    }));
  }
  let STATE = { target: 0.97, tab: "overview", part: "iid", pn: 5, fail: "fl_worker_crash", xmode: "round", xmodeCmp: "round", run: "fl_iid", logf: "coordinator.log", bytesRun: "fl_iid", cmpAxis: "round" };

  const TABS = [
    ["overview", "Overview", "I"], ["central", "Centralized vs FL", "II"], ["data", "Data splits", "III"], ["comm", "Communication", "IV"],
    ["strag", "Stragglers", "V"], ["fail", "Failures", "VI"], ["minp", "Participation", "VII"], ["multi", "Multi-node", "VIII"], ["extra", "More experiments"], ["explore", "Run explorer", "IX"], ["notes", "Method & limits", "X"],
  ];

  function overview() {
    const fl = RUN("fl_iid"), cen = D.centralized.rows, last = cen[cen.length - 1];
    const sum = Object.fromEntries(D.summary.map((r) => [r.run, r]));
    const flAcc = committed(fl).slice(-1)[0].test_acc;
    const tFl = timeTo(curve(fl), STATE.target), tCe = timeTo(cenRows(), STATE.target);
    const raw = D.centralized.summary.raw_data_bytes;
    const v = h("div", {}, sec("overview", "Overview", `${RUNS_NAMES.length + 1} runs of one coordinator and four to six workers training a small CNN on MNIST. Everything below was recorded on the RCE cluster; hover any mark for the exact numbers, or flip a card to its table. Every run picker groups the runs by experiment, and the text under it says what the selected run did.`));
    v.append(h("div", { class: "controls" }, h("label", {}, "target accuracy ", h("input", { type: "range", min: 0.9, max: 0.995, step: 0.005, value: STATE.target, oninput(e) { STATE.target = +e.target.value; render(); } }), h("b", {}, (STATE.target * 100).toFixed(1) + "%"))));
    v.append(h("div", { class: "grid g4" },
      tile("Centralized accuracy", fmtPct(last.test_acc), `${cen.length - 1} epochs, ${fmtS(last.elapsed_s)} on one core`, slot(4)),
      tile("Federated (IID) accuracy", fmtPct(flAcc), `${committed(fl).length} rounds, ${fmtS(fl.rows.slice(-1)[0].elapsed_s)} wall clock`, slot(0)),
      tile(`Time to ${(STATE.target * 100).toFixed(1)}%`, tFl ? fmtS(tFl.elapsed_s) : "never", `centralized: ${tCe ? fmtS(tCe.elapsed_s) : "never"}`, slot(2)),
      tile("FL traffic vs raw data", fmtMB(totalBytes(fl)), `centralizing the data would ship ${fmtMB(raw)}`, slot(1))));
    v.append(h("div", { style: "height:16px" }));
    v.append(card(`Ranked by time to ${(STATE.target * 100).toFixed(1)}%`, "drag the slider above and the ranking updates · ink = centralized, blue = single-node FL, teal = multi-node", (b) => {
      const items = [{ label: "centralized", value: (tCe || {}).elapsed_s, color: css("--ink") },
        ...RUNS_NAMES.map((n) => ({ label: nm(n), value: (timeTo(curve(RUN(n)), STATE.target) || {}).elapsed_s, color: n.startsWith("mn_") ? slot(3) : slot(0) }))];
      const hit = items.filter((i) => i.value != null).sort((x, y) => x.value - y.value), miss = items.filter((i) => i.value == null);
      const t = hbars(b, hit, fmtS, { col: "seconds" });
      if (miss.length) b.append(h("p", { class: "note" }, h("b", {}, "Never reach it: "), miss.map((m) => m.label).join(", ")));
      return t;
    }));
    v.append(h("div", { style: "height:16px" }));
    v.append(card("Every run at a glance", "click a column header to sort · the target slider above sets the time-to-target column", () => {
      const rows = RUNS_NAMES.map((n) => {
        const r = RUN(n), c = committed(r), t = timeTo(curve(r), STATE.target), last = c[c.length - 1];
        return [nm(n), r.launcher.workers || 4, c.length, aborted(r), rejectedN(r), fmtPct(last && last.test_acc), t ? fmtS(t.elapsed_s) : "never", fmtS(r.rows[r.rows.length - 1].elapsed_s), (totalBytes(r) / 1e6).toFixed(1)];
      });
      rows.unshift(["centralized", 1, cen.length - 1, 0, 0, fmtPct(last.test_acc), (tCe ? fmtS(tCe.elapsed_s) : "never"), fmtS(last.elapsed_s), "0 (raw 47.1)"]);
      return { custom: table(["run", "workers", "commits", "aborts", "rejects", "final acc", "time→target", "total time", "MB"], rows, true) };
    }, { noTable: true }));
    return v;
  }
  function tile(k, val, d, accent) { return h("div", { class: "tile", style: `--accent:${accent}` }, h("div", { class: "k" }, k), h("div", { class: "v" }, val), h("div", { class: "d" }, d)); }

  function central() {
    const v = h("div", {}, sec("central", "Centralized vs federated", "Same CNN, same hyperparameters, same test set. One centralized epoch and one FL round each visit every training sample once, so the round axis compares equal computation; the time axis shows what parallel workers buy."));
    v.append(h("div", { class: "controls" }, "x-axis", seg([["round", "round / epoch"], ["time", "wall-clock time"]], STATE.cmpAxis, (k) => { STATE.cmpAxis = k; render(); })));
    const ax = STATE.cmpAxis, set = ["fl_iid", "fl_dirichlet", "fl_mixed", "fl_classes2"];
    const mk = () => [cenAcc(ax), ...set.map((n, i) => accSeries(nm(n), slot(i), RUN(n), ax))];
    const common = { xLabel: ax === "time" ? "elapsed (s)" : "round / epoch", ...pctAxis };
    v.append(h("div", { class: "grid g2" },
      card("Test accuracy, zoomed to the top", "y from 94% to 100%", (b) => lineChart(b, { series: mk(), yLabel: "test accuracy", yDomain: [0.94, 1], ...common })),
      card("Test accuracy, full range", "round 0 is the untrained model", (b) => lineChart(b, { series: mk(), yLabel: "test accuracy", yDomain: [0, 1], ...common }))));
    v.append(h("div", { style: "height:16px" }));
    const lossS = () => [{ name: "centralized", color: css("--ink"), dash: true, pts: cenRows().filter((r) => r.test_loss != null).map((r) => ({ x: ax === "time" ? r.elapsed_s : r.epoch, y: r.test_loss })) },
      ...set.map((n, i) => ({ name: nm(n), color: slot(i), pts: curve(RUN(n)).filter((r) => r.test_loss != null).map((r) => ({ x: ax === "time" ? r.elapsed_s : r.version, y: r.test_loss })) }))];
    v.append(h("div", { class: "grid g2" },
      card("Test loss", "lower is better", (b) => lineChart(b, { series: lossS(), yLabel: "test loss", xLabel: common.xLabel, yDomain: [0, 0.4], yFmt: (x) => x.toFixed(2) })),
      card(`Time to ${(STATE.target * 100).toFixed(1)}% accuracy`, "change the target with the slider on the Overview sheet", (b) => {
        const items = [{ label: "centralized", value: (timeTo(cenRows(), STATE.target) || {}).elapsed_s, color: css("--ink") }, ...set.map((n, i) => ({ label: nm(n), value: (timeTo(curve(RUN(n)), STATE.target) || {}).elapsed_s, color: slot(i) }))];
        const ok = items.filter((i) => i.value != null), miss = items.filter((i) => i.value == null);
        const t = hbars(b, ok, fmtS, { col: "seconds" });
        if (miss.length) b.append(h("p", { class: "note" }, h("b", {}, "Never reached: "), miss.map((m) => m.label).join(", "), ". With two classes per worker the local models pull in different directions, so FedAvg stalls below the target."));
        return t;
      })));
    v.append(h("p", { class: "note" }, h("b", {}, "Read it like this: "), "federated IID tracks the centralized curve round for round; it finishes earlier on the clock only because five workers train in parallel. Non-IID splits cost rounds, and the extreme 2-classes-per-worker split costs accuracy."));
    return v;
  }

  function dataTab() {
    const v = h("div", {}, sec("data", "Data distribution", "Class counts per worker, straight from the partition files. IID workers all see every digit; the Dirichlet and 2-class splits give some workers a handful of digits."));
    const names = ["iid", "dirichlet0.3", "mixed", "classes2", "classes3"], nice = { iid: "IID", "dirichlet0.3": "Dirichlet α=0.3", mixed: "mixed", classes2: "2 classes per worker", classes3: "3 classes per worker" };
    const avail = names.filter((k) => [4, 5, 6].some((n) => D.partitions[`${k}_${n}`]));
    if (!D.partitions[`${STATE.part}_${STATE.pn}`]) { const n = [5, 4, 6].find((x) => D.partitions[`${STATE.part}_${x}`]); if (n) STATE.pn = n; else { STATE.part = "iid"; STATE.pn = 5; } }
    const counts = [4, 5, 6].filter((n) => D.partitions[`${STATE.part}_${n}`]);
    v.append(h("div", { class: "controls" }, "split", seg(avail.map((k) => [k, nice[k]]), STATE.part, (k) => { STATE.part = k; render(); }), "workers", seg(counts.map((n) => [n, String(n)]), STATE.pn, (k) => { STATE.pn = k; render(); })));
    if (STATE.part === "classes2" && STATE.pn === 4) v.append(h("p", { class: "note" }, h("b", {}, "Watch out: "), "4 workers × 2 digits only covers digits 0-7, so no model trained on this split can recognise 8 or 9. The 3-classes split fixes that for 4 workers."));
    const P = D.partitions[`${STATE.part}_${STATE.pn}`];
    v.append(card(`${nice[STATE.part]} · ${STATE.pn} workers`, "rows are workers, columns are digits; darker = more samples · hover for counts", (b) => {
      const max = Math.max(...P.class_counts.flat()), g = h("div", { class: "heat", style: `grid-template-columns: 120px repeat(10, 1fr)` });
      g.append(h("div"), ...[...Array(10).keys()].map((d) => h("div", { class: "hd" }, d)));
      P.class_counts.forEach((row, w) => {
        g.append(h("div", { class: "rl" }, `W${w}`, h("br"), h("span", { style: "color:var(--ink-3)" }, P.sizes[w].toLocaleString() + " samples")));
        row.forEach((c, d) => {
          const cell = h("div", { class: "cell", style: `background:color-mix(in srgb, var(--c0) ${Math.round((c / max) * 88)}%, var(--card)); color:${c / max > 0.55 ? "#fff" : "var(--ink)"}` }, c ? c.toLocaleString() : "·");
          cell.addEventListener("mousemove", (ev) => showTip(ev, `<div class="hd">worker ${w} · digit ${d}</div>${c.toLocaleString()} samples (${((c / P.sizes[w]) * 100).toFixed(1)}% of its shard)`));
          cell.addEventListener("mouseleave", hideTip); g.append(cell);
        });
      });
      b.append(g);
      return { headers: ["worker", "samples", ...[...Array(10).keys()].map((d) => "digit " + d)], rows: P.class_counts.map((r, w) => ["W" + w, P.sizes[w], ...r]) };
    }));
    v.append(h("div", { style: "height:16px" }));
    const set = ["fl_iid", "fl_mixed", "fl_dirichlet", "fl_classes2"];
    v.append(h("div", { class: "grid g2" },
      card("What each split costs in accuracy", "final test accuracy after 30 rounds", (b) => hbars(b, set.map((n, i) => ({ label: nm(n), value: committed(RUN(n)).slice(-1)[0].test_acc, color: slot(i) })).concat([{ label: "centralized", value: D.centralized.rows.slice(-1)[0].test_acc, color: css("--ink") }]), fmtPct, { max: 1, col: "final accuracy" })),
      card("Per-split learning curves", "the 2-class split is the noisiest and plateaus lowest, since each worker only ever sees two digits", (b) => lineChart(b, { series: set.map((n, i) => accSeries(nm(n), slot(i), RUN(n), "round")), yLabel: "test accuracy", xLabel: "round", yDomain: [0.5, 1], ...pctAxis }))));
    return v;
  }

  function comm() {
    const v = h("div", {}, sec("comm", "Communication cost", "Bytes are counted at the coordinator's sockets, framing included. Each committed round moves the 187 KB model to every worker and back."));
    const raw = D.centralized.summary.raw_data_bytes, mb = D.centralized.summary.model_bytes;
    v.append(h("div", { class: "grid g3" },
      tile("Model size", (mb / 1e3).toFixed(0) + " KB", "float32 weight vector, ~47k parameters", slot(0)),
      tile("Raw MNIST train set", fmtMB(raw), "what centralizing the data would transfer", slot(1)),
      tile("FL IID, 30 rounds", fmtMB(totalBytes(RUN("fl_iid"))), `${(totalBytes(RUN("fl_iid")) / raw * 100).toFixed(0)}% of the raw data size, but no samples leave a worker`, slot(2))));
    v.append(h("div", { style: "height:16px" }));
    const names = RUNS_NAMES.filter((n) => !n.startsWith("mn_"));
    v.append(card("Total traffic per run", "everything sent and received by the coordinator, aborted attempts included", (b) => hbars(b, names.map((n, i) => ({ label: nm(n), value: totalBytes(RUN(n)), color: slot(2) })).sort((a, b2) => b2.value - a.value), fmtMB, { col: "total" })));
    v.append(h("div", { style: "height:16px" }));
    if (!RUN(STATE.bytesRun)) STATE.bytesRun = "fl_iid";
    v.append(h("div", { class: "controls" }, h("label", {}, "run ", runSelect(STATE.bytesRun, (n) => { STATE.bytesRun = n; render(); }))));
    v.append(h("p", { class: "lede" }, desc(STATE.bytesRun)));
    const run = RUN(STATE.bytesRun);
    v.append(h("div", { class: "grid g2" },
      card("Bytes per round attempt", "aborted attempts still cost bandwidth", (b) => bytesStack(b, run)),
      card("Accuracy bought per megabyte", "cumulative traffic against test accuracy", (b) => {
        let acc = 0; const pts = [];
        run.rows.forEach((r) => { acc += (r.bytes_sent || 0) + (r.bytes_recv || 0); if (r.test_acc != null) pts.push({ x: acc / 1e6, y: r.test_acc }); });
        return lineChart(b, { series: [{ name: nm(STATE.bytesRun), color: slot(0), pts }], yLabel: "test accuracy", xLabel: "cumulative MB", yDomain: [0.9, 1], labels: false, ...pctAxis, xFmt: (x) => x.toFixed(0) });
      })));
    v.append(h("p", { class: "note" }, h("b", {}, "Federated learning does not save bandwidth here: "), "MNIST is tiny (47 MB) and the model is sent both ways to every worker every round, so 30 rounds move more bytes than the dataset. What FL keeps is locality: raw samples never leave a worker. The saving appears only when the data is much larger than the model times rounds."));
    v.append(h("p", { class: "note" }, h("b", {}, "Heartbeats are almost free: "), "a few KB per round against hundreds of KB of model traffic, which is why failure detection costs so little."));
    return v;
  }

  function strag() {
    const v = h("div", {}, sec("strag", "Stragglers", "Worker 4 sleeps 10 s every round. With a 60 s deadline the coordinator waits for it every time. With a 12 s deadline the round closes without it and its late update is rejected as stale."));
    const a = RUN("fl_straggler_wait"), b = RUN("fl_straggler_timeout"), base = RUN("fl_iid");
    const S = (key) => [[a, "wait · 60 s deadline", 0], [b, "timeout · 12 s deadline", 1], [base, "no straggler", 3]];
    v.append(h("div", { class: "grid g2" },
      card("Round duration", "seconds per committed round", (c) => lineChart(c, { series: S().map(([r, n, i]) => ({ name: n, color: slot(i), run: runName(r), pts: committed(r).map((q) => ({ x: q.version, y: q.round_time_s, att: q.round_id })) })), xLabel: "round", yLabel: "seconds", zeroY: true, yFmt: (x) => x.toFixed(0), tipFmt: (x) => x.toFixed(1) + " s" })),
      card("Accuracy against time", "same accuracy, very different clocks", (c) => lineChart(c, { series: S().map(([r, n, i]) => accSeries(n, slot(i), r, "time")), xLabel: "elapsed (s)", yLabel: "test accuracy", yDomain: [0.95, 1], xFmt: (x) => x.toFixed(0), ...pctAxis }))));
    v.append(h("div", { style: "height:16px" }));
    v.append(h("div", { class: "grid g3" },
      tile("Wait: total time", fmtS(a.rows.slice(-1)[0].elapsed_s), `${rejectedN(a)} updates rejected`, slot(0)),
      tile("Timeout: total time", fmtS(b.rows.slice(-1)[0].elapsed_s), `${rejectedN(b)} late updates rejected as stale`, slot(1)),
      tile("No straggler", fmtS(base.rows[20].elapsed_s), "same 20 rounds for reference", slot(3))));
    v.append(h("p", { class: "note" }, h("b", {}, "Trade-off: "), "the timeout saves only ~10% of the clock here because 12 s is still dominated by the straggler's 10 s sleep plus training. Tighter deadlines would save more but would reject the straggler's data every round, which matters when its shard is non-IID."));
    return v;
  }

  const FAILS = ["fl_worker_crash", "fl_worker_hang", "fl_worker_hang_nohb", "fl_coord_restart", "fl_bad_messages", "fl_quorum_lost", "fl_classes2_crash", "fl_mixed_crash"].filter((n) => D.runs[n]);
  // the fault-free run each scenario is compared with
  const FAIL_BASE = { fl_classes2_crash: "fl_classes2", fl_mixed_crash: "fl_mixed" };
  const FAIL_NOTE = {
    fl_classes2_crash: "Each worker holds two digits, and worker 2, the only one with digits 4 and 5, crashes at round 8. The protocol copes (later rounds commit with four workers), but the model can no longer learn 4 and 5: accuracy drops from about 90% to 78% and stays there. Compared with the same split without a crash.",
    fl_mixed_crash: "Mixed split; skewed worker 4 crashes at round 8. Its digits are also held by the three IID workers, so accuracy is unaffected. Compared with the same split without a crash.",
    fl_worker_crash: "Worker 2 exits at round 8. Its socket closes, the coordinator notices at once and carries on with four workers.",
    fl_worker_hang: "Worker 2 goes silent with its socket open at round 8. Heartbeats expose it within the 3 s timeout, so later rounds exclude it.",
    fl_worker_hang_nohb: "Same hang, but failure detection is off. Every later round waits out the full 30 s deadline before closing.",
    fl_coord_restart: "The coordinator crashes after version 8 and restarts from checkpoint.pt; workers reconnect by themselves and training resumes from the saved round id.",
    fl_bad_messages: "Duplicate, stale, NaN and reconnect-and-resend updates are injected, then worker 4 crashes. Bad updates are rejected without touching the global model.",
    fl_quorum_lost: "Three of five workers crash at round 5 with min participation 3. Rounds abort, retry, and after three consecutive aborts the coordinator gives up cleanly.",
  };
  function fail() {
    const v = h("div", {}, sec("fail", "Failures", "One scenario at a time. The bars show how many workers answered each attempt, the line charts show what that did to accuracy and to the clock."));
    if (!FAILS.includes(STATE.fail)) STATE.fail = "fl_worker_crash";
    v.append(h("div", { class: "controls" }, h("label", {}, "scenario ", runSelect(STATE.fail, (n) => { STATE.fail = n; render(); }, (n) => FAILS.includes(n)))));
    const baseName = FAIL_BASE[STATE.fail] || "fl_iid", run = RUN(STATE.fail), base = RUN(baseName);
    v.append(h("p", { class: "lede" }, FAIL_NOTE[STATE.fail]));
    v.append(h("div", { class: "grid g2" },
      card("Participation per attempt", "hatched bars are aborted attempts", (b) => attemptBars(b, run)),
      card("Round duration", "all attempts, aborted ones included · dashed line = injected fault round", (b) => lineChart(b, { series: [{ name: nm(STATE.fail), color: slot(1), run: STATE.fail, pts: run.rows.filter((r) => r.status !== "init").map((r) => ({ x: r.round_id, y: r.round_time_s, att: r.round_id, meta: r.status })) }, { name: "no fault", color: slot(0), run: baseName, pts: base.rows.filter((r) => r.status !== "init").slice(0, run.rows.length).map((r) => ({ x: r.round_id, y: r.round_time_s, att: r.round_id })) }], xLabel: "attempt", yLabel: "seconds", zeroY: true, marks: worldFaults(run), yFmt: (x) => x.toFixed(0), tipFmt: (x) => x.toFixed(1) + " s" }))));
    v.append(h("div", { style: "height:16px" }));
    v.append(h("div", { class: "grid g2" },
      card("Accuracy against time", `compared with the fault-free run (${nm(baseName)})`, (b) => lineChart(b, { series: [accSeries(nm(STATE.fail), slot(1), run, "time"), accSeries("no fault", slot(0), base, "time")], xLabel: "elapsed (s)", yLabel: "test accuracy", yDomain: baseName === "fl_classes2" ? [0.5, 1] : [0.95, 1], xFmt: (x) => x.toFixed(0), ...pctAxis })),
      card("Event log", "rejections, deaths and crashes recorded by the coordinator", (b) => {
        const ev = run.events.filter((e) => ["reject", "worker_dead", "simulated_crash", "stop", "start"].includes(e.event) || (e.event === "register" && e.reconnect));
        const box = h("div", { class: "evt" });
        for (const e of ev) {
          const cls = e.event === "reject" ? "warn" : e.event === "worker_dead" || e.event === "simulated_crash" ? "bad" : e.event === "stop" ? "ok" : "info";
          const txt = e.event === "reject" ? `worker ${e.worker} update rejected: ${e.reason} (msg round ${e.msg_round}, current ${e.current_round})`
            : e.event === "worker_dead" ? `worker ${e.worker} marked dead: ${e.reason}` : e.event === "simulated_crash" ? "coordinator crash injected"
            : e.event === "register" ? `worker ${e.worker} re-registered` : e.event === "stop" ? `stopped: ${e.reason} at version ${e.version}` : `coordinator ${e.resumed ? "resumed from checkpoint" : "started"}`;
          box.append(h("div", {}, h("span", { class: "t" }, e.t.toFixed(1) + "s"), h("span", { class: "tag " + cls }, e.event.replace("_", " ")), txt));
        }
        b.append(box);
        return { headers: ["t", "event", "worker", "reason"], rows: ev.map((e) => [e.t.toFixed(1), e.event, e.worker, e.reason]) };
      })));
    v.append(h("div", { style: "height:16px" }));
    if (FLAPI.gridCard) v.append(FLAPI.gridCard(STATE.fail, "Who answered each attempt", "rows are workers, columns are round attempts; click a column to replay it"));
    v.append(h("div", { style: "height:16px" }));
    v.append(card("Fault tolerance scoreboard", "every failure scenario against the fault-free baseline", (b) => {
      const rows = FAILS.map((n) => { const r = RUN(n), c = committed(r); return [nm(n), c.length, aborted(r), rejectedN(r), fmtPct(c[c.length - 1].test_acc), fmtS(r.rows.slice(-1)[0].elapsed_s), fmtS(c.reduce((a, q) => a + q.round_time_s, 0) / c.length)]; });
      return { custom: table(["scenario", "commits", "aborts", "rejects", "final acc", "total time", "mean round"], rows, true) };
    }, { noTable: true }));
    return v;
  }

  function minp() {
    const v = h("div", {}, sec("minp", "Minimum participation", "Workers 3 and 4 straggle on half the rounds with a 12 s deadline. The threshold m decides how many on-time updates a round needs: low m commits fast on partial data, high m keeps retrying until enough workers make it."));
    const ms = [2, 4, 5], runs = ms.map((m) => RUN("fl_minpart_" + m)), cols = [3, 1, 0];
    const S = (f) => ms.map((m, i) => f(runs[i], "m = " + m, slot(cols[i])));
    v.append(h("div", { class: "grid g2" },
      card("Accuracy against time", "every threshold reaches the same accuracy; the clock differs", (b) => lineChart(b, { series: S((r, n, c) => accSeries(n, c, r, "time")), xLabel: "elapsed (s)", yLabel: "test accuracy", yDomain: [0.95, 1], xFmt: (x) => x.toFixed(0), ...pctAxis })),
      card("Round duration over time", "seconds per attempt, aborted attempts included", (b) => lineChart(b, { series: S((r, n, c) => ({ name: n, color: c, run: runName(r), pts: r.rows.filter((q) => q.status !== "init").map((q) => ({ x: q.elapsed_s, y: q.round_time_s, att: q.round_id, meta: q.status })) })), xLabel: "elapsed (s)", xFmt: (x) => x.toFixed(0), yLabel: "seconds", zeroY: true, yFmt: (x) => x.toFixed(0), tipFmt: (x) => x.toFixed(1) + " s" }))));
    v.append(h("div", { style: "height:16px" }));
    v.append(h("div", { class: "grid g3" }, ...ms.map((m, i) => {
      const r = runs[i], c = committed(r);
      return tile(`m = ${m}`, fmtS(r.rows.slice(-1)[0].elapsed_s), `${c.length} commits, ${aborted(r)} aborted attempts, ${fmtMB(totalBytes(r))}`, slot(cols[i]));
    })));
    v.append(h("div", { style: "height:16px" }));
    v.append(h("div", { class: "grid g2" },
      card("Participation, m = 2", "commits almost every attempt", (b) => attemptBars(b, runs[0])),
      card("Participation, m = 5", "aborts whenever a straggler misses the deadline", (b) => attemptBars(b, runs[2]))));
    if (FLAPI.gridCard) { v.append(h("div", { style: "height:16px" })); v.append(h("div", { class: "grid g2" }, FLAPI.gridCard("fl_minpart_4", "Who answered, m = 4", "workers 3 and 4 miss the deadline on about half the attempts"), FLAPI.gridCard("fl_minpart_5", "Who answered, m = 5", "every missed deadline aborts the attempt"))); }
    v.append(h("p", { class: "note" }, h("b", {}, "The quorum dial: "), "m = 5 is a barrier. It wastes bandwidth and time on aborted attempts. m = 2 is fast but averages over fewer shards per round, which hurts more when the split is non-IID."));
    return v;
  }

  const MN = [
    { id: "mn_iid_4w_118401", label: "IID · job 118401", pair: "fl_iid", slurm: "slurm-118401.out", note: "Clean baseline across nodes." },
    { id: "mn_iid_4w_133035", label: "IID repeat · job 133035", pair: "fl_iid", slurm: "slurm-133035.out", note: "Same setup run again on the same nodes. Round 1 and the final accuracy match job 118401 exactly, so the runs are reproducible." },
    { id: "mn_classes2_4w", label: "2 classes per worker · job 133039", pair: "fl_classes2", slurm: "slurm-133039.out", ceiling: 0.8017, note: "With 4 workers x 2 digits, digits 8 and 9 exist on no worker, so no model can beat 80.2% (they are 1,983 of 10,000 test images). The single-node 2-class run used 5 workers and covers all ten digits, so the two are not comparable." },
    { id: "mn_crash_4w", label: "worker 2 crash at round 8 · job 133040", pair: "fl_worker_crash", slurm: "slurm-133040.out", note: "Worker 2 exits at round 8 on node04. Round 8 commits with 3 of 4, later rounds invite 3. The line 'srun: error: node04: task 2: Exited with exit code 1' in the Slurm log is that injected crash, not a real failure." },
    { id: "mn_mixed_4w", label: "mixed · job 133042/133043", pair: "fl_mixed", slurm: "slurm-133043.out", note: "Two workers hold about 27k samples each and two hold about 3k. A round ends when all four reply, so round time follows the biggest shard: a straggler caused by data size, not by a slow machine." },
  ];
  STATE.mn = STATE.mn || MN[0].id;
  const meanRound = (r) => committed(r).reduce((a, q) => a + q.round_time_s, 0) / committed(r).length;
  function multi() {
    const m = MN.find((x) => x.id === STATE.mn), mn = RUN(m.id), sn = RUN(m.pair);
    const v = h("div", {}, sec("multi", "Multi-node on RCE", "Five runs on the cluster under Slurm. The coordinator ran alone on its own node and each of the four workers on a separate node, talking over the cluster network. The single-node suite (five workers as local processes) is the reference."));
    v.append(card("All multi-node runs", "click a column header to sort", () => {
      const rows = MN.map((x) => { const r = RUN(x.id), c = committed(r); return [x.label, c.length, rejectedN(r) + " / " + aborted(r), r.events.filter((e) => e.event === "worker_dead").length, fmtPct(c[c.length - 1].test_acc), meanRound(r).toFixed(2) + " s", (totalBytes(r) / 1e6).toFixed(1)]; });
      return { custom: table(["run", "commits", "rejects / aborts", "worker deaths", "final acc", "mean round", "MB"], rows, true) };
    }, { noTable: true }));
    v.append(h("div", { style: "height:16px" }));
    v.append(h("div", { class: "controls" }, h("label", {}, "scenario ", h("select", { onchange(e) { STATE.mn = e.target.value; render(); } }, MN.map((x) => h("option", { value: x.id, selected: x.id === m.id }, x.label))))));
    v.append(h("p", { class: "lede" }, m.note));
    v.append(h("div", { class: "grid g4" },
      tile("Multi-node accuracy", fmtPct(committed(mn).slice(-1)[0].test_acc), `${committed(mn).length} rounds`, slot(0)),
      tile("Mean round time", fmtS(meanRound(mn)), `single-node ${nm(m.pair)}: ${fmtS(meanRound(sn))}`, slot(1)),
      tile("Traffic", fmtMB(totalBytes(mn)), `single-node: ${fmtMB(totalBytes(sn))}`, slot(2)),
      tile("Rejects / aborts", `${rejectedN(mn)} / ${aborted(mn)}`, `${mn.events.filter((e) => e.event === "worker_dead").length} worker deaths`, slot(3))));
    v.append(h("div", { style: "height:16px" }));
    const S = (f) => [f(mn, "multi-node · 4 workers", slot(0)), f(sn, `single-node · ${sn.launcher.workers || 5} workers`, slot(1))];
    const accS = () => { const x = S((r, n, c) => accSeries(n, c, r, "round")); if (m.ceiling) x.push({ name: "ceiling (digits 0-7)", color: css("--ink-3"), dash: true, pts: [{ x: 0, y: m.ceiling }, { x: 30, y: m.ceiling }] }); return x; };
    v.append(h("div", { class: "grid g2" },
      card("Accuracy per round", m.ceiling ? "dashed line = best possible accuracy on this split" : "multi-node against its single-node counterpart", (b) => lineChart(b, { series: accS(), xLabel: "round", yLabel: "test accuracy", yDomain: m.ceiling ? [0, 1] : [0.95, 1], ...pctAxis })),
      card("Round duration", "includes network transfer on separate nodes", (b) => lineChart(b, { series: S((r, n, c) => ({ name: n, color: c, run: runName(r), pts: committed(r).map((q) => ({ x: q.version, y: q.round_time_s, att: q.round_id, meta: `${q.accepted}/${q.invited} workers` })) })), xLabel: "round", yLabel: "seconds", zeroY: true, yFmt: (x) => x.toFixed(0), tipFmt: (x) => x.toFixed(2) + " s" }))));
    v.append(h("div", { style: "height:16px" }));
    const extra = m.id === "mn_mixed_4w" ? card("Why the mixed run is slower", "samples per worker in the mixed 4-worker split", (b) => hbars(b, D.partitions.mixed_4.sizes.map((n, i) => ({ label: "worker " + i, value: n, color: slot(i) })), (x) => x.toLocaleString(), { col: "samples" })) : card("Participation per attempt", "workers that answered each round", (b) => attemptBars(b, mn));
    v.append(h("div", { class: "grid g2" }, card("Bytes per round", "", (b) => bytesStack(b, mn)), extra));
    v.append(h("div", { style: "height:16px" }));
    v.append(card("Slurm job output", m.slurm, (b) => { b.append(h("pre", { class: "log" }, D.slurm[m.slurm] || "not found")); return null; }, { noTable: true }));
    v.append(h("p", { class: "note" }, h("b", {}, "Caveat: "), "the multi-node runs use four workers and the single-node suite five, and each scenario was run once, so differences of a few hundredths of a percent are noise."));
    return v;
  }

  // ---------- follow-up experiments (experiments_extra.sh) ----------
  const attemptsOf = (r) => r.rows.filter((q) => q.status !== "init");
  const accAt = (r, v) => { const q = committed(r).find((x) => x.version === v); return q ? q.test_acc : null; };
  const firstAt = (r, target) => { let mb = 0; for (const q of r.rows) { mb += (q.bytes_sent || 0) + (q.bytes_recv || 0); if (q.status === "committed" && q.test_acc >= target) return { round: q.version, mb: mb / 1e6, t: q.elapsed_s }; } return null; };
  function extra() {
    const has = (...ns) => ns.every((n) => D.runs[n]);
    const v = h("div", {}, sec("extra", "More experiments", "Four follow-up questions, run after the main suite on one RCE node with the same settings: what a worker crash costs when the data is non-IID, whether 4, 5 or 6 workers changes anything, what more local training per round buys, and how much results move between random seeds."));
    if (!has("fl_classes2_crash", "fl_iid_4w", "fl_iid_e2", "fl_iid_s1")) { v.append(h("p", { class: "note" }, "These runs are not in cluster_data/ yet. Run experiments_extra.sh, copy the results in and rebuild with build_dashboard.py.")); return v; }

    // 1. crashes under non-IID data
    v.append(h("h3", { class: "subhead" }, "1 · A crash under non-IID data"));
    v.append(h("p", { class: "lede" }, "The crash runs on the Failures sheet use IID data, where every worker holds every digit, so losing one barely matters. Here the same crash at round 8 hits two non-IID splits."));
    const crashSet = [["fl_classes2", "2 classes/worker, no crash", 4, false], ["fl_classes2_crash", "2 classes/worker, W2 crashes", 1, false], ["fl_mixed", "mixed, no crash", 0, true], ["fl_mixed_crash", "mixed, W4 crashes", 2, true]];
    v.append(h("div", { class: "grid g2" },
      card("Accuracy per round", "dashed line = the crash at round 8", (b) => lineChart(b, { series: crashSet.map(([n, lab, c, d]) => ({ ...accSeries(lab, slot(c), RUN(n), "round"), dash: d })), xLabel: "round", yLabel: "test accuracy", yDomain: [0.5, 1], marks: [{ x: 8, label: "crash" }], ...pctAxis })),
      card("Final accuracy", "after 30 rounds", (b) => hbars(b, crashSet.map(([n, lab, c]) => ({ label: lab, value: committed(RUN(n)).slice(-1)[0].test_acc, color: slot(c) })), fmtPct, { max: 1, col: "final accuracy" }))));
    v.append(h("p", { class: "note" }, h("b", {}, "Why: "), "worker 2 is the only worker with digits 4 and 5. Once it is gone, no remaining worker can teach the model those digits, so accuracy falls to about 78% (two of ten digits lost) and stays there, although every round still commits. In the mixed split the crashed worker's digits are also on the IID workers, so nothing changes. Surviving a crash at the protocol level is not the same as surviving it at the model level."));

    // 2. number of workers
    v.append(h("h3", { class: "subhead" }, "2 · Number of workers (4, 5, 6)"));
    const W = [["fl_iid_4w", 4, 2], ["fl_iid", 5, 0], ["fl_iid_6w", 6, 3]];
    v.append(card("IID with 4, 5 and 6 workers", "bytes per round grow by one model down and one up per worker; accuracy does not change", () => {
      const rows = W.map(([n, w]) => { const r = RUN(n), a = attemptsOf(r); return [w, fmtPct(accAt(r, 1)), fmtPct(committed(r).slice(-1)[0].test_acc), fmtS(a.reduce((s2, q) => s2 + q.round_time_s, 0) / a.length), (totalBytes(r) / a.length / 1e6).toFixed(2) + " MB"]; });
      return { custom: table(["workers", "accuracy after round 1", "final accuracy (30 rounds)", "mean round time", "traffic per round"], rows) };
    }, { noTable: true }));
    v.append(h("div", { style: "height:16px" }));
    v.append(h("div", { class: "grid g2" },
      card("Accuracy per round", "zoomed to 95-100%", (b) => lineChart(b, { series: W.map(([n, w, c]) => accSeries(w + " workers", slot(c), RUN(n), "round")), xLabel: "round", yLabel: "test accuracy", yDomain: [0.95, 1], ...pctAxis })),
      card("Covering every digit with 4 workers", "3 digits per worker reaches all ten; 2 per worker never sees 8 or 9 (multi-node run)", (b) => lineChart(b, { series: [accSeries("3 classes/worker", slot(0), RUN("fl_classes3_4w"), "round"), ...(D.runs.mn_classes2_4w ? [accSeries("2 classes/worker", slot(1), RUN("mn_classes2_4w"), "round")] : []), { name: "ceiling for 2 classes", color: css("--ink-3"), dash: true, pts: [{ x: 0, y: 0.8017 }, { x: 30, y: 0.8017 }] }], xLabel: "round", yLabel: "test accuracy", yDomain: [0, 1], ...pctAxis }))));
    v.append(h("p", { class: "note" }, h("b", {}, "Reading it: "), "with more workers each shard is smaller, so the first round is a little worse and each round is a little shorter; after a few rounds the curves are indistinguishable. The 5-worker run was made in an earlier job, so compare its round time with care."));

    // 3. local epochs
    v.append(h("h3", { class: "subhead" }, "3 · Local epochs: more computation, less communication"));
    const E = [["fl_iid", "1 local epoch", 0], ["fl_iid_e2", "2 local epochs", 2], ["fl_iid_e5", "5 local epochs", 1]];
    v.append(h("div", { class: "grid g2" },
      card("Accuracy against megabytes sent", "each round costs the same bytes; more local work makes each round count for more", (b) => lineChart(b, { series: E.map(([n, lab, c]) => { let mb = 0; const pts = []; RUN(n).rows.forEach((q) => { mb += (q.bytes_sent || 0) + (q.bytes_recv || 0); if (q.test_acc != null && q.status !== "init") pts.push({ x: mb / 1e6, y: q.test_acc, att: q.round_id }); }); return { name: lab, color: slot(c), run: n, pts }; }), xLabel: "cumulative MB", yLabel: "test accuracy", yDomain: [0.95, 1], xFmt: (x) => x.toFixed(0), ...pctAxis })),
      card("Accuracy against time", "but each round takes longer", (b) => lineChart(b, { series: E.map(([n, lab, c]) => accSeries(lab, slot(c), RUN(n), "time")), xLabel: "elapsed (s)", yLabel: "test accuracy", yDomain: [0.95, 1], xFmt: (x) => x.toFixed(0), ...pctAxis }))));
    v.append(h("div", { style: "height:16px" }));
    v.append(card("Cost of reaching 99%", "15 rounds each (1 epoch: first 15 of 30)", () => {
      const rows = E.map(([n, lab]) => { const r = RUN(n), f = firstAt(r, 0.99), a = attemptsOf(r); return [lab, fmtPct(accAt(r, 1)), f ? f.round : "never", f ? f.mb.toFixed(1) + " MB" : "n/a", f ? fmtS(f.t) : "n/a", fmtS(a.reduce((s2, q) => s2 + q.round_time_s, 0) / a.length), fmtPct(accAt(r, 15))]; });
      return { custom: table(["local epochs", "after round 1", "rounds to 99%", "MB to 99%", "time to 99%", "time per round", "after 15 rounds"], rows) };
    }, { noTable: true }));
    v.append(h("p", { class: "note" }, h("b", {}, "Trade-off: "), "5 local epochs reach 99% with a third of the traffic of 1 epoch, in about the same wall-clock time. That pays off when the network is the bottleneck. With non-IID data, more local epochs let each worker drift further towards its own digits; that combination was not tested."));

    // 4. seeds
    v.append(h("h3", { class: "subhead" }, "4 · Run-to-run variation (seeds 0, 1, 2)"));
    const SEEDS = [["fl_iid", "fl_iid_s1", "fl_iid_s2", "IID", [0, 2, 3]], ["fl_classes2", "fl_classes2_s1", "fl_classes2_s2", "2 classes/worker", [4, 1, 1]]];
    v.append(h("div", { class: "grid g2" },
      card("Every seed, every round", "solid = seed 0 (the run used everywhere else)", (b) => lineChart(b, { series: SEEDS.flatMap(([a, b1, c, lab, col]) => [a, b1, c].map((n, i) => ({ ...accSeries(`${lab} · seed ${i}`, slot(col[0] === 0 ? 0 : 4), RUN(n), "round"), dash: i > 0 }))), xLabel: "round", yLabel: "test accuracy", yDomain: [0.8, 1], labels: false, ...pctAxis })),
      card("Final accuracy over three seeds", "mean ± standard deviation", () => {
        const rows = SEEDS.map(([a, b1, c, lab]) => { const f = [a, b1, c].map((n) => committed(RUN(n)).slice(-1)[0].test_acc), mean = f.reduce((x, y) => x + y) / 3, sd = Math.sqrt(f.reduce((x, y) => x + (y - mean) ** 2, 0) / 2); return [lab, ...f.map(fmtPct), `${(mean * 100).toFixed(2)}% ± ${(sd * 100).toFixed(2)}`]; });
        return { custom: table(["split", "seed 0", "seed 1", "seed 2", "mean ± std. dev."], rows) };
      }, { noTable: true })));
    v.append(h("p", { class: "note" }, h("b", {}, "What it means: "), "on IID data the seed moves final accuracy by about 0.1 points, so gaps that small elsewhere on this dashboard (FL vs centralized, the straggler deadline) are noise. Non-IID training is far less stable: five times the spread, and single rounds can differ by several points."));
    return v;
  }

  function explore() {
    const v = h("div", {}, sec("explore", "Run explorer", "Pick any run to see its exact configuration, every round, the coordinator's event stream and the raw process logs."));
    if (!RUN(STATE.run)) STATE.run = "fl_iid";
    v.append(h("div", { class: "controls" }, h("label", {}, "run ", runSelect(STATE.run, (n) => { STATE.run = n; STATE.logf = "coordinator.log"; render(); })), h("span", { class: "note", style: "margin:0" }, "folder: results/" + STATE.run)));
    v.append(h("p", { class: "lede" }, desc(STATE.run)));
    const r = RUN(STATE.run), L = r.launcher || {};
    v.append(card("Configuration", "launcher.json, or the Slurm settings for the multi-node run", (b) => {
      const cfg = r.launcher && Object.keys(r.launcher).length ? L : { note: "multi-node run: 1 coordinator node + 4 worker nodes, partition iid_4", slurm_job: 118401 };
      b.append(h("pre", { class: "log" }, JSON.stringify(cfg, null, 2))); return null;
    }, { noTable: true }));
    v.append(h("div", { style: "height:16px" }));
    v.append(card("Rounds", "one row per attempt (rounds.csv)", (b) => {
      b.classList.add("tbl-wrap");
      const rows = r.rows.map((q) => [q.round_id, q.version, h("td", { class: q.status === "aborted" ? "bad" : q.status === "committed" ? "ok" : "" }, q.status), q.close_reason, `${q.accepted ?? ""}/${q.invited ?? ""}`, q.rejected, q.test_acc == null ? null : (q.test_acc * 100).toFixed(2) + "%", q.round_time_s, q.elapsed_s, ((q.bytes_sent || 0) + (q.bytes_recv || 0)) / 1e6]);
      rows.forEach((x) => (x[9] = (+x[9]).toFixed(2)));
      b.append(table(["attempt", "version", "status", "closed by", "accepted/invited", "rejected", "test acc", "round s", "elapsed s", "MB"], rows)); return null;
    }, { noTable: true }));
    v.append(h("div", { style: "height:16px" }));
    const files = Object.keys(r.logs);
    if (!files.includes(STATE.logf)) STATE.logf = files[0];
    v.append(card("Process logs", "first and last lines of each log", (b) => {
      b.append(h("div", { class: "controls" }, seg(files.map((f) => [f, f.replace(".log", "")]), STATE.logf, (k) => { STATE.logf = k; render(); })));
      b.append(h("pre", { class: "log" }, r.logs[STATE.logf] || "no logs for this run")); return null;
    }, { noTable: true }));
    return v;
  }

  function notes() {
    const v = h("div", {}, sec("notes", "Method and limits", "How the numbers were produced, and what they do not show."));
    v.append(h("div", { class: "grid g2" },
      h("section", { class: "card" }, h("h3", {}, "Round protocol"), h("ol", { class: "lede" },
        h("li", {}, "Start: increment round_id, write it to the checkpoint, send TRAIN with the global model to every live worker, start the deadline."),
        h("li", {}, "Collect: each UPDATE is validated for protocol version, worker id, round id, invitation, duplicates, sample count, weight size and NaN/inf."),
        h("li", {}, "Close: when all live invited workers replied, or the deadline passes."),
        h("li", {}, "Decide: aggregate with at least min-participation valid updates, otherwise abort and retry the same model."),
        h("li", {}, "Aggregate: w = Σ (nᵢ / Σ n) · wᵢ over accepted updates, then evaluate and checkpoint."))),
      h("section", { class: "card" }, h("h3", {}, "Experiment setup"), h("ul", { class: "lede" },
        h("li", {}, "MNIST, CNN with ~47k parameters, SGD lr 0.05, batch 32, one local epoch per round."),
        h("li", {}, "Every process pinned to one thread. Centralized uses one core; FL workers run in parallel."),
        h("li", {}, "Single-node suite: five workers as local processes on one compute node (loopback TCP)."),
        h("li", {}, "Multi-node: five Slurm jobs, each with the coordinator alone on node01 and four workers on separate nodes."),
        h("li", {}, "Bytes counted at the coordinator including framing; late updates count in the round they arrive in.")))));
    v.append(h("div", { style: "height:16px" }));
    v.append(h("div", { class: "grid g2" },
      h("section", { class: "card" }, h("h3", {}, "Limitations"), h("ul", { class: "lede" },
        h("li", {}, "Three seeds for IID (99.24% ± 0.11) and 2 classes/worker (95.27% ± 0.50); every other experiment ran once, so gaps of about 0.1 points between IID-like runs are within noise."),
        h("li", {}, "Multi-node runs use four workers (the single-node suite used five) and cover one failure case, a worker crash; stragglers, hangs and coordinator restarts were tested on a single node only."),
        h("li", {}, "The 4-worker 2-classes split covers only digits 0 to 7, so its accuracy is capped at 80.2%; compare it with the 5-worker split only with that in mind."),
        h("li", {}, "The coordinator is a single point of failure. It recovers from a checkpoint but is not replicated."),
        h("li", {}, "min-participation is a local check by the only decision-maker, not a consensus protocol."))),
      h("section", { class: "card" }, h("h3", {}, "Privacy"), h("p", { class: "lede" }, "Raw samples never leave a worker, but model updates are a function of the local data and can leak it, for example through gradient inversion or membership inference. FedAvg alone is not a privacy guarantee; secure aggregation or differential privacy would be needed for one."))));
    return v;
  }

  const VIEWS = { overview, central, data: dataTab, comm, strag, fail, minp, multi, extra, explore, notes };
  const DEFAULTS = { ...STATE, mn: "mn_iid_4w_118401", rpRun: "fl_worker_crash", rpAtt: 1, cmpMetric: "acc_round", cmpZoom: "top", cmp: ["fl_iid", "fl_dirichlet", "fl_classes2", "centralized"] };
  Object.assign(STATE, { rpRun: DEFAULTS.rpRun, rpAtt: DEFAULTS.rpAtt, cmpMetric: DEFAULTS.cmpMetric, cmpZoom: DEFAULTS.cmpZoom, cmp: DEFAULTS.cmp.slice() });
  const PERSIST = ["target", "part", "pn", "fail", "run", "bytesRun", "cmpAxis", "mn", "rpRun", "rpAtt", "cmpMetric", "cmpZoom"];

  // ---------- shell ----------
  function writeHash() {
    const p = new URLSearchParams();
    for (const k of PERSIST) if (STATE[k] != null && STATE[k] !== DEFAULTS[k]) p.set(k, STATE[k]);
    if (STATE.cmp.join() !== DEFAULTS.cmp.join()) p.set("cmp", STATE.cmp.join(","));
    const q = p.toString();
    try { history.replaceState(null, "", "#" + STATE.tab + (q ? "?" + q : "")); } catch (e) { /* file:// in some browsers */ }
  }
  function readHash() {
    const [head, q] = location.hash.slice(1).split("?"), [k, arg] = head.split(":");
    if (VIEWS[k]) STATE.tab = k;
    if (k === "multi" && arg && RUN(arg)) STATE.mn = arg;
    if (q) for (const [key, val] of new URLSearchParams(q)) {
      if (key === "cmp") STATE.cmp = val.split(",").filter((n) => n === "centralized" || RUN(n)).slice(0, 5);
      else if (PERSIST.includes(key)) STATE[key] = typeof DEFAULTS[key] === "number" ? +val : val;
    }
  }
  function render() {
    REDRAW = [];
    const main = $("#view"); main.innerHTML = ""; hideTip();
    main.append(VIEWS[STATE.tab]());
    document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === STATE.tab)));
    writeHash();
  }
  function go(tab, patch) { Object.assign(STATE, patch || {}); STATE.tab = tab; render(); scrollTo(0, 0); }
  function buildTabs() {
    const tabs = $("#tabs"); tabs.innerHTML = "";
    TABS.forEach(([k, label], i) => tabs.append(h("button", { role: "tab", "data-tab": k, onclick() { go(k); } }, h("small", {}, "Sheet " + ROMAN[i]), label)));
  }
  function registerTab(key, label, view, beforeKey) {
    const i = TABS.findIndex((x) => x[0] === beforeKey);
    TABS.splice(i < 0 ? TABS.length : i, 0, [key, label]); VIEWS[key] = view;
  }

  // theme: auto (follows the system) -> light -> dark
  const THEMES = ["auto", "light", "dark"];
  let theme = "auto";
  function applyTheme() {
    if (theme === "auto") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", theme);
    const b = $("#theme"); if (b) b.textContent = "theme: " + theme;
  }
  function cycleTheme() {
    theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
    try { localStorage.setItem("fl-theme", theme); } catch (e) { /* ignore */ }
    applyTheme(); contours(); render();
  }

  // contour-line background (decorative)
  function contours() {
    const svg = $("#contours"), W = 1400, H = 900; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
    const cx = [[1100, 220, 1], [220, 700, 0.8], [800, 800, 0.6]];
    cx.forEach(([x, y, k]) => { for (let r = 40; r < 420 * k; r += 38) {
      let d = ""; for (let a = 0; a <= 360; a += 6) { const t = (a * Math.PI) / 180, rr = r * (1 + 0.16 * Math.sin(3 * t + x) + 0.1 * Math.cos(5 * t + y * 0.01)); d += (a ? "L" : "M") + (x + rr * Math.cos(t) * 1.25).toFixed(1) + "," + (y + rr * Math.sin(t)).toFixed(1); }
      s("path", { d: d + "Z", fill: "none", stroke: css("--contour"), "stroke-width": 1.2 }, svg);
    } });
  }

  // keyboard: 1-9,0 jump to a sheet; [ and ] step through sheets
  const hooks = { keys: [] };
  document.addEventListener("keydown", (e) => {
    const t = e.target, tag = t && t.tagName;
    if (e.ctrlKey || e.metaKey || e.altKey || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    for (const f of hooks.keys) if (f(e)) return;
    const i = TABS.findIndex((x) => x[0] === STATE.tab);
    if (e.key === "[" || e.key === "]") go(TABS[(i + (e.key === "]" ? 1 : TABS.length - 1)) % TABS.length][0]);
    else if (/^[0-9]$/.test(e.key)) { const j = e.key === "0" ? 9 : +e.key - 1; if (TABS[j]) go(TABS[j][0]); }
  });

  function start() {
    try { theme = localStorage.getItem("fl-theme") || "auto"; } catch (e) { /* storage blocked */ }
    buildTabs(); readHash(); applyTheme(); contours();
    $("#meta").innerHTML = `${RUNS_NAMES.length} runs · ${D.centralized.rows.length - 1} epochs baseline<br>RCE cluster · Slurm`;
    const tb = $("#theme"); if (tb) tb.addEventListener("click", cycleTheme);
    addEventListener("hashchange", () => { readHash(); render(); });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (theme === "auto") { contours(); render(); } });
    render();
  }
  const FLAPI = { D, h, s, css, slot, esc, fmtPct, fmtMB, fmtS, niceTicks, card, lineChart, hbars, table, tile, sec, legend, seg, showTip, hideTip,
    RUN, RUNS_NAMES, curve, committed, totalBytes, aborted, rejectedN, timeTo, cenRows, nm, LABEL, STATE, DEFAULTS, render, go, registerTab, start,
    runName, accSeries, pctAxis, hooks, FAIL_NOTE, MN, DESC, desc, RUN_GROUPS, runSelect, saveBlob, downloadPng, downloadCsv, slug, attemptBars, bytesStack, worldFaults, TABS };
  window.FL = FLAPI;
})();
