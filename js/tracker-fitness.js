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
  Reads: one small query (the last 60 days) + one document. Nothing is read until you open the tab.
*/
window.TrkFitness = function (c) {
  'use strict';
  const { $, esc, todayStr, addDays, datesIn, col } = c;
  let days = {};            // { 'YYYY-MM-DD': {steps, sleepHours, restingHR, weightKg, workouts[], stepGoal} }
  let lastSync = null;      // { at, days, problems }
  let state = 'idle';       // idle | loading | ready | error
  let errorText = '';

  function reset() { days = {}; lastSync = null; state = 'idle'; errorText = ''; }

  async function load() {
    state = 'loading'; render();
    try {
      const from = addDays(todayStr(), -59);
      const [snap, info] = await Promise.all([
        col('fitness').where(firebase.firestore.FieldPath.documentId(), '>=', from).get(),
        col('fitnessInfo').doc('lastSync').get()
      ]);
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
  }
  function ensureLoaded() { if (state === 'idle') load(); }
  function click(act) { if (act === 'fit-refresh' && state !== 'loading') load(); }

  // ---------- helpers ----------
  const dow = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).getDay(); };   // 0 = Sunday
  const mondayOf = (d) => addDays(d, -((dow(d) + 6) % 7));
  const avg = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  const fmt = (n, dp) => n == null ? '--' : Number(n).toLocaleString('en-GB', { maximumFractionDigits: dp || 0 });
  const short = (d) => ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][dow(d)];
  const hm = (h) => h == null ? '--' : Math.floor(h) + 'h ' + String(Math.round((h % 1) * 60)).padStart(2, '0') + 'm';
  const nice = (t) => String(t || 'other').replace(/_/g, ' ').replace(/^./, s => s.toUpperCase());

  function syncedText() {
    if (!lastSync || !lastSync.at) return 'Not synced yet';
    const t = new Date(lastSync.at);
    if (isNaN(t)) return 'Not synced yet';
    const mins = Math.round((Date.now() - t.getTime()) / 60000);
    const ago = mins < 2 ? 'just now' : mins < 60 ? mins + ' min ago' : mins < 1440 ? Math.round(mins / 60) + ' h ago' : Math.round(mins / 1440) + ' days ago';
    return 'Last synced ' + t.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' (' + ago + ')';
  }

  // a row of little bars, one per day
  function bars(dates, key, goal, unit, dp) {
    const vals = dates.map(d => (days[d] && days[d][key] != null) ? Number(days[d][key]) : null);
    const top = Math.max(goal || 0, ...vals.map(v => v || 0), 1);
    const cols = dates.map((d, i) => {
      const v = vals[i];
      const h = v == null ? 0 : Math.max(4, Math.round(v / top * 100));
      const hit = goal && v != null && v >= goal;
      return `<div class="fit-col"><span class="fit-val">${v == null ? '' : fmt(v, dp)}</span>
        <div class="fit-bar${hit ? ' hit' : ''}${v == null ? ' none' : ''}" style="height:${h}%"></div><span class="fit-day">${short(d)}</span></div>`;
    }).join('');
    return `<div class="fit-bars">${cols}</div>`;
  }

  // 8 weekly averages as a small line (SVG)
  function trend(key, dp, unit) {
    const thisMon = mondayOf(todayStr());
    const pts = [];
    for (let w = 7; w >= 0; w--) {
      const mon = addDays(thisMon, -7 * w);
      const vals = datesIn(mon, addDays(mon, 6)).map(d => days[d] && days[d][key]).filter(v => v != null && v > 0).map(Number);
      pts.push({ mon, v: avg(vals) });
    }
    const real = pts.filter(p => p.v != null);
    if (!real.length) return { html: '', latest: null };
    const lo = Math.min(...real.map(p => p.v)), hi = Math.max(...real.map(p => p.v));
    const span = (hi - lo) || 1;
    const X = (i) => 10 + i * (220 / 7), Y = (v) => 50 - ((v - lo) / span) * 40;
    const line = pts.map((p, i) => p.v == null ? null : `${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).filter(Boolean).join(' ');
    const dots = pts.map((p, i) => p.v == null ? '' : `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="3"/>`).join('');
    const latest = real[real.length - 1].v;
    return {
      latest,
      html: `<svg class="fit-line" viewBox="0 0 240 60" role="img" aria-label="Weekly average, last 8 weeks"><polyline points="${line}"/>${dots}</svg>
             <div class="fit-range"><span>${fmt(lo, dp)}${unit} low</span><span>8 weeks</span><span>${fmt(hi, dp)}${unit} high</span></div>`
    };
  }

  function empty(title, sub, text) {
    return `<section class="trk-card trk-fit-card"><div class="trk-head"><h3>${title}</h3><span class="trk-sub">${sub}</span></div>
      <div class="trk-fit-empty"><b>--</b><span>${text}</span></div></section>`;
  }

  function render() {
    const el = $('trkFitnessPage'); if (!el) return;
    const today = todayStr();
    const last7 = datesIn(addDays(today, -6), today);
    const last30dates = datesIn(addDays(today, -29), today);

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

    // Top 5 exercises, last 30 days
    const byType = {};
    last30dates.forEach(d => ((days[d] && days[d].workouts) || []).forEach(w => {
      const t = byType[w.type] || (byType[w.type] = { type: w.type, count: 0, minutes: 0, km: 0 });
      t.count++; t.minutes += w.minutes || 0; t.km += w.km || 0;
    }));
    const top = Object.values(byType).sort((a, b) => b.count - a.count || b.minutes - a.minutes).slice(0, 5);
    const topCard = top.length ? `<section class="trk-card trk-fit-card"><div class="trk-head"><h3>Top 5 exercises</h3><span class="trk-sub">last 30 days</span></div>
      <ol class="fit-top">${top.map(t => `<li><b>${esc(nice(t.type))}</b><span>${t.count}x · ${t.minutes} min${t.km ? ' · ' + fmt(t.km, 1) + ' km' : ''}</span></li>`).join('')}</ol></section>`
      : empty('Top 5 exercises', 'last 30 days', 'No workouts recorded in Garmin in the last 30 days');

    // Steps
    const stepVals = last7.map(d => days[d] && days[d].steps).filter(v => v != null);
    const goalDay = last7.map(d => days[d] && days[d].stepGoal).filter(Boolean).pop() || null;
    const stepsCard = stepVals.length ? `<section class="trk-card trk-fit-card"><div class="trk-head"><h3>Steps</h3><span class="trk-sub">${fmt(avg(stepVals))} a day on average</span></div>
      ${bars(last7, 'steps', goalDay, '', 0)}${goalDay ? `<p class="trk-note">Gold bar = reached your goal of ${fmt(goalDay)}.</p>` : ''}</section>`
      : empty('Steps', 'a day on average', 'No steps in the last 7 days');

    // Sleep
    const sleepVals = last7.map(d => days[d] && days[d].sleepHours).filter(v => v != null);
    const sleepCard = sleepVals.length ? `<section class="trk-card trk-fit-card"><div class="trk-head"><h3>Sleep</h3><span class="trk-sub">${hm(avg(sleepVals))} a night on average</span></div>
      ${bars(last7, 'sleepHours', null, 'h', 1)}</section>` : empty('Sleep', 'a night on average', 'No sleep recorded in the last 7 days');

    // Resting heart rate and weight
    const hr = trend('restingHR', 0, ' bpm');
    const hrCard = hr.latest != null ? `<section class="trk-card trk-fit-card"><div class="trk-head"><h3>Resting heart rate</h3><span class="trk-sub">${fmt(hr.latest)} bpm this week</span></div>${hr.html}</section>`
      : empty('Resting heart rate', 'weekly average', 'Not recorded yet');
    const wt = trend('weightKg', 1, ' kg');
    const wtCard = wt.latest != null ? `<section class="trk-card trk-fit-card"><div class="trk-head"><h3>Weight</h3><span class="trk-sub">${fmt(wt.latest, 1)} kg latest weekly average</span></div>${wt.html}</section>`
      : empty('Weight', 'weekly average', 'No weigh-ins yet. Weigh in on a Garmin scale, or add one in Garmin Connect');

    el.innerHTML = head + `<div class="trk-fit-grid">${topCard}${stepsCard}${sleepCard}${hrCard}${wtCard}</div>`;
  }

  return { render, load, ensureLoaded, click, reset };
};
