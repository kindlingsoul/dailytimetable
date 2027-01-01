/*
  tracker-summary.js: the Summary page of the Tracker (week / month / your own dates).
  Loaded after tracker.js's helpers exist; tracker.js calls it like this:
      const summary = TrkSummary(context);   // once, with the habits/ledger/goals getters and helpers
      summary.render();                      // redraw the page
      summary.click(act, button);            // handle a Summary button (smode, spick, spickmonth, spickgo, sstep)
      summary.periodRange('week', 0);        // used by the Fitness page
  It only reads what the Tracker already loaded: no Firestore reads of its own.
  To add a new card to the Summary page, add it inside render() below.
*/
window.TrkSummary = function (c) {
  'use strict';
  const { $, esc, pad, toStr, todayStr, addDays, shortDay, isFrozen, isDone, freqOf, weekStartOf, weekMet,
          habitById, shownStreak, streakLabel, dueLabel, goalPercent } = c;
  let habits = [], ledger = [], goals = [], logs = {};
  function sync() { habits = c.habits(); ledger = c.ledger(); goals = c.goals(); logs = c.logs(); }

  // Reads only what is already loaded (habit ticks, ledger, goals): no extra Firestore reads.
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let sumMode = 'week';
  let sumOffset = 0; // 0 = this week/month, -1 = the one before, ...
  let sumCustom = null;              // { start, end } when sumMode === 'custom'
  let spickOpen = false, spickMonth = null, spickStart = null;
  function periodRange(mode, offset) {
    const t = todayStr();
    if (mode === 'custom' && sumCustom) {
      const len = datesIn(sumCustom.start, sumCustom.end).length;
      return { start: addDays(sumCustom.start, offset * len), end: addDays(sumCustom.end, offset * len) };
    }
    if (mode === 'week') {
      const [y, m, d] = t.split('-').map(Number);
      const dow = (new Date(y, m - 1, d).getDay() + 6) % 7; // Monday = 0
      const start = addDays(t, -dow + offset * 7);
      return { start, end: addDays(start, 6) };
    }
    const [y, m] = t.split('-').map(Number);
    const first = new Date(y, m - 1 + offset, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    return { start: toStr(first), end: toStr(last) };
  }
  function datesIn(start, end) { const out = []; for (let d = start; d <= end; d = addDays(d, 1)) out.push(d); return out; }
  // How many ticked days a habit could have in these days. Days before the habit was added and blocked-out days don't count.
  // Every-day habits: each counted day. "N days a week": N for a full week; a part-week is shared out in proportion
  // (rounded to the nearest whole number, at least 1, when the habit was added mid-week).
  function habDays(h, days) { return days.filter(d => !isFrozen(d) && !(h.createdOn && d < h.createdOn)); }
  function habPossible(h, days) {
    const mine = habDays(h, days), f = freqOf(h);
    if (f.kind !== 'perWeek') return mine.length;
    const byWeek = {};
    mine.forEach(d => { const w = weekStartOf(d); byWeek[w] = (byWeek[w] || 0) + 1; });
    let total = 0;
    Object.keys(byWeek).forEach(w => {
      const len = byWeek[w];
      if (len >= 7) { total += f.n; return; }
      const startsMidWeek = h.createdOn && h.createdOn > w && h.createdOn <= addDays(w, 6);
      total += Math.min(len, startsMidWeek ? Math.max(1, Math.round(f.n * len / 7)) : Math.ceil(f.n * len / 7));
    });
    return total;
  }
  function habDoneIn(h, days) { return habDays(h, days).filter(d => isDone(h.id, d)).length; }
  function periodStats(range) {
    const today = todayStr();
    const days = datesIn(range.start, range.end < today ? range.end : today);
    const vis = habits.filter(h => !h.hidden);
    let done = 0, possible = 0;
    vis.forEach(h => { const p = habPossible(h, days); done += Math.min(habDoneIn(h, days), p); possible += p; });
    const inRange = ledger.filter(e => e.date >= range.start && e.date <= range.end);
    const coins = inRange.filter(e => e.amount > 0).reduce((s, e) => s + e.amount, 0);
    const todos = inRange.filter(e => e.kind === 'task').length;
    return { days, done, possible, coins, todos, pct: possible ? Math.round(done / possible * 100) : 0 };
  }
  // Summary: pop-up calendar to choose your own date range (tap the first day, then the last).
  function rangePickerHtml() {
    const today = todayStr();
    const ym = spickMonth || (sumCustom ? sumCustom.end : today).slice(0, 7);
    const [y, m] = ym.split('-').map(Number);
    const first = new Date(y, m - 1, 1), daysIn = new Date(y, m, 0).getDate();
    const lead = (first.getDay() + 6) % 7;
    const monthName = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    const sel = spickStart ? { start: spickStart, end: spickStart } : (sumMode === 'custom' && sumCustom ? sumCustom : null);
    let cells = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(d => `<span class="trk-pick-dow">${d}</span>`).join('');
    for (let i = 0; i < lead; i++) cells += '<span></span>';
    for (let d = 1; d <= daysIn; d++) {
      const ds = `${y}-${pad(m)}-${pad(d)}`;
      const inSel = sel && ds >= sel.start && ds <= sel.end;
      const edge = sel && (ds === sel.start || ds === sel.end);
      const cls = ['trk-pick-day', edge ? 'sel' : (inSel ? 'in' : ''), ds === today ? 'today' : ''].join(' ').trim();
      cells += `<button type="button" class="${cls}" data-act="spickgo" data-date="${ds}" ${ds > today ? 'disabled' : ''}>${d}</button>`;
    }
    const prevYm = toStr(new Date(y, m - 2, 1)).slice(0, 7), nextYm = toStr(new Date(y, m, 1)).slice(0, 7);
    return `<div class="trk-pick" role="dialog" aria-label="Pick dates">
      <div class="trk-pick-head">
        <button type="button" data-act="spickmonth" data-ym="${prevYm}" aria-label="Previous month">&#8249;</button>
        <b>${esc(monthName)}</b>
        <button type="button" data-act="spickmonth" data-ym="${nextYm}" aria-label="Next month" ${nextYm > today.slice(0, 7) ? 'disabled' : ''}>&#8250;</button>
      </div>
      <div class="trk-pick-grid">${cells}</div>
      <p class="trk-note">${spickStart ? `From ${esc(shortDay(spickStart))}. Now tap the last day (or the same day again for just one day).` : 'Tap the first day, then the last day.'}</p>
    </div>`;
  }

  function bestStreakEver(habitId) {
    const keys = Object.keys(logs).sort();
    if (!keys.length) return 0;
    const h = habitById(habitId);
    if (h && freqOf(h).kind === 'perWeek') {
      let best = 0, run = 0;
      for (let wk = weekStartOf(keys[0]); wk <= todayStr(); wk = addDays(wk, 7)) {
        const m = weekMet(h, wk);
        if (m === null) continue;
        if (m) { run++; best = Math.max(best, run); }
        else if (addDays(wk, 6) < todayStr()) run = 0;   // the current week isn't over yet
      }
      return best * 7;
    }
    let best = 0, run = 0;
    for (let d = keys[0]; d <= todayStr(); d = addDays(d, 1)) {
      if (isDone(habitId, d)) { run++; best = Math.max(best, run); }
      else if (!isFrozen(d) && d !== todayStr()) run = 0;
    }
    return best;
  }
  function vsText(now, before, unit) {
    const diff = now - before;
    if (!diff) return `same as last ${unit}`;
    return `${Math.abs(diff)} ${diff > 0 ? 'more' : 'fewer'} than last ${unit}`;
  }

  // ---------- Money card: spent vs budget for the same period (numbers come from js/finance.js: Finance.summary) ----------
  function buildMoneyCard(range, unit) {
    const FN = c.finance ? c.finance() : null;
    const money = (n) => '$' + Number(n).toLocaleString('en-GB', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
    const open = '<button type="button" class="trk-btn-ghost" data-act="page" data-page="4">Open Finance</button>';
    const card = (sub, inner) => `<section class="trk-card"><div class="trk-head"><h3>Money</h3><span class="trk-sub">${esc(sub)}</span></div>${inner}</section>`;
    if (!FN || !FN.summary) return '';
    const m = FN.summary(range.start, range.end);
    if (m.state === 'loading') return card('', '<p class="trk-note">Loading your Finance numbers...</p>');
    if (m.state === 'error') return card('', '<p class="trk-note">Could not load your Finance data. Open the Finance tab and try again.</p>' + open);
    if (m.state === 'setup') return card('', '<p class="trk-note">Finance is not set up yet.</p>' + open);
    const pct = m.budget > 0 ? Math.round(m.spent / m.budget * 100) : (m.spent > 0 ? 100 : 0);
    const warn = pct >= 90;
    const tot = m.cats.reduce((a, x) => a + x[1], 0);
    let acc = 0;
    const grad = m.cats.map(x => { const f = acc / tot * 360; acc += x[1]; return `${x[2]} ${f}deg ${acc / tot * 360}deg`; }).join(',');
    const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const savTip = (m.savList && m.savList.length)
      ? ' data-tip="' + esc(m.savList.map(x => x[1] + ' · ' + Number(x[0].slice(8, 10)) + ' ' + MON[Number(x[0].slice(5, 7)) - 1] + ' · +' + money(x[2])).join('\n')) + '"'
      : '';
    const pie = tot > 0 ? `<div class="mny-pie-wrap"><div class="mny-pie" style="background:conic-gradient(${grad})" role="img" aria-label="Spending by category"><span>spent</span></div>
        <div class="mny-legend">${m.cats.map(x => `<div><span><i style="background:${x[2]}"></i>${esc(x[0])}</span><b>${Math.round(x[1] / tot * 100)}% · ${money(x[1])}</b></div>`).join('')}</div></div>`
      : '<p class="trk-note">No spending recorded in this period.</p>';
    return card('this ' + unit, `
      <div><span class="trk-sub">Spent of budget</span><div class="mny-big">${money(m.spent)} <small>of ${money(m.budget)}</small></div></div>
      <div class="trk-bar"><span style="width:${Math.min(100, pct)}%${warn ? ';background:linear-gradient(90deg,#d9822b,#e0508a)' : ''}"></span></div>
      <div class="fit-sum-grid mny-tiles"><div><b>${money(m.left)}</b><span>left</span></div><div${savTip}><b>${money(m.saved)}</b><span>added to savings</span></div>${m.lump>0?`<div><b>${money(m.lump)}</b><span>🔒 set aside for lump sums</span></div>`:''}</div>
      <span class="trk-sub">Where the money went</span>${pie}${open}`);
  }

  // ---------- Fitness card: Garmin days (from js/tracker-fitness.js, read once, shared with the Fitness tab) ----------
  const FIT_GOAL_WORDS = /(lose|weight|kg|run|walk|step|gym|workout|exercise|yoga|swim|cycl|bike|hike|fit|marathon|5k|10k|sleep|stretch|pilates|strength|muscle)/i;
  const avgOf = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  function buildFitnessCard(now, range, openGoals) {
    const F = c.fitness ? c.fitness() : null;
    if (F) F.ensureLoaded();
    const fd = F ? F.data() : { state: 'idle', days: {}, lastSync: null };
    const move = habits.find(h => h.id === 'move');
    const moveN = move ? Math.min(habDoneIn(move, now.days), habPossible(move, now.days)) : 0;
    const moveP = move ? habPossible(move, now.days) : now.days.length;
    const rows = now.days.map(d => fd.days[d]).filter(Boolean);
    const vals = (k) => rows.map(r => r[k]).filter(v => v != null && v > 0).map(Number);
    const steps = vals('steps'), sleep = vals('sleepHours'), hr = vals('restingHR'), kgs = now.days.map(d => fd.days[d] && fd.days[d].weightKg).filter(v => v > 0);
    const mins = rows.reduce((t, r) => t + (r.workouts || []).reduce((a, w) => a + (w.minutes || 0), 0), 0);
    const nWork = rows.reduce((t, r) => t + (r.workouts || []).length, 0);
    const fmt = (n, dp) => n == null ? '--' : Number(n).toLocaleString('en-GB', { maximumFractionDigits: dp || 0 });
    const hm = (h) => h == null ? '--' : Math.floor(h) + 'h ' + String(Math.round((h % 1) * 60)).padStart(2, '0') + 'm';
    const t = (big, label) => `<div><b>${big}</b><span>${label}</span></div>`;
    const bar = (label, pct, right) => `<div class="trk-sum-goal"><span>${label}</span><div class="trk-bar"><span style="width:${Math.max(0, Math.min(100, pct))}%"></span></div><b>${Math.round(pct)}%</b><em>${right}</em></div>`;

    let body;
    if (fd.state === 'idle' || fd.state === 'loading') body = '<p class="trk-note">Loading your Garmin days...</p>';
    else if (fd.state === 'error') body = '<p class="trk-note">Could not load your Garmin days. Open the Fitness page and press Refresh.</p>';
    else if (!rows.length) body = '<p class="trk-note">No Garmin days in this period yet. Run Sync Garmin on your computer, then press Refresh on the Fitness page.</p>';
    else body = `<div class="fit-sum-grid">
        ${t(`${moveN} of ${moveP}`, 'days you exercised')}
        ${t(fmt(avgOf(steps)), 'steps a day')}
        ${t(hm(avgOf(sleep)), 'sleep a night')}
        ${t(hr.length ? fmt(avgOf(hr)) + ' bpm' : '--', 'resting heart rate')}
        ${t(kgs.length ? fmt(kgs[kgs.length - 1], 1) + ' kg' : '--', 'latest weight')}
        ${t(nWork ? fmt(mins) + ' min' : '--', nWork ? `active · ${nWork} ${nWork === 1 ? 'workout' : 'workouts'}` : 'workouts')}
      </div>`;

    // Goal progress (your goals from the Fitness page, then your Goals-tab goals that sound like fitness)
    const G = fd.goals || {};
    const goalLines = [];
    if (fd.state === 'ready') {
      const stepDays = rows.filter(r => r.steps != null && (G.steps || r.stepGoal));
      if (stepDays.length) {
        // total steps in the period against (daily goal x days that have a Garmin step count)
        const total = stepDays.reduce((x, r) => x + r.steps, 0);
        const target = stepDays.reduce((x, r) => x + (G.steps || r.stepGoal), 0);
        goalLines.push(bar('Step goal', total / target * 100, `${fmt(total)} of ${fmt(target)} steps`));
      }
      if (G.sleepHours && sleep.length) {
        const total = sleep.reduce((x, y) => x + y, 0), target = G.sleepHours * sleep.length;
        goalLines.push(bar(`Sleep goal (${fmt(G.sleepHours, 1)} h)`, total / target * 100, `${fmt(total, 1)} of ${fmt(target, 1)} h`));
      }
      if (G.activeMin) {
        const target = G.activeMin * now.days.length / 7;
        goalLines.push(bar(`Active minutes (${fmt(G.activeMin)} a week)`, target ? mins / target * 100 : 0, `${fmt(mins)} of ${fmt(target)} min`));
      }
      if (G.weightKg && kgs.length) {
        const now_ = kgs[kgs.length - 1], st = G.weightStart;
        const left = Math.abs(now_ - G.weightKg), tot = st != null ? Math.abs(st - G.weightKg) : 0;
        const reached = st != null ? (st > G.weightKg ? now_ <= G.weightKg : now_ >= G.weightKg) : left < 0.1;
        const wpct = reached ? 100 : (tot > 0 ? (1 - left / tot) * 100 : 0);
        goalLines.push(bar(`Weight (${fmt(G.weightKg, 1)} kg)`, wpct, reached ? 'goal reached' : `${fmt(left / G.weightKg * 100, 1)}% ${now_ > G.weightKg ? 'above' : 'below'} goal (${fmt(left, 1)} kg)`));
      }
    }
    if (move && moveP) goalLines.push(bar('Exercise goal (' + esc(move.name) + ')', moveN / moveP * 100, `${moveN} of ${moveP}`));
    openGoals.filter(g => FIT_GOAL_WORDS.test(g.name || '')).slice(0, 4).forEach(g => {
      const due = dueLabel(g);
      goalLines.push(`<div class="trk-sum-goal"><span>${esc(g.name)}</span><div class="trk-bar"><span style="width:${goalPercent(g)}%"></span></div><b>${goalPercent(g)}%</b><em class="${due.late ? 'trk-late' : ''}">${esc(due.text)}</em></div>`);
    });
    const goalsHtml = goalLines.length ? `<div class="fit-sum-goals"><h4>Goal progress</h4>${goalLines.join('')}</div>` : '';

    const synced = fd.lastSync && fd.lastSync.at && F ? esc(F.syncedText()) : 'Not synced yet';
    return `<section class="trk-card"><div class="trk-head"><h3>Fitness</h3><span class="trk-sub">${esc(synced)}</span></div>
        ${body}${goalsHtml}
        <button type="button" class="trk-btn-ghost" data-act="page" data-page="3">Open the Fitness page</button></section>`;
  }


  function render() {
    const el = $('trkSummaryPage'); if (!el) return;
    sync();
    const unit = sumMode === 'custom' ? 'period' : (sumMode === 'week' ? 'week' : 'month');
    const range = periodRange(sumMode, sumOffset);
    const prevRange = periodRange(sumMode, sumOffset - 1);
    const now = periodStats(range);
    // Compare with the same number of days at the start of the last period.
    const prevEnd = addDays(prevRange.start, Math.max(now.days.length - 1, 0));
    const prev = periodStats({ start: prevRange.start, end: prevEnd < prevRange.end ? prevEnd : prevRange.end });
    const today = todayStr();
    const label = sumMode === 'custom'
      ? `${shortDay(range.start)} to ${shortDay(range.end)}`
      : sumMode === 'week'
      ? `${shortDay(range.start).replace('Today', 'Today')} to ${shortDay(range.end)}`
      : new Date(Number(range.start.slice(0, 4)), Number(range.start.slice(5, 7)) - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    const allDays = datesIn(range.start, range.end);
    const short = allDays.length <= 7; // a week or less: day letters and the tick grid

    // Coins each day
    const perDay = allDays.map(d => ledger.filter(e => e.date === d && e.amount > 0).reduce((s, e) => s + e.amount, 0));
    const maxCoins = Math.max(10, ...perDay);
    let bestIdx = -1; perDay.forEach((v, i) => { if (v > 0 && (bestIdx < 0 || v > perDay[bestIdx])) bestIdx = i; });
    const bars = allDays.map((d, i) => {
      const v = perDay[i];
      const h = Math.round(v / maxCoins * 100);
      const cls = d === today ? ' today' : (d > today ? ' future' : '');
      return `<div class="trk-bar-col" title="${esc(shortDay(d))}: ${d > today ? 'coming up' : v + ' coins'}">
        ${i === bestIdx && short ? `<span class="trk-bar-val">${v}</span>` : ''}
        <span class="trk-bar-fill${cls}" style="height:${h}%"></span></div>`;
    }).join('');
    // Labels under the bars: day letters for a week; for longer periods, evenly spaced "1 Dec", "6 Dec"...
    const step = Math.ceil(allDays.length / 5);
    const barLabels = allDays.map((d, i) => {
      const [y, m, dd] = d.split('-').map(Number);
      const txt = short ? ['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(y, m - 1, dd).getDay()]
        : (i % step === 0 ? `${dd} ${MONTHS[m - 1]}` : '');
      return `<span>${txt}</span>`;
    }).join('');

    // Habits grid (week) or days-done bars (month)
    const vis = habits.filter(h => !h.hidden);
    const elapsed = now.days.length;
    let habitRows;
    if (short) {
      habitRows = vis.map(h => {
        const cells = allDays.map(d => {
          const st = d > today ? 'future' : (h.createdOn && d < h.createdOn ? 'free' : isDone(h.id, d) ? 'on' : (isFrozen(d) ? 'frozen' : (freqOf(h).kind === 'perWeek' ? 'free' : 'off')));
          return `<span class="trk-cell ${st}" title="${esc(h.name)}, ${esc(shortDay(d))}: ${st === 'on' ? 'done' : st === 'future' ? 'coming up' : st === 'frozen' ? 'blocked out' : st === 'free' ? 'not counted' : 'not done'}"></span>`;
        }).join('');
        const poss = habPossible(h, now.days);
        const n = Math.min(habDoneIn(h, now.days), poss);
        return `<div class="trk-grid-row trk-hrow"><span class="trk-grid-icon" aria-hidden="true">${esc(h.icon)}</span><span class="trk-grid-name" data-tip="${esc(h.name)}">${esc(h.name)}</span><span class="trk-cells">${cells}</span><b>${n}/${poss}</b></div>`;
      }).join('');
      const dayHead = allDays.map(d => { const [y, m, dd] = d.split('-').map(Number); return `<span>${['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(y, m - 1, dd).getDay()]}</span>`; }).join('');
      habitRows = `<div class="trk-grid-row trk-grid-head trk-hrow"><span class="trk-grid-icon"></span><span class="trk-grid-name"></span><span class="trk-cells">${dayHead}</span><b></b></div>` + habitRows +
        `<div class="trk-legend"><span><i class="trk-cell on"></i>Done</span><span><i class="trk-cell off"></i>Missed</span><span><i class="trk-cell frozen"></i>Blocked out</span><span><i class="trk-cell future"></i>Coming up</span></div>`;
    } else {
      habitRows = vis.map(h => {
        const poss = habPossible(h, now.days);
        const n = Math.min(habDoneIn(h, now.days), poss);
        const pct = poss ? Math.round(n / poss * 100) : 0;
        return `<div class="trk-grid-row"><span class="trk-grid-icon" aria-hidden="true">${esc(h.icon)}</span><span class="trk-grid-name">${esc(h.name)}</span><div class="trk-bar"><span style="width:${pct}%"></span></div><b>${n}/${poss}</b></div>`;
      }).join('');
    }

    // Streaks
    let longestNow = null, bestEver = null, nudge = null;
    vis.forEach(h => {
      const s = shownStreak(h.id, today);
      if (!longestNow || s > longestNow.n) longestNow = { h, n: s };
      const b = bestStreakEver(h.id);
      if (!bestEver || b > bestEver.n) bestEver = { h, n: b };
      const poss = habPossible(h, now.days);
      const c = habDoneIn(h, now.days);
      const ratio = poss ? c / poss : 1;
      if (!nudge || ratio < nudge.r) nudge = { h, n: c, r: ratio };
    });

    // Goals
    const gInRange = goals.filter(g => g.reached && g.reachedOn >= range.start && g.reachedOn <= range.end).length;
    const openGoals = goals.filter(g => !g.reached);
    const goalRows = openGoals.slice(0, 5).map(g => {
      const due = dueLabel(g);
      return `<div class="trk-sum-goal"><span>${esc(g.name)}</span><div class="trk-bar"><span style="width:${goalPercent(g)}%"></span></div><b>${goalPercent(g)}%</b><em class="${due.late ? 'trk-late' : ''}">${esc(due.text)}</em></div>`;
    }).join('');

    const fitnessCardHtml = buildFitnessCard(now, range, openGoals) + buildMoneyCard(range, unit);

    const tile = (title, big, sub) => `<div class="trk-tile"><span class="trk-sub">${title}</span><b>${big}</b><span class="trk-sub">${sub}</span></div>`;
    el.innerHTML = `
      <div class="trk-head"><h2>${sumMode === 'custom' ? 'Your dates' : (sumMode === 'week' ? 'This week' : 'This month')}</h2>
        <div class="trk-toggle" role="group" aria-label="Period">
          <button type="button" data-act="smode" data-mode="week" aria-pressed="${sumMode === 'week'}">Week</button>
          <button type="button" data-act="smode" data-mode="month" aria-pressed="${sumMode === 'month'}">Month</button>
          <button type="button" data-act="spick" aria-pressed="${sumMode === 'custom'}">Pick dates</button>
        </div></div>
      <div class="trk-daynav">
        <button type="button" data-act="sstep" data-step="-1" aria-label="Previous ${unit}">&#8249;</button>
        <button type="button" class="trk-daypick" data-act="spick" aria-expanded="${spickOpen}" title="Pick your own dates">${esc(label)} &#9662;</button>
        <button type="button" data-act="sstep" data-step="1" aria-label="Next ${unit}" ${sumOffset >= 0 ? 'disabled' : ''}>&#8250;</button>
      </div>
      ${spickOpen ? rangePickerHtml() : ''}
      <div class="trk-tiles">
        ${tile('Habits done', now.done, `of ${now.possible} so far · ${vsText(now.done, prev.done, unit)}`)}
        ${tile('Consistency', now.pct + '%', 'Sets her happiness in the game')}
        ${tile('Coins earned', now.coins, bestIdx >= 0 ? `Best day: ${esc(shortDay(allDays[bestIdx]))}, ${perDay[bestIdx]}` : 'No coins yet')}
        ${tile('To-dos done', now.todos, vsText(now.todos, prev.todos, unit))}
      </div>
      <section class="trk-card"><div class="trk-head"><h3>Goals</h3><span class="trk-sub">${gInRange} reached this ${unit} · ${openGoals.length} in progress</span></div>
        ${goalRows || '<p class="trk-note">No goals in progress.</p>'}</section>
      <section class="trk-card"><h3>Coins earned each day</h3>
        <div class="trk-bars${short ? '' : ' month'}">${bars}</div>
        <div class="trk-bar-labels${short ? '' : ' month'}">${barLabels}</div>
        <p class="trk-note">Today's bar is lighter because the day isn't over.</p></section>
      <section class="trk-card"><h3>Habits this ${unit}</h3>${habitRows || '<p class="trk-note">No habits yet.</p>'}</section>
      <section class="trk-card"><h3>Streaks</h3>
        ${longestNow ? `<div class="trk-line"><span>🔥 Longest now: ${esc(longestNow.h.name)}</span><b>${streakLabel(longestNow.h, longestNow.n)}</b></div>` : ''}
        ${bestEver ? `<div class="trk-line"><span>🏆 Best ever: ${esc(bestEver.h.name)}</span><b>${streakLabel(bestEver.h, bestEver.n)}</b></div>` : ''}
        ${nudge ? `<div class="trk-line"><span>💤 Needs a nudge: ${esc(nudge.h.name)}</span><b>${nudge.n} ${nudge.n === 1 ? 'day' : 'days'} this ${unit}</b></div>` : ''}</section>
      ${fitnessCardHtml}`;
  }

  // Buttons on the Summary page (called by tracker.js's click handler)
  function click(act, b) {
    sync();
    if (act === 'smode') { sumMode = b.dataset.mode; sumOffset = 0; spickOpen = false; spickStart = null; }
    else if (act === 'spick') { spickOpen = !spickOpen; spickStart = null; spickMonth = null; }
    else if (act === 'spickmonth') { spickMonth = b.dataset.ym; }
    else if (act === 'spickgo') {
      const d = b.dataset.date;
      if (!spickStart) { spickStart = d; }
      else {
        const a = spickStart < d ? spickStart : d, z = spickStart < d ? d : spickStart;
        sumCustom = { start: a, end: z }; sumMode = 'custom'; sumOffset = 0;
        spickOpen = false; spickStart = null; spickMonth = null;
      }
    }
    else if (act === 'sstep') { sumOffset = Math.min(0, sumOffset + Number(b.dataset.step)); }
    render();
  }

  return { render, click, periodRange };
};
