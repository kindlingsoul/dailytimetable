/*
  task-repeats.js — repeating to-dos for the timetable's to-do list.

  Open a to-do's Reschedule panel and press "Repeat…" to choose:
    every day, weekdays, every other day, every week on chosen days,
    every month, or any dates you pick on a calendar.

  All repeats are saved as ONE item, planners/{your id}/data/task-repeats,
  next to your recurring events (no new Firebase rule needed):
    [{ id, text, kind, weekdays, dates, from, until, skip }]

  A repeat's copy is added to a day's list when that day is opened. Each copy
  has its own id (repeatId_date), so it is ticked on its own day and pays its
  own 5 coins. Copies are not saved until you change something on that day,
  so browsing ahead never fills your calendar. Locked days are skipped,
  except dates you picked yourself.
*/
(function () {
  'use strict';

  const KINDS = [
    { id: 'daily', label: 'Every day' },
    { id: 'weekdays', label: 'Weekdays (Mon to Fri)' },
    { id: 'everyOther', label: 'Every other day' },
    { id: 'weekly', label: 'Every week on…' },
    { id: 'monthly', label: 'Every month' },
    { id: 'dates', label: 'Pick dates on a calendar' }
  ];
  const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

  let rules = [];
  let panel = null;      // the open Repeat panel: { idx, kind, weekdays:Set, dates:Set, endKind, until, calY, calM, error }
  let askRemoveIdx = null;
  let unsub = null;

  // ---------- Dates ----------
  function pad(n) { return String(n).padStart(2, '0'); }
  function toStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function parse(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function addDays(s, n) { const d = parse(s); d.setDate(d.getDate() + n); return toStr(d); }
  function daysBetween(a, b) { return Math.round((Date.UTC(...ymd(b)) - Date.UTC(...ymd(a))) / 86400000); }
  function ymd(s) { const [y, m, d] = s.split('-').map(Number); return [y, m - 1, d]; }
  function lastDayOfMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }
  function short(s) { return parse(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  // ---------- Rules (pure, so they can be tested) ----------
  function appliesOn(r, dateStr) {
    if (r.skip && r.skip.includes(dateStr)) return false;
    if (r.kind === 'dates') return (r.dates || []).includes(dateStr) && dateStr !== r.from;
    if (dateStr <= r.from) return false;            // the first day already has the original
    if (r.until && dateStr > r.until) return false;
    const wd = parse(dateStr).getDay();
    switch (r.kind) {
      case 'daily': return true;
      case 'weekdays': return wd >= 1 && wd <= 5;
      case 'everyOther': return daysBetween(r.from, dateStr) % 2 === 0;
      case 'weekly': return (r.weekdays || []).includes(wd);
      case 'monthly': {
        const want = parse(r.from).getDate();
        const d = parse(dateStr);
        return d.getDate() === Math.min(want, lastDayOfMonth(d.getFullYear(), d.getMonth()));
      }
      default: return false;
    }
  }

  // Adds any missing copies to a day's list. Returns true if it added one.
  function apply(dateStr, list) {
    let added = false;
    rules.forEach(r => {
      if (!appliesOn(r, dateStr)) return;
      if (r.kind !== 'dates' && typeof getLockedRangeForDate === 'function' && getLockedRangeForDate(dateStr)) return;
      if (list.some(it => it.repeatId === r.id)) return;
      const copy = { id: `${r.id}_${dateStr}`, text: r.text, done: false, repeatId: r.id };
      if (r.habitLink) copy.habitLink = { habitId: r.habitLink.habitId }; // repeats keep their habit link
      if (r.need > 1) { copy.need = r.need; copy.got = 0; }
      list.push(copy);
      added = true;
    });
    return added;
  }

  function describe(r) {
    const from = short(r.from);
    const end = r.until ? ` until ${short(r.until)}` : '';
    switch (r.kind) {
      case 'daily': return `Every day from ${from}${end}`;
      case 'weekdays': return `Weekdays from ${from}${end}`;
      case 'everyOther': return `Every other day from ${from}${end}`;
      case 'weekly': return `Every ${(r.weekdays || []).map(d => DAY_NAMES[d]).join(', ')}${end}`;
      case 'monthly': return `Every month on the ${parse(r.from).getDate()}${end}`;
      case 'dates': {
        const ds = (r.dates || []).slice().sort();
        return ds.length <= 3 ? 'On ' + ds.map(short).join(', ') : `On ${ds.length} picked dates`;
      }
      default: return '';
    }
  }

  // ---------- Saving ----------
  async function load() {
    try {
      const r = await dbGet('task-repeats');
      rules = (r && r.value) ? JSON.parse(r.value) : [];
    } catch (err) { rules = []; }
  }
  async function save() {
    try { await dbSet('task-repeats', JSON.stringify(rules)); }
    catch (err) { statusMsg.textContent = 'Could not save your repeating to-dos. Please try again.'; }
  }
  // Called by the tracker when a repeating to-do is linked to (or unlinked from) a habit,
  // so that future copies keep the link.
  async function setHabitLink(repeatId, link) {
    const r = rules.find(x => x.id === repeatId);
    if (!r) return;
    r.habitLink = link ? { habitId: link.habitId } : null;
    await save();
  }
  function startLive() {
    if (unsub) unsub();
    unsub = dataCollection().doc('task-repeats').onSnapshot((snap) => {
      if (snap.metadata.hasPendingWrites) return;
      rules = (snap.exists && snap.data().value) ? JSON.parse(snap.data().value) : [];
      if (apply(currentDateStr(), checklist)) renderChecklist();
      renderSettingsList();
    });
    liveUnsubscribers.push(() => { if (unsub) { unsub(); unsub = null; } });
  }

  // ---------- The Repeat panel inside a to-do ----------
  function open(idx) {
    const item = checklist[idx];
    if (!item) return;
    const today = currentDateStr();
    const d = parse(today);
    const existing = item.repeatId ? rules.find(r => r.id === item.repeatId) : null;
    panel = existing ? {
      idx, ruleId: existing.id, kind: existing.kind, weekdays: new Set(existing.weekdays || []),
      dates: new Set(existing.dates || []), endKind: existing.until ? 'date' : 'never', until: existing.until || '',
      calY: d.getFullYear(), calM: d.getMonth(), error: ''
    } : {
      idx, ruleId: null, kind: 'daily', weekdays: new Set([d.getDay()]), dates: new Set(),
      endKind: 'never', until: '', calY: d.getFullYear(), calM: d.getMonth(), error: ''
    };
    askRemoveIdx = null;
    renderChecklist();
  }

  function panelHtml() {
    const p = panel;
    const kindOpts = KINDS.map(k => `<option value="${k.id}" ${k.id === p.kind ? 'selected' : ''}>${k.label}</option>`).join('');
    let extra = '';
    if (p.kind === 'weekly') {
      extra = `<div class="rp-days" role="group" aria-label="Repeat on">${DAY_LETTERS.map((l, i) =>
        `<button type="button" class="rp-day${p.weekdays.has(i) ? ' on' : ''}" data-rp="wd" data-d="${i}" aria-pressed="${p.weekdays.has(i)}" aria-label="${DAY_NAMES[i]}">${l}</button>`).join('')}</div>`;
    } else if (p.kind === 'dates') {
      extra = calendarHtml();
    }
    const endHtml = p.kind === 'dates' ? '' : `
      <div class="rp-row">
        <label>Ends
          <select class="rp-end">
            <option value="never" ${p.endKind === 'never' ? 'selected' : ''}>Never</option>
            <option value="date" ${p.endKind === 'date' ? 'selected' : ''}>On a date</option>
          </select>
        </label>
        ${p.endKind === 'date' ? `<input type="date" class="rp-until" value="${esc(p.until)}" aria-label="Last day">` : ''}
      </div>`;
    return `
      <div class="repeat-panel">
        <div class="rp-row"><label>Repeat <select class="rp-kind">${kindOpts}</select></label></div>
        ${extra}
        ${endHtml}
        <p class="rp-error">${esc(p.error)}</p>
        <div class="rp-actions">
          ${p.ruleId ? '<button type="button" class="secondary" data-rp="stop">Stop repeating</button>' : ''}
          <button type="button" class="secondary" data-rp="cancel">Cancel</button>
          <button type="button" class="stamp" data-rp="save">${p.ruleId ? 'Save changes' : 'Save repeat'}</button>
        </div>
      </div>`;
  }

  function calendarHtml() {
    const p = panel;
    const first = new Date(p.calY, p.calM, 1);
    const lead = first.getDay();
    const count = lastDayOfMonth(p.calY, p.calM);
    const today = currentDateStr();
    let cells = '';
    for (let i = 0; i < lead; i++) cells += '<span></span>';
    for (let d = 1; d <= count; d++) {
      const s = `${p.calY}-${pad(p.calM + 1)}-${pad(d)}`;
      const on = p.dates.has(s);
      const isFrom = s === today;
      cells += `<button type="button" class="rp-cal-day${on ? ' on' : ''}${isFrom ? ' from' : ''}" data-rp="date" data-s="${s}" aria-pressed="${on}" ${isFrom ? 'disabled title="Already on this day"' : ''}>${d}</button>`;
    }
    return `
      <div class="rp-cal">
        <div class="rp-cal-head">
          <button type="button" data-rp="cal" data-step="-1" aria-label="Previous month">&#8249;</button>
          <span>${MONTHS[p.calM]} ${p.calY}</span>
          <button type="button" data-rp="cal" data-step="1" aria-label="Next month">&#8250;</button>
        </div>
        <div class="rp-cal-grid">${DAY_LETTERS.map(l => `<span class="rp-cal-dow">${l}</span>`).join('')}${cells}</div>
        <p class="rp-hint">${p.dates.size ? `${p.dates.size} day${p.dates.size === 1 ? '' : 's'} picked. ` : ''}Tap days to copy this to-do onto them. It stays on today too.</p>
      </div>`;
  }

  async function savePanel() {
    const p = panel;
    const item = checklist[p.idx];
    if (!item) { panel = null; renderChecklist(); return; }
    if (p.kind === 'weekly' && !p.weekdays.size) { p.error = 'Pick at least one day of the week.'; renderChecklist(); return; }
    if (p.kind === 'dates' && !p.dates.size) { p.error = 'Tap at least one day on the calendar.'; renderChecklist(); return; }
    if (p.kind !== 'dates' && p.endKind === 'date' && (!p.until || p.until <= currentDateStr())) { p.error = 'Pick an end date after today.'; renderChecklist(); return; }
    const rule = {
      id: p.ruleId || ('rp' + Date.now().toString(36)),
      text: item.text,
      kind: p.kind,
      weekdays: p.kind === 'weekly' ? Array.from(p.weekdays).sort() : [],
      dates: p.kind === 'dates' ? Array.from(p.dates).sort() : [],
      from: p.ruleId ? (rules.find(r => r.id === p.ruleId) || {}).from || currentDateStr() : currentDateStr(),
      until: (p.kind !== 'dates' && p.endKind === 'date') ? p.until : null,
      skip: p.ruleId ? ((rules.find(r => r.id === p.ruleId) || {}).skip || []) : [],
      habitLink: item.habitLink ? { habitId: item.habitLink.habitId } : null,
      need: item.need > 1 ? item.need : null
    };
    rules = rules.filter(r => r.id !== rule.id).concat([rule]);
    item.repeatId = rule.id;
    if (!item.id) item.id = rule.id + '_' + currentDateStr();
    panel = null;
    renderChecklist();
    await save();
    scheduleAutoSave();
    statusMsg.textContent = `Repeating "${item.text}": ${describe(rule)}.`;
  }

  // ---------- Removing a repeating to-do ----------
  function askRemove(idx) { askRemoveIdx = idx; panel = null; renderChecklist(); }

  async function removeRepeating(idx, mode) {
    const item = checklist[idx];
    askRemoveIdx = null;
    if (!item) { renderChecklist(); return; }
    const date = currentDateStr();
    const r = rules.find(x => x.id === item.repeatId);
    if (r) {
      if (mode === 'day') {
        r.skip = (r.skip || []).concat([date]);
      } else if (date <= r.from || r.kind === 'dates') {
        rules = rules.filter(x => x.id !== r.id);   // stopping on its first day (or a picked-dates repeat) removes it
      } else {
        r.until = addDays(date, -1);
      }
    }
    if (window.Tracker) Tracker.onTaskRemoved(date, item);
    checklist.splice(idx, 1);
    renderChecklist();
    await save();
    scheduleAutoSave();
  }

  async function stopRule(ruleId) {
    rules = rules.filter(r => r.id !== ruleId);
    panel = null;
    renderChecklist();
    renderSettingsList();
    await save();
  }

  // Called at the end of renderChecklist() in index.html: puts the open
  // panel (or the remove question) back under its to-do.
  function afterRender() {
    if (panel) {
      const li = checkList.querySelector(`.check-item[data-idx="${panel.idx}"]`);
      if (li) li.insertAdjacentHTML('beforeend', panelHtml()); else panel = null;
    }
    if (askRemoveIdx !== null) {
      const li = checkList.querySelector(`.check-item[data-idx="${askRemoveIdx}"]`);
      if (li) li.insertAdjacentHTML('beforeend', `
        <div class="repeat-panel rp-ask">
          <span>This to-do repeats. Remove…</span>
          <div class="rp-actions">
            <button type="button" class="secondary" data-rp="rm-cancel">Cancel</button>
            <button type="button" class="secondary" data-rp="rm-day">Just this day</button>
            <button type="button" class="stamp" data-rp="rm-stop">Stop repeating</button>
          </div>
        </div>`);
      else askRemoveIdx = null;
    }
  }

  function onListClick(e) {
    const openBtn = e.target.closest('.repeat-open');
    if (openBtn) { open(Number(openBtn.dataset.idx)); return; }
    const b = e.target.closest('[data-rp]');
    if (!b) return;
    e.stopPropagation();
    const a = b.dataset.rp;
    if (a === 'cancel') { panel = null; renderChecklist(); }
    else if (a === 'save') savePanel();
    else if (a === 'stop') { const id = panel.ruleId; const idx = panel.idx; panel = null; askRemoveIdx = null; if (checklist[idx]) delete checklist[idx].repeatId; stopRule(id); scheduleAutoSave(); }
    else if (a === 'wd') { const d = Number(b.dataset.d); panel.weekdays.has(d) ? panel.weekdays.delete(d) : panel.weekdays.add(d); panel.error = ''; renderChecklist(); }
    else if (a === 'date') { const s = b.dataset.s; panel.dates.has(s) ? panel.dates.delete(s) : panel.dates.add(s); panel.error = ''; renderChecklist(); }
    else if (a === 'cal') {
      panel.calM += Number(b.dataset.step);
      if (panel.calM < 0) { panel.calM = 11; panel.calY--; }
      if (panel.calM > 11) { panel.calM = 0; panel.calY++; }
      renderChecklist();
    }
    else if (a === 'rm-cancel') { askRemoveIdx = null; renderChecklist(); }
    else if (a === 'rm-day') removeRepeating(askRemoveIdx, 'day');
    else if (a === 'rm-stop') removeRepeating(askRemoveIdx, 'stop');
  }
  function onListChange(e) {
    if (!panel) return;
    const t = e.target;
    if (t.classList.contains('rp-kind')) { panel.kind = t.value; panel.error = ''; renderChecklist(); }
    else if (t.classList.contains('rp-end')) { panel.endKind = t.value; renderChecklist(); }
    else if (t.classList.contains('rp-until')) { panel.until = t.value; }
  }

  // ---------- Settings > Repeating to-dos ----------
  function renderSettingsList() {
    const ul = document.getElementById('repeatManageList');
    if (!ul) return;
    if (!rules.length) { ul.innerHTML = '<li class="settings-hint">No repeating to-dos yet. Open a to-do\'s Reschedule panel and press Repeat.</li>'; return; }
    ul.innerHTML = rules.map(r => `
      <li class="repeat-manage-item">
        <div><b>${esc(r.text)}</b><br><span class="settings-hint">${esc(describe(r))}</span></div>
        <button type="button" class="secondary" data-stop-rule="${esc(r.id)}">Stop</button>
      </li>`).join('');
  }

  function wire() {
    if (typeof checkList === 'undefined' || checkList.dataset.repeatsWired) return;
    checkList.dataset.repeatsWired = '1';
    // Capture phase, so the panel's own buttons never reach the list's usual click handler.
    checkList.addEventListener('click', onListClick, true);
    checkList.addEventListener('change', onListChange);
    const openBtn = document.getElementById('openRepeatMenuBtn');
    if (openBtn) openBtn.addEventListener('click', () => { renderSettingsList(); showSettingsView('settingsRepeatView'); });
    const back = document.getElementById('backFromRepeatBtn');
    if (back) back.addEventListener('click', () => showSettingsView('settingsMainView'));
    const ul = document.getElementById('repeatManageList');
    if (ul) ul.addEventListener('click', (e) => { const b = e.target.closest('[data-stop-rule]'); if (b) stopRule(b.dataset.stopRule); });
  }
  wire();

  window.TaskRepeats = {
    load, startLive, apply, open, askRemove, afterRender, setHabitLink,
    _test: { setRules: (r) => { rules = r; }, appliesOn, describe }
  };
})();
