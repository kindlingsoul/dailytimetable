/*
  tracker-fitness.js: the Fitness page of the Tracker.
  Shows the days that GarminSync (the Python helper on your computer) saved in Firestore at
      users/<uid>/fitness/<YYYY-MM-DD>      and      users/<uid>/fitnessInfo/lastSync
  tracker.js calls it like this:
      const fitness = TrkFitness(context);
      fitness.render();     // redraw the page
      fitness.ensureLoaded();   // reads Firestore ONCE, the first time the Fitness tab is opened
      fitness.click(act);   // the "Refresh" button
      fitness.reset();      // on sign-out
  Goals (steps, sleep, active minutes a week, resting heart rate, weight) are saved at users/<uid>/fitnessInfo/goals.
  Reads: one small query (the last 190 days, so Month view can show 6 months) + two small documents. Nothing is read until you open the tab.
*/
window.TrkFitness = function (c) {
  'use strict';
  const { $, esc, todayStr, addDays, datesIn, col } = c;   // c.onChange (optional) is called after each load, so the Summary card can redraw
  let days = {};            // { 'YYYY-MM-DD': {steps, sleepHours, restingHR, weightKg, workouts[], stepGoal} }
  let lastSync = null;      // { at, days, problems }
  let state = 'idle';       // idle | loading | ready | error
  let errorText = '';
  let goals = {};           // { steps, sleepHours, activeMin (a week), restingHR, weightKg, weightStart }
  let editing = null;       // which goal box is open: 'steps' | 'sleep' | 'active' | 'hr' | 'weight'
  let view = 'day';         // Day | Week | Month switch (applies to every card)
  let weekOff = 0;          // Day view: how many weeks back from this week

  function reset() { days = {}; lastSync = null; state = 'idle'; errorText = ''; goals = {}; editing = null; view = 'day'; weekOff = 0; }

  async function load() {
    state = 'loading'; render();
    try {
      const from = addDays(todayStr(), -189);
      const [snap, info, gdoc] = await Promise.all([
        col('fitness').where(firebase.firestore.FieldPath.documentId(), '>=', from).get(),
        col('fitnessInfo').doc('lastSync').get(),
        col('fitnessInfo').doc('goals').get()
      ]);
      goals = gdoc.exists ? (gdoc.data() || {}) : {};
      days = {};
      snap.docs.forEach(d => { days[d.id] = d.data() || {}; });
      lastSync = info.exists ? info.data() : null;
      state = 'ready';
    } catch (err) {
      console.error(err);
      state = 'error';
      errorText = err && err.code === 'permission-denied'
        ? 'Firestore would not let the app read your fitness days. Check that your rule covers users/{uid}/{document=**}.'
        : 'Could not load your fitness days.';
    }
    render();
    if (c.onChange) c.onChange();
  }
  function ensureLoaded() { if (state === 'idle') load(); }
  // Goal boxes. KEYS: which saved field each card edits.
  const GOAL = {
    steps:  { field: 'steps',      label: 'steps a day',      min: 1000, max: 100000 },
    sleep:  { field: 'sleepHours', label: 'hours a night',    min: 3,    max: 14 },
    active: { field: 'activeMin',  label: 'active minutes a week', min: 10, max: 3000 },
    hr:     { field: 'restingHR',  label: 'resting bpm',      min: 30,   max: 120 },
    weight: { field: 'weightKg',   label: 'kg',               min: 20,   max: 300 }
  };
  async function saveGoals(patch) {
    Object.assign(goals, patch);
    render(); if (c.onChange) c.onChange();
    try { await col('fitnessInfo').doc('goals').set(patch, { merge: true }); }
    catch (err) { console.error(err); alert('Could not save your goal. Check your connection and try again.'); }
  }
  function latestWeight() {
    const ds = Object.keys(days).filter(d => days[d] && days[d].weightKg > 0).sort();
    return ds.length ? Number(days[ds[ds.length - 1]].weightKg) : null;
  }
  function click(act, b) {
    if (act === 'fit-refresh') { if (state !== 'loading') load(); return; }
    const key = b && b.dataset && b.dataset.key;
    if (act === 'fit-view') { view = (b.dataset.view === 'week' || b.dataset.view === 'month') ? b.dataset.view : 'day'; weekOff = 0; editing = null; render(); return; }
    if (act === 'fit-prev') { weekOff = Math.min(weekOff + 1, 26); render(); return; }
    if (act === 'fit-next') { weekOff = Math.max(weekOff - 1, 0); render(); return; }
    if (act === 'fit-goal-achieve') {
      const wNow = latestWeight();
      if (goals.weightKg && goals.weightStart != null) {
        const past = (goals.weightPast || []).slice(); past.unshift({ from: goals.weightStart, to: goals.weightKg, date: todayStr() });
        editing = 'weight'; saveGoals({ weightPast: past, weightKg: null, weightStart: wNow });
      }
      return;
    }
    if (act === 'fit-goal-edit') { editing = key; render(); const i = $('fitGoalInput'); if (i) { i.focus(); i.select(); } }
    else if (act === 'fit-goal-cancel') { editing = null; render(); }
    else if (act === 'fit-goal-clear' && GOAL[key]) {
      const patch = {}; patch[GOAL[key].field] = null; if (key === 'weight') patch.weightStart = null;   // past goals are kept
      editing = null; saveGoals(patch);
    }
    else if (act === 'fit-goal-save' && GOAL[key]) {
      const i = $('fitGoalInput'); const v = i ? parseFloat(String(i.value).replace(',', '.')) : NaN;
      const g = GOAL[key];
      if (!(v >= g.min && v <= g.max)) { if (i) { i.classList.add('bad'); i.title = 'Enter a number between ' + g.min + ' and ' + g.max; } return; }
      const patch = {}; patch[g.field] = v;
      if (key === 'weight') {
        const si = $('fitStartInput'); const sv = si ? parseFloat(String(si.value).replace(',', '.')) : NaN;
        if (!(sv >= 20 && sv <= 300)) { if (si) { si.classList.add('bad'); si.title = 'Enter a number between 20 and 300'; } return; }
        patch.weightStart = sv;
      }
      editing = null; saveGoals(patch);
    }
  }
  // Pressing Enter in a goal box saves it, Escape closes it.
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!t || (t.id !== 'fitGoalInput' && t.id !== 'fitStartInput')) return;
    const key = t.dataset.key;
    if (e.key === 'Enter') { e.preventDefault(); click('fit-goal-save', { dataset: { key } }); }
    else if (e.key === 'Escape') click('fit-goal-cancel', {});
  });


  // ---------- hover / tap-and-hold tooltip: any element with data-tip shows its text ----------
  (function initTip() {
    if (window.__fitTipReady) return; window.__fitTipReady = true;
    const tip = document.createElement('div'); tip.id = 'fitTip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true;
    document.body.appendChild(tip);
    const place = (e) => {
      const w = tip.offsetWidth, h = tip.offsetHeight;
      let x = Math.min(window.innerWidth - w - 8, Math.max(8, e.clientX - w / 2));
      let y = e.clientY - h - 14; if (y < 8) y = e.clientY + 18;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
    };
    const show = (e) => {
      const t = e.target.closest && e.target.closest('[data-tip]');
      if (!t) { tip.hidden = true; return; }
      tip.textContent = t.getAttribute('data-tip'); tip.hidden = false; place(e);
    };
    document.addEventListener('pointermove', show);
    document.addEventListener('pointerdown', show);                       // finger down = show while held
    ['pointerup', 'pointercancel'].forEach(n => document.addEventListener(n, (e) => { if (e.pointerType === 'touch') tip.hidden = true; }));
    document.addEventListener('scroll', () => { tip.hidden = true; }, true);
  })();


  // The little "i" icons: tap to open or close the help text (hover works on a computer).
  (function initInfo() {
    if (window.__trkInfoReady) return; window.__trkInfoReady = true;
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('.trk-info');
      document.querySelectorAll('.trk-info.open').forEach(x => { if (x !== b) x.classList.remove('open'); });
      if (b) b.classList.toggle('open');
    });
  })();

  // Double-tap (touch) or double-click (mouse) on a goal card opens its goal box.
  (function initDoubleTap() {
    if (window.__fitDblReady) return; window.__fitDblReady = true;
    let last = { t: 0, x: 0, y: 0 };
    document.addEventListener('pointerup', (e) => {
      const card = e.target.closest && e.target.closest('[data-goalcard]');
      if (!card || e.target.closest('button, input, a, label')) { last.t = 0; return; }
      const now = Date.now();
      if (now - last.t < 380 && Math.abs(e.clientX - last.x) < 30 && Math.abs(e.clientY - last.y) < 30) {
        last.t = 0;
        if (window.__fitOpenGoal) window.__fitOpenGoal(card.getAttribute('data-goalcard'));
      } else last = { t: now, x: e.clientX, y: e.clientY };
    });
  })();

  window.__fitOpenGoal = (key) => { if (state === 'ready' && GOAL[key]) click('fit-goal-edit', { dataset: { key } }); };


  // ---------- helpers ----------
  const dow = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).getDay(); };   // 0 = Sunday
  const mondayOf = (d) => addDays(d, -((dow(d) + 6) % 7));
  const avg = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  const sum = (arr) => arr.reduce((a, b) => a + b, 0);
  const fmt = (n, dp) => n == null ? '--' : Number(n).toLocaleString('en-GB', { maximumFractionDigits: dp || 0 });
  const short = (d) => ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][dow(d)];
  const hm = (h) => h == null ? '--' : Math.floor(h) + 'h ' + String(Math.round((h % 1) * 60)).padStart(2, '0') + 'm';
  const nice = (t) => String(t || 'other').replace(/_/g, ' ').replace(/^./, s => s.toUpperCase());
  const pad2 = (n) => String(n).padStart(2, '0');
  const isoOf = (dt) => dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  const dateOf = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd); };

  function syncedText() {
    if (!lastSync || !lastSync.at) return 'Not synced yet';
    const t = new Date(lastSync.at);
    if (isNaN(t)) return 'Not synced yet';
    const mins = Math.round((Date.now() - t.getTime()) / 60000);
    const ago = mins < 2 ? 'just now' : mins < 60 ? mins + ' min ago' : mins < 1440 ? Math.round(mins / 60) + ' h ago' : Math.round(mins / 1440) + ' days ago';
    return 'Last synced ' + t.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' (' + ago + ')';
  }

  const niceDay = (d) => dateOf(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const shortDate = (d) => dateOf(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const longDate = (d) => dateOf(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

  // One reading from a saved day. 'min' = workout minutes that day.
  function val(d, key) {
    const r = days[d]; if (!r) return null;
    if (key === 'min') return (r.workouts || []).reduce((t, w) => t + (w.minutes || 0), 0);
    const v = r[key]; if (v == null) return null;
    if ((key === 'weightKg' || key === 'restingHR') && !(v > 0)) return null;
    return Number(v);
  }

  // The periods drawn on the cards, depending on the Day | Week | Month switch. Labels may hold <br> (they are built here, never from saved data).
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const ddmm = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
  function periods(today) {
    const thisMon = mondayOf(today);
    if (view === 'day') {   // the last 7 days, ending today (or 7 days earlier for each arrow press)
      const e = addDays(today, -7 * weekOff);
      return datesIn(addDays(e, -6), e).map(d => ({ label: WD[dow(d)] + '<br>' + ddmm(d), tip: niceDay(d), days: [d], future: false }));
    }
    if (view === 'week') {
      const out = [];
      for (let w = 7; w >= 0; w--) {
        const m = addDays(thisMon, -7 * w);
        out.push({ label: shortDate(m).replace(/ /g, '\u00a0') + '<br>' + m.slice(2, 4), tip: 'Week of ' + shortDate(m), days: datesIn(m, addDays(m, 6)).filter(d => d <= today) });
      }
      return out;
    }
    const t = dateOf(today), out = [];
    for (let k = 5; k >= 0; k--) {
      const s0 = new Date(t.getFullYear(), t.getMonth() - k, 1), e = new Date(s0.getFullYear(), s0.getMonth() + 1, 0);
      const last = isoOf(e) < today ? isoOf(e) : today;
      out.push({ label: s0.toLocaleDateString('en-GB', { month: 'short' }).slice(0, 3) + ' ' + String(s0.getFullYear()).slice(2), tip: s0.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) + (k === 0 ? ' (so far)' : ''), days: datesIn(isoOf(s0), last) });
    }
    return out;
  }
  // average per day (steps, sleep, weight, heart rate) or total (active minutes) for one period
  function agg(p, key) {
    const v = p.days.map(d => val(d, key)).filter(x => x != null);
    if (!v.length) return null;
    return key === 'min' ? sum(p.days.map(d => val(d, 'min') || 0)) : avg(v);
  }

  // bars, one per period. With a goal, a dashed target line crosses the bars at the goal height.
  function barChart(items, goal, dp, goalLabel, unit) {
    const top = Math.max((goal || 0) * 1.1, ...items.map(i => i.v || 0), 1);
    const cols = items.map(i => {
      const p = i.v == null ? 0 : i.v / top;
      const hit = goal && i.v != null && i.v >= goal;
      let tip = i.tip + ': ' + (i.v == null ? 'nothing recorded' : fmt(i.v, dp) + ' ' + unit);
      if (i.v != null && goal) { const df = goal - i.v; tip += ' · ' + (df <= 0 ? 'reached your goal of ' + fmt(goal, dp) : fmt(df, dp) + ' short of your goal of ' + fmt(goal, dp)); }
      return `<div class="fit-col" data-tip="${esc(tip)}"><span class="fit-val">${i.v == null || i.v === 0 ? '' : fmt(i.v, dp)}</span>
        <div class="fit-bar${hit ? ' hit' : ''}${i.v == null ? ' none' : ''}" style="height:calc((100% - 14px) * ${p.toFixed(3)})"></div></div>`;
    }).join('');
    const line = goal ? `<div class="fit-target" style="bottom:calc((100% - 14px) * ${(goal / top).toFixed(3)})"><em>${esc(goalLabel)}</em></div>` : '';
    return `<div class="fit-plot">${line}<div class="fit-bars">${cols}</div></div><div class="fit-days">${items.map(i => `<span class="fit-day">${i.label}</span>`).join('')}</div>`;
  }

  // A sparkle star for a weight goal you reached.
  function sparkle(cx, cy) {
    const p = [];
    for (let k = 0; k < 16; k++) { const a = -Math.PI / 2 + k * Math.PI / 8; const r = k % 4 === 0 ? 10 : k % 2 === 0 ? 5.5 : 1.8; p.push((cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1)); }
    return p.join(' ');
  }

  // A line with one point per period, drawn with plain HTML so the dashed line, labels and dots keep the same size on any screen.
  // With a goal: the gap to the goal is shaded and a dashed target line is drawn. `stars` = weight goals you reached.
  function lineChart(pts, dp, unit, goal, plain, every, nm, stars) {
    const real = pts.filter(p => p.v != null);
    if (!real.length) return '';
    const all = real.map(p => p.v).concat(goal ? [goal] : []);
    let lo = Math.min(...all), hi = Math.max(...all);
    const pad = (hi - lo) * 0.15 || 1; lo -= pad; hi += pad;
    const span = hi - lo, N = pts.length;
    const fx = (i) => (i + 0.5) / N * 100, fy = (v) => (v - lo) / span;
    const at = (frac) => `calc(8px + (100% - 16px) * ${frac.toFixed(3)})`;
    const co = pts.map((p, i) => p.v == null ? null : { x: fx(i), y: 100 - fy(p.v) * 100, i, p }).filter(Boolean);
    const poly = co.map(c => c.x.toFixed(2) + ',' + c.y.toFixed(2)).join(' ');
    const baseY = goal ? 100 - fy(goal) * 100 : 100;
    const area = `${co[0].x.toFixed(2)},${baseY.toFixed(2)} ${poly} ${co[co.length - 1].x.toFixed(2)},${baseY.toFixed(2)}`;
    const avgv = avg(real.map(p => p.v));
    const starAt = new Map();
    (stars || []).forEach(st => { const i = pts.findIndex(p => p.v != null && (p.isos || []).indexOf(st.date) >= 0); if (i >= 0) starAt.set(i, st); });
    const dots = co.map(c => starAt.has(c.i)
      ? `<span class="fit-starpt" style="left:${c.x.toFixed(2)}%;top:${at(c.y / 100)}"><svg viewBox="-12 -12 24 24" width="24" height="24"><polygon points="${sparkle(0, 0)}"/></svg></span>`
      : `<span class="fit-dot" style="left:${c.x.toFixed(2)}%;top:${at(c.y / 100)}"></span>`).join('');
    const hits = pts.map((p, i) => {
      if (p.v == null) return '';
      let t = p.tip + ': ' + fmt(p.v, dp) + ' ' + nm;
      if (starAt.has(i)) { const st = starAt.get(i); t = 'Goal reached on ' + longDate(st.date) + ': ' + fmt(st.from, 1) + ' → ' + fmt(st.to, 1) + ' kg · ' + t; }
      else if (goal) { const gap = p.v - goal; t += Math.abs(gap) < 0.05 ? ' · right on your goal' : ' · ' + fmt(Math.abs(gap), dp) + ' ' + nm + (gap > 0 ? ' above' : ' below') + ' your goal of ' + fmt(goal, dp); }
      else { const prev = pts.slice(0, i).reverse().find(q => q.v != null); if (prev) { const ch = p.v - prev.v; t += ' · ' + (Math.abs(ch) < 0.05 ? 'same as' : fmt(Math.abs(ch), dp) + (ch > 0 ? ' higher than' : ' lower than')) + ' the previous reading'; } }
      return `<div class="fit-hitcol" style="left:${fx(i).toFixed(2)}%;width:${(100 / N).toFixed(2)}%" data-tip="${esc(t)}"></div>`;
    }).join('');
    const ticks = pts.map((p, i) => ((N - 1 - i) % every === 0) ? `<span style="left:${fx(i).toFixed(2)}%">${p.label}</span>` : '').join('');
    return `<div class="fit-plot fit-lineplot">
      ${goal ? `<div class="fit-target" style="bottom:${at(fy(goal))}"><em>Goal ${fmt(goal, dp)}</em></div>` : ''}
      ${plain ? `<div class="fit-target fit-avg" style="bottom:${at(fy(avgv))}"><em>average ${fmt(avgv, dp)}</em></div>` : ''}
      <svg class="fit-lsvg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${plain ? '' : `<polygon class="fit-area${goal ? ' gap' : ''}" points="${area}"/>`}<polyline points="${poly}"/></svg>
      ${dots}${hits}</div><div class="fit-xaxis${view !== 'month' ? ' two' : ''}">${ticks}</div>`;
  }

  // Put each dashed-line label (Goal ..., average ...) where the data does not cross it, and keep bar numbers off the dashed line.
  function placeLabels(root) {
    const hit = (a, b) => a.left < b.right + 1 && a.right > b.left - 1 && a.top < b.bottom + 1 && a.bottom > b.top - 1;
    (root || document).querySelectorAll('.fit-plot').forEach(plot => {
      const ems = [...plot.querySelectorAll('.fit-target em')]; if (!ems.length) return;
      const pr = plot.getBoundingClientRect(); if (!pr.width) return;
      const lineR = [...plot.querySelectorAll('.fit-target')].map(l => l.getBoundingClientRect());
      plot.querySelectorAll('.fit-col').forEach(col => {
        const v = col.querySelector('.fit-val'); if (!v) return; v.style.transform = '';
        if (!v.textContent.trim()) return;
        const g = document.createRange(); g.selectNodeContents(v); const r = g.getBoundingClientRect();
        const cut = lineR.find(l => r.top < l.bottom + 2 && r.bottom > l.top - 2); if (!cut) return;
        const bar = col.querySelector('.fit-bar').getBoundingClientRect();
        const up = (cut.top - 3) - r.bottom, down = (cut.bottom + 3) - r.top;
        const clear = (dy) => !lineR.some(l => r.top + dy < l.bottom + 2 && r.bottom + dy > l.top - 2);
        if (clear(up)) v.style.transform = 'translateY(' + up + 'px)';
        else if (bar.bottom >= r.bottom + down && clear(down)) v.style.transform = 'translateY(' + down + 'px)';
      });
      const obs = [];
      plot.querySelectorAll('.fit-bar:not(.none)').forEach(b => obs.push(b.getBoundingClientRect()));
      plot.querySelectorAll('.fit-val').forEach(v => { if (v.textContent.trim()) { const g = document.createRange(); g.selectNodeContents(v); obs.push(g.getBoundingClientRect()); } });
      const dots = [...plot.querySelectorAll('.fit-dot,.fit-starpt')].map(d => { const r = d.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 }; }).sort((a, b) => a.x - b.x);
      dots.forEach(d => obs.push({ left: d.x - d.r, right: d.x + d.r, top: d.y - d.r, bottom: d.y + d.r }));
      for (let i = 0; i < dots.length - 1; i++) { const a = dots[i], b = dots[i + 1], n = Math.max(1, Math.ceil((b.x - a.x) / 3)); for (let k = 1; k < n; k++) { const x = a.x + (b.x - a.x) * k / n, y = a.y + (b.y - a.y) * k / n; obs.push({ left: x - 1.5, right: x + 1.5, top: y - 1.5, bottom: y + 1.5 }); } }
      const lines = [...plot.querySelectorAll('.fit-target')];
      const setPos = (em, off, v) => { em.style.left = 'auto'; em.style.right = off + 'px'; if (v === 'a') { em.style.top = 'auto'; em.style.bottom = '2px'; } else if (v === 'c') { em.style.top = 'auto'; em.style.bottom = '16px'; } else { em.style.bottom = 'auto'; em.style.top = '2px'; } };
      ems.forEach(em => {
        const others = lines.filter(l => l !== em.parentElement).map(l => { const r = l.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top - 1, bottom: r.top + 2 }; });
        let best = { off: 0, v: 'a' }, bestN = 1e9;
        const W = pr.width, ew = em.offsetWidth || 40;
        outer: for (let k = 0; k <= 12; k++) {
          const off = Math.round((W - ew) * k / 12);
          for (const v of ['a', 'b', 'c']) {
            setPos(em, off, v);
            const r = em.getBoundingClientRect();
            let n = 0; for (const o of obs.concat(others)) if (hit(r, o)) n++;
            if (r.top < pr.top - 2 || r.bottom > pr.bottom + 2) n += 0.5;
            if (n < bestN) { bestN = n; best = { off, v }; }
            if (n === 0) break outer;
          }
        }
        setPos(em, best.off, best.v);
        obs.push(em.getBoundingClientRect());
      });
    });
  }
  let labelObserver = null;
  const rangeTip = (pts, dp, u) => {
    const r = pts.filter(p => p.v != null).map(p => p.v);
    return 'Lowest ' + fmt(Math.min(...r), dp) + u + ' · Highest ' + fmt(Math.max(...r), dp) + u + ' · ' + (view === 'day' ? 'daily, last 7 days' : view === 'week' ? 'weekly average, last 8 weeks' : 'monthly average, last 6 months');
  };

  // The little goal strip at the bottom of a card: shows progress, or the edit box (opened by double-tap).
  function goalStrip(key, progressHtml) {
    const g = GOAL[key], cur = goals[g.field];
    if (editing === key) {
      const buttons = `<button type="button" class="trk-btn-ghost" data-act="fit-goal-save" data-key="${key}">Save</button>
        <button type="button" class="trk-btn-ghost" data-act="fit-goal-cancel" data-key="${key}">Cancel</button>
        ${cur != null ? `<button type="button" class="fit-goal-clear" data-act="fit-goal-clear" data-key="${key}">Remove goal</button>` : ''}`;
      if (key === 'weight') {
        const sv = goals.weightStart != null ? goals.weightStart : latestWeight();
        return `<div class="fit-goal fit-goal-edit"><label>Starting weight (kg)
          <input id="fitStartInput" data-key="weight" type="number" inputmode="decimal" step="any" min="20" max="300" value="${sv != null ? esc(sv) : ''}"></label>
          <label>Goal weight (kg)
          <input id="fitGoalInput" data-key="weight" type="number" inputmode="decimal" step="any" min="${g.min}" max="${g.max}" value="${cur != null ? esc(cur) : ''}"></label>${buttons}</div>`;
      }
      return `<div class="fit-goal fit-goal-edit"><label>My goal (${esc(g.label)})
        <input id="fitGoalInput" data-key="${key}" type="number" inputmode="decimal" step="any" min="${g.min}" max="${g.max}" value="${cur != null ? esc(cur) : ''}"></label>${buttons}</div>`;
    }
    return progressHtml ? `<div class="fit-goal">${progressHtml}</div>` : '';
  }
  const goalBar = (pct, text) => `<div class="fit-goal-prog"><div class="trk-bar"><span style="width:${Math.max(0, Math.min(100, pct))}%"></span></div><span>${esc(text)}</span></div>`;

  function empty(title, sub, text) {
    return `<section class="trk-card trk-fit-card"><div class="trk-head"><h3>${title}</h3><span class="trk-sub">${sub}</span></div>
      <div class="trk-fit-empty"><b>--</b><span>${text}</span></div></section>`;
  }

  function render() {
    const el = $('trkFitnessPage'); if (!el) return;
    const today = todayStr();

    const tip = 'Double-click Sync Garmin.bat on your computer to bring in new days, then press Refresh. The game only sees your habit ticks, never these details.';
    const head = `<div class="trk-head"><h2>Fitness</h2>
        <div class="fit-sync"><span class="trk-pill-gold">${state === 'loading' ? 'Loading...' : esc(syncedText())}</span>
          <button type="button" class="trk-btn-ghost fit-refresh" data-act="fit-refresh" data-tip="${esc(tip)}" aria-label="Refresh. ${esc(tip)}"${state === 'loading' ? ' disabled' : ''}>Refresh</button></div></div>`;

    if (state === 'error') { el.innerHTML = head + `<p class="trk-note fit-err">${esc(errorText)}</p>`; return; }
    if (state !== 'ready') { el.innerHTML = head; return; }

    if (!Object.keys(days).length) {
      el.innerHTML = head + `<p class="trk-note">No Garmin days yet. Run <b>Sync Garmin.bat</b> once (see SETUP GUIDE.txt), then press Refresh.</p>`;
      return;
    }

    const P = periods(today);
    const periodTxt = view === 'day' ? 'last 7 days' : view === 'week' ? 'last 8 weeks' : 'last 6 months';
    const unitWord = view === 'day' ? 'this week' : view === 'week' ? 'This week' : 'This month';
    const seg = `<div class="fit-seg" role="group" aria-label="Show by">${['day', 'week', 'month'].map(v => `<button type="button" data-act="fit-view" data-view="${v}" aria-pressed="${view === v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div>`;
    const endD = addDays(today, -7 * weekOff);
    const nav = view === 'day'
      ? `<div class="fit-nav"><button type="button" data-act="fit-prev" aria-label="Earlier 7 days"${weekOff >= 26 ? ' disabled' : ''}>‹</button><span>${esc(ddmm(addDays(endD, -6)))} to ${esc(ddmm(endD))}${weekOff === 0 ? ' (last 7 days)' : ''}</span><button type="button" data-act="fit-next" aria-label="Later 7 days"${weekOff === 0 ? ' disabled' : ''}>›</button></div>`
      : `<div class="fit-nav"><span class="fit-nav-note">${view === 'week' ? 'Last 8 weeks' : 'Last 6 months'}</span></div>`;
    const switchRow = `<div class="fit-switch">${seg}${nav}</div>`;

    const items = (key) => P.map(p => ({ label: p.label, tip: p.tip, v: p.future ? null : agg(p, key) }));
    const TIPG = 'Double-tap this card to set or change your goal';

    // Top 5 exercises over the period shown
    const byType = {};
    P.forEach(p => p.days.forEach(d => ((days[d] && days[d].workouts) || []).forEach(w => {
      const t = byType[w.type] || (byType[w.type] = { type: w.type, count: 0, minutes: 0, km: 0 });
      t.count++; t.minutes += w.minutes || 0; t.km += w.km || 0;
    })));
    const top = Object.values(byType).sort((a, b) => b.count - a.count || b.minutes - a.minutes).slice(0, 5);
    const topCard = top.length ? `<section class="trk-card trk-fit-card"><div class="trk-head"><h3>Top 5 exercises</h3><span class="trk-sub">${periodTxt}</span></div>
      <ol class="fit-top">${top.map(t => `<li><b>${esc(nice(t.type))}</b><span>${t.count}x · ${t.minutes} min${t.km ? ' · ' + fmt(t.km, 1) + ' km' : ''}</span></li>`).join('')}</ol></section>`
      : empty('Top 5 exercises', periodTxt, 'No workouts recorded in Garmin in this period');

    // Steps: goal is yours, else the one set in Garmin. Day: a week against daily goal x 7. Week / Month: the latest period's daily average.
    const st = items('steps'), stv = st.map(i => i.v).filter(v => v != null);
    const garminGoal = datesIn(addDays(today, -13), today).map(d => days[d] && days[d].stepGoal).filter(Boolean).pop() || null;
    const stepGoal = goals.steps || garminGoal;
    let stepsText = '', stepsPct = 0;
    if (stepGoal && stv.length) {
      if (view === 'day') { const tot = sum(stv); stepsPct = tot / (stepGoal * 7) * 100; stepsText = `${Math.round(stepsPct)}% of your weekly step goal${stepsPct >= 100 ? ' reached' : ''} (${fmt(tot)} of ${fmt(stepGoal * 7)})`; }
      else { const l = stv[stv.length - 1]; stepsPct = l / stepGoal * 100; stepsText = `${unitWord}: ${Math.round(stepsPct)}% of your ${view === 'week' ? 'weekly' : 'monthly'} step goal (${fmt(l)} a day on average)`; }
    }
    const stepsCard = stv.length ? `<section class="trk-card trk-fit-card fit-goalcard" data-goalcard="steps"><div class="trk-head"><h3 data-tip="${TIPG}">Steps</h3><span class="trk-sub">${fmt(avg(stv))} a day on average</span></div>
      ${barChart(st, stepGoal, 0, 'Goal ' + fmt(stepGoal), 'steps')}
      ${goalStrip('steps', stepsText ? goalBar(stepsPct, stepsText) : '')}</section>`
      : empty('Steps', 'a day on average', 'No steps in this period yet');

    // Sleep
    const sl = items('sleepHours'), slv = sl.map(i => i.v).filter(v => v != null), gs = goals.sleepHours;
    let sleepText = '', sleepPct = 0;
    if (gs && slv.length) {
      if (view === 'day') { const t = sum(slv); sleepPct = t / (gs * 7) * 100; sleepText = `${Math.round(sleepPct)}% of your weekly sleep goal${sleepPct >= 100 ? ' reached' : ''} (${fmt(t, 1)} of ${fmt(gs * 7)} h)`; }
      else { const l = slv[slv.length - 1]; sleepPct = l / gs * 100; sleepText = `${unitWord}: ${Math.round(sleepPct)}% of your sleep goal (${fmt(l, 1)} h a night on average)`; }
    }
    const sleepCard = slv.length ? `<section class="trk-card trk-fit-card fit-goalcard" data-goalcard="sleep"><div class="trk-head"><h3 data-tip="${TIPG}">Sleep</h3><span class="trk-sub">${hm(avg(slv))} a night on average</span></div>
      ${barChart(sl, gs || null, 1, gs ? 'Goal ' + fmt(gs, 1) + ' h' : '', 'hours')}
      ${goalStrip('sleep', sleepText ? goalBar(sleepPct, sleepText) : '')}</section>`
      : empty('Sleep', 'a night on average', 'No sleep recorded in this period yet');

    // Active minutes: the goal is per week
    const ac = items('min'), acv = ac.map(i => i.v).filter(v => v != null), ga = goals.activeMin;
    let acLine = null, acLabel = '', acText = '', acPct = 0;
    if (ga) {
      if (view === 'day') { acLine = ga / 7; acLabel = fmt(ga / 7) + ' min a day'; const t = sum(acv); acPct = t / ga * 100; acText = `${Math.round(acPct)}% of your weekly goal${acPct >= 100 ? ' reached' : ''} (${t} of ${ga} min)`; }
      else if (view === 'week') { acLine = ga; acLabel = ga + ' min a week'; const l = ac[ac.length - 1].v || 0; acPct = l / ga * 100; acText = `This week: ${Math.round(acPct)}% of your weekly goal (${l} of ${ga} min)`; }
      else { acLine = ga * 30 / 7; acLabel = fmt(ga * 30 / 7) + ' min a month'; const l = ac[ac.length - 1].v || 0; const tg = ga * P[P.length - 1].days.length / 7; acPct = tg ? l / tg * 100 : 0; acText = `This month so far: ${Math.round(acPct)}% of your monthly goal (${l} of ${fmt(tg)} min)`; }
    }
    const minsTotal = sum(acv);
    const workoutsN = sum(P.map(p => p.days.reduce((t, d) => t + (((days[d] && days[d].workouts) || []).length), 0)));
    const activeCard = `<section class="trk-card trk-fit-card fit-goalcard" data-goalcard="active"><div class="trk-head"><h3 data-tip="${TIPG}">Active minutes</h3><span class="trk-sub">${minsTotal} min ${periodTxt} · ${workoutsN} ${workoutsN === 1 ? 'workout' : 'workouts'}</span></div>
      ${barChart(ac, acLine, 0, acLabel, 'min')}
      ${goalStrip('active', ga ? goalBar(acPct, acText) : '')}</section>`;

    // Resting heart rate and weight: Day view = one point a day this week; Week / Month = the average of each period
    const mk = (key) => view === 'day'
      ? P.map(p => ({ label: p.label, tip: p.tip, v: p.days[0] ? val(p.days[0], key) : null, isos: p.days }))
      : P.map(p => ({ label: p.label, tip: p.tip, v: agg(p, key), isos: p.days }));
    const hrPts = mk('restingHR'), wtPts = mk('weightKg');
    const every = view === 'week' ? 2 : 1;
    const lastReal = (a) => { const r = a.filter(p => p.v != null); return r.length ? r[r.length - 1].v : null; };
    const hrNow = lastReal(hrPts);
    const hrFirst = hrPts.find(p => p.v != null);
    const hrChange = hrNow != null && hrFirst ? hrNow - hrFirst.v : 0;
    const hrNote = Math.abs(hrChange) >= 1
      ? `${Math.abs(Math.round(hrChange))} bpm ${hrChange < 0 ? 'lower' : 'higher'} than the start of this chart${hrChange < 0 ? ' (a lower resting rate usually means better fitness)' : ''}`
      : 'About the same as the start of this chart';
    const hrCard = hrNow != null ? `<section class="trk-card trk-fit-card"><div class="trk-head"><h3>Resting heart rate</h3><span class="trk-sub" data-tip="${esc(rangeTip(hrPts, 0, ' bpm'))}">${fmt(hrNow)} bpm latest</span></div>${lineChart(hrPts, 0, ' bpm', null, true, every, 'bpm', null)}
      <p class="trk-note">${esc(hrNote)}</p></section>`
      : empty('Resting heart rate', 'latest', 'Not recorded in this period');

    const gW = goals.weightKg, wStart = goals.weightStart;
    const wNow = lastReal(wtPts), wLatest = latestWeight();
    const past = goals.weightPast || [];
    let wtProg = '';
    if (gW && wLatest != null) {
      const left = Math.abs(wLatest - gW);
      const tot = wStart != null ? Math.abs(wStart - gW) : 0;
      const reached = wStart != null ? (wStart > gW ? wLatest <= gW : wLatest >= gW) : left < 0.1;
      const pct = reached ? 100 : (tot > 0 ? Math.max(0, (1 - left / tot) * 100) : 0);
      if (reached) {
        wtProg = `<div class="fit-goal-prog"><div class="trk-bar fit-gold"><span style="width:100%"></span></div><span><b class="fit-reached">Goal reached! 🎉</b> ${wStart != null ? fmt(wStart, 1) + ' → ' : ''}${fmt(gW, 1)} kg</span></div>
          <button type="button" class="trk-btn-ghost" data-act="fit-goal-achieve">Mark as achieved</button>`;
      } else if (wStart != null && tot > 0) wtProg = goalBar(pct, `${Math.round(pct)}% of your goal achieved · ${fmt(left, 1)} kg to go`);
      else wtProg = goalBar(0, `${fmt(left, 1)} kg to go`);
    }
    const pastHtml = (past.length && editing === 'weight')
      ? `<details class="fit-past"><summary>Past goals (${past.length})</summary><ul>${past.map(p => `<li>${fmt(p.from, 1)} → ${fmt(p.to, 1)} kg, achieved ${esc(longDate(p.date))}</li>`).join('')}</ul></details>` : '';
    const wtCard = wNow != null ? `<section class="trk-card trk-fit-card fit-goalcard" data-goalcard="weight"><div class="trk-head"><h3 data-tip="${TIPG}">Weight</h3><span class="trk-sub" data-tip="${esc(rangeTip(wtPts, 1, ' kg'))}">${fmt(wNow, 1)} kg latest</span></div>${lineChart(wtPts, 1, ' kg', gW, false, every, 'kg', past)}
      ${goalStrip('weight', wtProg)}${pastHtml}</section>`
      : empty('Weight', 'latest', 'No weigh-ins in this period. Weigh in on a Garmin scale, or add one in Garmin Connect');

    el.innerHTML = head + switchRow + `<div class="trk-fit-grid">${topCard}${activeCard}${stepsCard}${sleepCard}${hrCard}${wtCard}</div>`;
    requestAnimationFrame(() => placeLabels(el));
    if (!labelObserver && window.ResizeObserver) { labelObserver = new ResizeObserver(() => placeLabels(el)); labelObserver.observe(el); }
  }

  function data() { return { state, days, lastSync, goals }; }

  return { render, load, ensureLoaded, click, reset, data, syncedText };
};
