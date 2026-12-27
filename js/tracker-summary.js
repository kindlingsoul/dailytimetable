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
        return `<div class="trk-grid-row"><span class="trk-grid-icon" aria-hidden="true">${esc(h.icon)}</span><span class="trk-grid-name">${esc(h.name)}</span><span class="trk-cells">${cells}</span><b>${n}/${poss}</b></div>`;
      }).join('');
      const dayHead = allDays.map(d => { const [y, m, dd] = d.split('-').map(Number); return `<span>${['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(y, m - 1, dd).getDay()]}</span>`; }).join('');
      habitRows = `<div class="trk-grid-row trk-grid-head"><span class="trk-grid-icon"></span><span class="trk-grid-name"></span><span class="trk-cells">${dayHead}</span><b></b></div>` + habitRows +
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

    // Fitness: from the Move habit for now; Garmin adds the rest in January.
    const move = habits.find(h => h.id === 'move');
    const moveDays = move ? now.days.filter(d => isDone('move', d)).length : 0;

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
      <section class="trk-card trk-fit"><div class="trk-head"><h3>Fitness</h3><span class="trk-pill-gold">Garmin, January</span></div>
        <div class="trk-fit-row"><div><b>${moveDays} of ${elapsed}</b><span>days you exercised</span></div><div><b class="dim">-- min</b><span>active</span></div><div><b class="dim">-- h</b><span>sleep a night</span></div></div>
        <p class="trk-note">"Days you exercised" counts the days you ticked Move. Steps, sleep, heart rate and weight arrive with your watch in January.</p>
        <button type="button" class="trk-btn-ghost" data-act="page" data-page="3">Open the Fitness page</button></section>`;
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
