/* Dashboard self-test. Open tests/selftest.html in a browser (takes about 15 seconds).
   It drives the real page with synthetic mouse and keyboard events: tab keys, legend toggle, drag-to-zoom,
   click-to-replay, replay controls and playback, URL state, theme, CSV and PNG export, every tab rendering.
   Headless:  google-chrome --headless=new --virtual-time-budget=60000 --dump-dom tests/selftest.html | grep -o '"PASS' | wc -l   (expect 25) */
(async () => {
  const R = {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ok = (k, v, d) => { R[k] = (v ? "PASS" : "FAIL") + (d !== undefined ? " " + d : ""); };
  const blobs = []; URL.createObjectURL = (b) => { blobs.push(b); return "blob:test"; };
  const ev = (el, type, x, y, extra = {}) => el.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, ...extra }));
  const plot = () => [...document.querySelectorAll("svg.chart rect")].find((r) => r.style.cursor === "crosshair");
  const center = (el, fx = 0.5) => { const b = el.getBoundingClientRect(); return [b.left + b.width * fx, b.top + b.height / 2]; };
  try {
    FL.start(); await sleep(100);
    ok("tabs", FL.TABS.length === 12, FL.TABS.map((t) => t[0]).join(","));
    // --- keyboard: digits and brackets
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "3" })); ok("key 3 -> data tab", FL.STATE.tab === "data", FL.STATE.tab);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "]" })); ok("key ] -> next tab", FL.STATE.tab === "comm", FL.STATE.tab);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "[" })); ok("key [ -> previous tab", FL.STATE.tab === "data");
    // --- compare tab: legend toggle
    FL.go("compare"); await sleep(50);
    const paths0 = document.querySelectorAll("svg.chart path[stroke-width='2']").length;
    const tog = document.querySelector(".legend .tog"); tog.click(); await sleep(50);
    const paths1 = document.querySelectorAll("svg.chart path[stroke-width='2']").length;
    ok("legend click hides a series", paths1 === paths0 - 1 && document.querySelector(".legend .off"), `${paths0} -> ${paths1}`);
    document.querySelector(".legend .off").click(); await sleep(50);
    ok("legend click shows it again", document.querySelectorAll("svg.chart path[stroke-width='2']").length === paths0);
    // --- drag to zoom + reset
    let r = plot(), [x1, y1] = center(r, 0.2), [x2] = center(r, 0.5);
    ev(r, "mousedown", x1, y1); ev(r, "mousemove", x1 + 30, y1); ev(r, "mousemove", x2, y1); ev(r, "mouseup", x2, y1); await sleep(50);
    ok("drag zooms and shows reset", !!document.querySelector("button.reset"));
    const labs = [...document.querySelectorAll("svg.chart .axis text")].map((t) => t.textContent);
    ok("x axis narrowed after zoom", labs.some((t) => /^\d+$/.test(t)) && !labs.includes("30"), labs.join(" "));
    document.querySelector("button.reset").click(); await sleep(50);
    ok("reset zoom", !document.querySelector("button.reset"));
    // --- click a point -> replay
    r = plot(); [x1, y1] = center(r, 0.45); ev(r, "mousedown", x1, y1); ev(r, "mouseup", x1, y1); await sleep(100);
    ok("click chart point opens the replay", FL.STATE.tab === "replay" && !!FL.STATE.rpRun && FL.STATE.rpAtt > 0, `${FL.STATE.rpRun} attempt ${FL.STATE.rpAtt}`);
    ok("url records the replay state", /^#replay\?/.test(location.hash) && location.hash.includes("rpRun="), location.hash);
    // --- replay controls
    FL.go("replay", { rpRun: "fl_worker_crash", rpAtt: 7 }); await sleep(100);
    const label0 = document.querySelector(".rp-lab").textContent;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" })); await sleep(50);
    ok("arrow right steps one attempt", document.querySelector(".rp-lab").textContent !== label0, label0 + " -> " + document.querySelector(".rp-lab").textContent);
    const a0 = FL.STATE.rpAtt;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: " " })); await sleep(120);
    ok("space starts playing", /pause/.test(document.querySelector(".rp-bar .big:nth-child(3)").textContent));
    await sleep(9000);
    ok("playback advances through attempts", FL.STATE.rpAtt > a0, `${a0} -> ${FL.STATE.rpAtt}`);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: " " })); await sleep(100);
    ok("space pauses", /play/.test(document.querySelector(".rp-bar .big:nth-child(3)").textContent));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "End" })); await sleep(50);
    ok("End jumps to the last attempt", FL.STATE.rpAtt === 20, "att " + FL.STATE.rpAtt);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Home" })); await sleep(50);
    ok("Home jumps to the first attempt", FL.STATE.rpAtt === 1);
    // worker cards: crash run attempt 9 shows worker 2 dead
    FL.go("replay", { rpRun: "fl_worker_crash", rpAtt: 9 }); await sleep(100);
    const chips = [...document.querySelectorAll("svg.scene text")].map((t) => t.textContent);
    ok("crash replay shows a dead worker and 4 answers", chips.some((t) => /dead/.test(t)) && chips.filter((t) => t === "answered").length === 4);
    // --- URL state round trip
    location.hash = "#fail?fail=fl_quorum_lost"; await sleep(100);
    ok("hash change restores state", FL.STATE.tab === "fail" && FL.STATE.fail === "fl_quorum_lost");
    FL.go("multi", { mn: "mn_mixed_4w" }); ok("url keeps the multi-node scenario", location.hash.includes("mn=mn_mixed_4w"), location.hash);
    // --- theme
    const tb = document.querySelector("#theme"); tb.click(); const t1 = document.documentElement.getAttribute("data-theme");
    tb.click(); const t2 = document.documentElement.getAttribute("data-theme"); tb.click();
    ok("theme cycles light -> dark -> auto", t1 === "light" && t2 === "dark" && !document.documentElement.hasAttribute("data-theme"), `${t1},${t2}`);
    // --- exports
    FL.go("overview"); FL.go("central"); await sleep(100);
    const csv = [...document.querySelectorAll(".card .tools button")].find((b) => b.textContent === "csv"); csv.click(); await sleep(100);
    const text = blobs.length ? await blobs[blobs.length - 1].text() : "";
    ok("csv export has a header and rows", /round \/ epoch,/.test(text.split("\n")[0]) && text.split("\n").length > 10, text.split("\n")[0].slice(0, 70));
    const n0 = blobs.length; [...document.querySelectorAll(".card .tools button")].find((b) => b.textContent === "png").click(); for (let i = 0; i < 60 && blobs.length === n0; i++) await sleep(100);
    ok("png export produces an image", blobs.length > n0 && blobs[blobs.length - 1].type === "image/png" && blobs[blobs.length - 1].size > 2000, blobs.length > n0 ? blobs[blobs.length - 1].type + " " + blobs[blobs.length - 1].size + " B" : "no blob");
    // --- heatmap click jumps to replay
    FL.go("fail", { fail: "fl_worker_crash" }); await sleep(100);
    const hit = [...document.querySelectorAll("svg.chart rect")].find((q) => q.style.cursor === "pointer"); ev(hit, "click", 0, 0); await sleep(100);
    ok("heatmap column opens that attempt", FL.STATE.tab === "replay" && FL.STATE.rpRun === "fl_worker_crash", `att ${FL.STATE.rpAtt}`);
    // --- every tab renders without throwing
    const errs = []; for (const [k] of FL.TABS) { try { FL.go(k); await sleep(20); if (!document.querySelector("#view h2")) errs.push(k + ": no heading"); } catch (e) { errs.push(k + ": " + e.message); } }
    ok("all 12 tabs render", errs.length === 0, errs.join("; "));
  } catch (e) { R.CRASH = e.message + " @ " + (e.stack || "").split("\n")[1]; }
  const failed = Object.entries(R).filter(([, v]) => !/^PASS/.test(v)).length;
  document.body.style.cssText = "font:14px monospace;padding:20px;background:#fff;color:#000";
  document.body.innerHTML = "<h2>" + (failed ? failed + " FAILED" : "all " + Object.keys(R).length + " checks passed") + "</h2><pre id='result'>" + JSON.stringify(R, null, 1) + "</pre>";
})();
