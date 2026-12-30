/* ============================================================
   BACKGROUND SHADES  (js/shades.js)
   Soft see-through colour behind your blocks, e.g. "Work 9-6".
   Drawn in the Day view and the Week view. Never part of the
   clash check, never part of any day's saved plan.

   Saved as ONE Firestore doc: planners/{uid}/data/shades
   (same {value: JSON-string} shape as categories etc.)

   This file hooks into timetable.js WITHOUT editing it: it wraps
   renderEvents(), renderWeekView() and init() once, at load.
   Must load AFTER js/timetable.js.
   ============================================================ */
(function () {
  'use strict';
  if (typeof renderEvents !== 'function' || typeof renderWeekView !== 'function') return;

  const PRESETS = ['#f4a6c0', '#e8799f', '#f2c96b', '#c99a2e', '#f7c9b0', '#cdb4e6', '#a8d5c2'];
  const DN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const LONG_PRESS_MS = 500;

  let shades = []; // {id,label,start,end (minutes),days[0=Mon..6],once('YYYY-MM-DD'|null),color,strength,skips{date:true},over{date:{start,end}}}

  /* ---------- small helpers ---------- */
  const p2 = n => String(n).padStart(2, '0');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toTime = m => m >= 1440 ? '23:59' : p2(Math.floor(m / 60)) + ':' + p2(m % 60);
  const fromTime = t => { const [a, b] = String(t).split(':').map(Number); const m = a * 60 + (b || 0); return m >= 1439 ? 1440 : m; };
  const ymd = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const dowOf = ds => (new Date(ds + 'T00:00:00').getDay() + 6) % 7; // Mon=0
  const clampM = m => Math.max(DAY_START, Math.min(DAY_END, m));
  function hexA(h, a) { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
  function darkText(hex) { // readable label colour for any shade colour
    const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return (r * 0.299 + g * 0.587 + b * 0.114) > 150 ? '#6a4a14' : '#7d2a4d';
  }
  const isoToday = () => ymd(new Date());
  const niceDate = ds => new Date(ds + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const dayBefore = ds => { const d = new Date(ds + 'T00:00:00'); d.setDate(d.getDate() - 1); return ymd(d); };
  const selectedDate = () => (typeof calendarDate !== 'undefined' && calendarDate.value) || isoToday();

  /* ---------- which shade shows on which date ---------- */
  function shadeOn(s, ds) {
    if (s.once) { if (s.once !== ds) return null; }
    else {
      if (!(s.days || []).includes(dowOf(ds))) return null;
      if (s.from && ds < s.from) return null;     // before it started
      if (s.until && ds > s.until) return null;   // after it was stopped
    }
    const o = (s.over || {})[ds];
    return { skipped: !!(s.skips || {})[ds], start: o ? o.start : s.start, end: o ? o.end : s.end };
  }

  /* ---------- load / save / live ---------- */
  async function load() {
    try {
      const r = await dbGet('shades');
      shades = (r && r.value) ? (JSON.parse(r.value) || []) : [];
    } catch (e) { shades = []; }
  }
  async function save() {
    try { await dbSet('shades', JSON.stringify(shades)); }
    catch (e) { if (typeof statusMsg !== 'undefined') statusMsg.textContent = 'Could not save shades: ' + e.message; }
  }
  let liveStarted = false;
  function startLive() {
    if (liveStarted) return;
    liveStarted = true;
    liveUnsubscribers.push(dataCollection().doc('shades').onSnapshot(snap => {
      if (snap.metadata.hasPendingWrites) return;
      shades = (snap.exists && snap.data().value) ? JSON.parse(snap.data().value) : [];
      paintDay();
      paintWeek();
    }));
  }

  /* ---------- drawing: Day view ---------- */
  let bgLayer = null, chipLayer = null;
  function ensureLayers() {
    if (!bgLayer || !bgLayer.isConnected) {
      bgLayer = document.createElement('div');
      bgLayer.id = 'shadesLayer';
      bgLayer.className = 'shd-layer';
      calendarGrid.insertBefore(bgLayer, calendarGrid.firstChild);
    }
    if (!chipLayer || !chipLayer.isConnected) {
      chipLayer = document.createElement('div');
      chipLayer.id = 'shadeChips';
      chipLayer.className = 'shd-layer shd-chips';
      calendarGrid.appendChild(chipLayer);
    }
  }
  function paintDay() {
    ensureLayers();
    bgLayer.innerHTML = '';
    chipLayer.innerHTML = '';
    const ds = selectedDate();
    paintSelection(ds);
    shades.forEach(s => {
      const r = shadeOn(s, ds);
      if (!r) return;
      const a = clampM(r.start), b = clampM(r.end);
      if (b <= a) return;
      const top = pxFromMinutes(a), ht = pxFromMinutes(b) - top;
      const bg = document.createElement('div');
      bg.className = 'shd-bg' + (r.skipped ? ' shd-skipped' : '');
      bg.style.top = top + 'px';
      bg.style.height = ht + 'px';
      if (!r.skipped) bg.style.background = hexA(s.color, s.strength / 100);
      bgLayer.appendChild(bg);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'shd-chip';
      chip.style.top = (top + 2) + 'px';
      chip.style.color = darkText(s.color);
      chip.textContent = s.label + (r.skipped ? ' \u00B7 off' : '');
      chip.title = 'Edit this shade';
      chip.dataset.top = top; chip.dataset.ht = ht;
      chip.addEventListener('click', e => { e.stopPropagation(); openEditor(s.id, ds); });
      chipLayer.appendChild(chip);
    });
    placeChips();
  }

  /* ---------- shade names slide to the nearest free spot (not on top of a block) ---------- */
  function freeSpot(top, ht, h, spans) {
    const gap = 6, lo = top + 2, hi = top + ht - h - 2;
    const cand = [lo].concat(spans.map(b => b[1] + gap)).sort((a, b) => a - b);
    for (const y of cand) {
      if (y < lo || y > hi) continue;
      if (!spans.some(b => y < b[1] + gap && y + h + gap > b[0])) return y;
    }
    return lo;                                   // completely covered: stay at the top
  }
  function spansIn(root, sel) {
    return [...root.querySelectorAll(sel)].map(el => [parseFloat(el.style.top) || 0, (parseFloat(el.style.top) || 0) + (parseFloat(el.style.height) || el.offsetHeight || 0)]).filter(b => b[1] > b[0]);
  }
  function placeChips() {
    if (!chipLayer || !calendarGrid) return;
    const spans = spansIn(calendarGrid, '.event-block, .gcal-item');
    chipLayer.querySelectorAll('.shd-chip').forEach(c => {
      const top = parseFloat(c.dataset.top), ht = parseFloat(c.dataset.ht);
      if (isNaN(top)) return;
      const h = c.offsetHeight || 22;
      const y = freeSpot(top, ht, h, spans);
      if (String(y + 'px') !== c.style.top) c.style.top = y + 'px';
    });
  }
  function placeWeekLabels() {
    document.querySelectorAll('#weekGrid .week-day-col').forEach(col => {
      const spans = spansIn(col, '.week-event-block');
      col.querySelectorAll('.shd-wbg').forEach(bg => {
        const lab = bg.querySelector('.shd-wlab'); if (!lab) return;
        const top = parseFloat(bg.style.top) || 0, ht = parseFloat(bg.style.height) || 0;
        const h = lab.offsetHeight || 12;
        const y = freeSpot(top, ht, h, spans);
        lab.style.top = Math.max(1, y - top) + 'px';
      });
    });
  }
  let placeT = null;
  const queuePlace = () => { clearTimeout(placeT); placeT = setTimeout(() => { placeChips(); placeWeekLabels(); }, 80); };
  new MutationObserver(muts => {
    if (muts.some(m => !(m.target.closest && m.target.closest('.shd-layer, .shd-wbg')))) queuePlace();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });

  /* ---------- tap model: 1 tap selects, double tap adds / edits ---------- */
  let selected = null; // {date, type:'blk', id} | {date, type:'slot', start}
  let lastTap = { k: null, t: 0, y: 0 };
  const DOUBLE_MS = 350;
  function paintSelection(ds) {
    document.querySelectorAll('.event-block.shd-sel').forEach(n => n.classList.remove('shd-sel'));
    if (!selected || selected.date !== ds) return;
    if (selected.type === 'blk') {
      const el = eventsLayer.querySelector(`.event-block[data-id="${selected.id}"]`);
      if (el) el.classList.add('shd-sel'); else selected = null;
    } else {
      const el = document.createElement('div');
      el.className = 'shd-selslot';
      el.style.top = pxFromMinutes(selected.start) + 'px';
      el.style.height = (pxFromMinutes(selected.start + SLOT_MIN) - pxFromMinutes(selected.start)) + 'px';
      bgLayer.appendChild(el);
    }
  }
  // Which half-hour slot is under this screen height? Measured straight from the grid itself.
  // On wide screens the whole page is enlarged with CSS "zoom" (see css/tracker.css), so the grid's
  // on-screen size is bigger than its layout size. gridY() divides that out, so a click always maps
  // to the row under the pointer at any zoom, scroll position or time of day.
  function gridY(clientY) {
    const r = calendarGrid.getBoundingClientRect();
    const z = (calendarGrid.offsetHeight && r.height) ? r.height / calendarGrid.offsetHeight : 1;
    return (clientY - r.top) / (z || 1);
  }
  function slotAt(clientY) {
    const m = DAY_START + Math.floor((gridY(clientY) - VPAD) / SLOT_H) * SLOT_MIN;
    return Math.max(DAY_START, Math.min(DAY_END - SLOT_MIN, m));
  }
  // timetable.js has its own version of this (used when it opens the new-block form); make it zoom-proof too
  window.minutesFromClientY = minutesFromClientY = function (clientY) { return slotAt(clientY); };
  calendarGrid.addEventListener('click', e => {
    if (e.target.closest('.shd-chip') || e.target.classList.contains('ev-delete')) return;
    if (suppressGridClick) return; // end of a drag / scroll: existing code handles it
    const blk = e.target.closest('.event-block');
    let key, sel;
    if (blk) { key = 'b' + blk.dataset.id; sel = { type: 'blk', id: blk.dataset.id }; }
    else if (e.target === calendarGrid || e.target === linesLayer || e.target === eventsLayer) {
      const m = slotAt(e.clientY);
      key = 's' + m; sel = { type: 'slot', start: m };
    } else return;
    const now = Date.now();
    if (lastTap.k === key && now - lastTap.t < DOUBLE_MS && Math.abs(e.clientY - lastTap.y) < 20) {
      lastTap = { k: null, t: 0, y: 0 };
      if (sel.type === 'slot') {
        // add a block on exactly the slot that was selected (our own measurement, so it always matches the gold box)
        e.stopImmediatePropagation();
        if (currentDayLocked) { statusMsg.textContent = `This day is locked (${currentDayLockLabel}) \u2014 timetable editing is disabled.`; return; }
        openDrawer({ start: sel.start, end: Math.min(DAY_END, sel.start + SLOT_MIN), category: categories[0] ? categories[0].name : 'Other', activity: '', note: '' }, e.clientY);
      }
      return; // double tap on a block: let timetable.js open its form
    }
    lastTap = { k: key, t: now, y: e.clientY };
    e.stopImmediatePropagation(); // single tap: select only
    selected = Object.assign({ date: selectedDate() }, sel);
    paintDay();
  }, true);

  /* ---------- drawing: Week view (read-only, tap a day still opens it) ---------- */
  let wkSel = null, wkBlk = null; // selected day, and selected block {date, top, height}
  function selectWeekDay(date, blk) { wkSel = date; wkBlk = blk || null; markWeekSel(); }
  function markWeekSel() {
    // one selection at a time: either ONE block, or ONE day (box over the whole column + heading)
    document.querySelectorAll('#weekGrid .shd-wk-selbox').forEach(n => n.remove());
    document.querySelectorAll('#weekGrid .shd-wk-sel, #weekGrid .shd-wk-blk').forEach(n => n.classList.remove('shd-wk-sel', 'shd-wk-blk'));
    if (wkBlk) {
      const col = document.querySelector(`#weekGrid .week-day-col[data-date="${wkBlk.date}"]`);
      const b = col && [...col.querySelectorAll('.week-event-block')].find(x => x.style.top === wkBlk.top && x.style.height === wkBlk.height);
      if (b) { b.classList.add('shd-wk-blk'); return; }
      wkBlk = null;
    }
    if (!wkSel) return;
    const head = document.querySelector(`#weekGrid .week-day-header[data-date="${wkSel}"]`);
    const col = document.querySelector(`#weekGrid .week-day-col[data-date="${wkSel}"]`);
    if (head) head.classList.add('shd-wk-sel');
    if (col) { const box = document.createElement('div'); box.className = 'shd-wk-selbox'; col.appendChild(box); }
  }
  function paintWeek() {
    const cols = document.querySelectorAll('#weekGrid .week-day-col');
    markWeekSel();
    const wh = document.querySelector('#weekViewSection .calendar-hint');
    if (wh && !wh.dataset.shd) { wh.dataset.shd = '1'; wh.textContent = 'Tap a day to select it. Tap the name on a shade to edit it. Double-tap a block to see or edit it, or double-tap free space to add a block or shade. Hold a day for more choices. Blocked-out ranges show as a banner above the week \u2014 click one to edit or remove it.'; }
    cols.forEach(col => {
      col.querySelectorAll('.shd-wbg').forEach(n => n.remove());
      const ds = col.dataset.date;
      for (let i = shades.length - 1; i >= 0; i--) {
        const s = shades[i], r = shadeOn(s, ds);
        if (!r) continue;
        const a = clampM(r.start), b = clampM(r.end);
        if (b <= a) continue;
        const top = weekPxFromMinutes(a), ht = weekPxFromMinutes(b) - top;
        const el = document.createElement('div');
        el.className = 'shd-wbg' + (r.skipped ? ' shd-skipped' : '');
        el.style.top = top + 'px';
        el.style.height = ht + 'px';
        if (!r.skipped) el.style.background = hexA(s.color, s.strength / 100);
        if (ht >= 12) {
          const lab = document.createElement('span');
          lab.className = 'shd-wlab';
          lab.style.color = darkText(s.color);
          lab.textContent = s.label + (r.skipped ? ' \u00B7 off' : '');
          lab.title = 'Edit this shade';
          lab.dataset.sid = s.id;
          el.appendChild(lab);
        }
        col.insertBefore(el, col.firstChild); // behind the blocks
      }
    });
    placeWeekLabels();
  }

  /* ---------- hook into timetable.js (no edits to that file) ---------- */
  const _renderEvents = renderEvents;
  window.renderEvents = renderEvents = function () { const r = _renderEvents.apply(this, arguments); paintDay(); return r; };
  const _renderWeekView = renderWeekView;
  window.renderWeekView = renderWeekView = async function () { const r = await _renderWeekView.apply(this, arguments); paintWeek(); return r; };
  const _init = init;
  window.init = init = async function () { await _init.apply(this, arguments); await load(); startLive(); paintDay(); paintWeek(); };

  /* ---------- Week view: tap a shade's name to edit it (works on PC and phone) ---------- */
  ['pointerdown', 'dblclick', 'contextmenu'].forEach(ev => document.addEventListener(ev, e => {
    if (e.target.closest && e.target.closest('.shd-wlab')) e.stopPropagation();
  }, true));
  document.addEventListener('click', e => {
    const lab = e.target.closest && e.target.closest('.shd-wlab');
    if (!lab) return;
    const col = lab.closest('.week-day-col');
    e.stopPropagation(); e.preventDefault();
    if (col && lab.dataset.sid) openEditor(lab.dataset.sid, col.dataset.date);
  }, true);

  /* ---------- the editor ---------- */
  let overlay = null;
  function closeEditor() { if (overlay) { overlay.remove(); overlay = null; } }

  function openEditor(id, date, preset) {
    closeEditor();
    const isNew = id == null;
    const stopDate = date || selectedDate();
    const base = { id: 'sh' + Date.now(), label: '', start: 9 * 60, end: 18 * 60, days: [], once: date || selectedDate(), color: PRESETS[0], strength: 28, skips: {}, over: {} };
    const s = isNew ? Object.assign(base, preset || {}) : JSON.parse(JSON.stringify(shades.find(x => x.id === id) || base));
    s.skips = s.skips || {}; s.over = s.over || {}; s.days = s.days || [];

    overlay = document.createElement('div');
    overlay.className = 'shd-modal';
    overlay.innerHTML = `<div class="shd-sheet">
      <h2>${isNew ? 'New background shade' : 'Edit shade'}</h2>
      <label>Name</label><input type="text" id="shdLab" maxlength="30" placeholder="e.g. Work, Study, Quiet time" value="${esc(s.label)}">
      <div class="shd-row"><div><label>From</label><input type="time" id="shdS" value="${toTime(s.start)}"></div><div><label>To</label><input type="time" id="shdE" value="${toTime(s.end)}"></div></div>
      <label>Repeat</label>
      <div class="shd-chips"><button type="button" class="shd-pill" id="shdOne">One day only</button><button type="button" class="shd-pill" id="shdRep">Repeats every week</button></div>
      <div id="shdOneBox"><label>Which day</label><input type="date" id="shdDate" value="${esc(s.once || date || selectedDate())}"></div>
      <div id="shdRepBox"><label>Repeats on</label>
        <div class="shd-chips" id="shdDays">${DN.map((n, i) => `<button type="button" class="shd-pill" data-i="${i}">${n}</button>`).join('')}</div>
        <div class="shd-chips" style="margin-top:6px"><button type="button" class="shd-pill" data-q="wk">Weekdays</button><button type="button" class="shd-pill" data-q="all">Every day</button></div>
        <div class="shd-row"><div><label>Starts</label><input type="date" id="shdFrom" value="${esc(s.from || '')}"></div><div><label>Ends (optional)</label><input type="date" id="shdUntil" value="${esc(s.until || '')}"></div></div>
      </div>
      <label>Colour</label>
      <div class="shd-sw" id="shdSw">${PRESETS.map(c => `<button type="button" data-c="${c}" style="background:${c}"></button>`).join('')}<input type="color" id="shdCol" value="${s.color}" title="Your own colour"></div>
      <label>Strength: <span id="shdStr">${s.strength}</span>%</label>
      <input type="range" id="shdR" min="8" max="60" value="${s.strength}">
      <div class="shd-prev" id="shdPrev"><div class="shd-pbg"><span></span></div><div class="shd-pblk">A block<br><small>sits on top</small></div></div>
      ${isNew ? '' : `<div class="shd-days-off"><p>Days off</p>
        <div class="shd-chips"><button type="button" class="shd-btn" id="shdSkip">Skip for\u2026</button><button type="button" class="shd-btn" id="shdChg">Change for\u2026</button><button type="button" class="shd-btn" id="shdStop">Stop repeating from ${esc(niceDate(stopDate))}</button></div>
        <p class="shd-hint" id="shdStopHint">"Stop repeating" ends this shade from ${esc(niceDate(stopDate))}. Earlier days keep it. Nothing else changes: your blocks, other shades and one-day shades stay as they are.</p>
        <div id="shdPick"></div></div>`}
      <p class="shd-err" id="shdErr"></p>
      <div class="shd-acts">${isNew ? '' : '<button type="button" class="shd-btn shd-danger" id="shdDel">Delete</button>'}<span style="flex:1"></span><button type="button" class="shd-btn" id="shdCan">Cancel</button><button type="button" class="shd-btn shd-fill" id="shdSave">Save</button></div>
    </div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', e => { if (e.target === overlay) closeEditor(); });
    const $ = x => overlay.querySelector('#' + x);

    const paint = () => {
      const p = $('shdPrev').firstChild;
      p.style.background = hexA(s.color, s.strength / 100);
      p.firstChild.textContent = $('shdLab').value || 'Label';
      p.firstChild.style.color = darkText(s.color);
      [...$('shdSw').querySelectorAll('button')].forEach(b => b.classList.toggle('on', b.dataset.c === s.color));
    };
    paint();
    $('shdLab').oninput = paint;
    $('shdR').oninput = e => { s.strength = +e.target.value; $('shdStr').textContent = s.strength; paint(); };
    $('shdSw').onclick = e => { const c = e.target.dataset && e.target.dataset.c; if (!c) return; s.color = c; $('shdCol').value = c; paint(); };
    $('shdCol').oninput = e => { s.color = e.target.value; paint(); };

    // Mode: new shades default to ONE DAY ONLY, nothing pre-selected for repeats.
    let one = !!s.once;
    const setMode = o => {
      one = o;
      $('shdOne').classList.toggle('on', o); $('shdRep').classList.toggle('on', !o);
      $('shdOneBox').style.display = o ? 'block' : 'none';
      $('shdRepBox').style.display = o ? 'none' : 'block';
      if ($('shdStop')) { $('shdStop').style.display = o ? 'none' : ''; $('shdStopHint').style.display = o ? 'none' : ''; }
    };
    setMode(one);
    $('shdOne').onclick = () => setMode(true);
    $('shdRep').onclick = () => { setMode(false); if (!$('shdFrom').value && isNew) $('shdFrom').value = $('shdDate').value || stopDate; };
    const syncDays = () => [...$('shdDays').children].forEach(b => b.classList.toggle('on', s.days.includes(+b.dataset.i)));
    syncDays();
    $('shdDays').onclick = e => {
      const raw = e.target.dataset && e.target.dataset.i; if (raw == null) return;
      const i = +raw; s.days = s.days.includes(i) ? s.days.filter(x => x !== i) : [...s.days, i].sort(); syncDays();
    };
    overlay.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { s.days = b.dataset.q === 'wk' ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4, 5, 6]; syncDays(); });

    // Read the form into s. Returns false (and shows why) if it can't be saved.
    const commitForm = () => {
      s.label = $('shdLab').value.trim() || 'Shade';
      s.start = fromTime($('shdS').value); s.end = fromTime($('shdE').value);
      if (s.start < DAY_START) s.start = DAY_START;
      if (s.end <= s.start) { $('shdErr').textContent = 'The end time must be after the start time.'; return false; }
      if (one) { s.once = $('shdDate').value; delete s.from; delete s.until; if (!s.once) { $('shdErr').textContent = 'Pick which day.'; return false; } }
      else {
        s.once = null;
        if (!s.days.length) { $('shdErr').textContent = 'Pick at least one day to repeat on.'; return false; }
        s.from = $('shdFrom').value || null; s.until = $('shdUntil').value || null;
        if (!s.from) delete s.from; if (!s.until) delete s.until;
        if (s.from && s.until && s.until < s.from) { $('shdErr').textContent = 'The end day must not be before the start day.'; return false; }
      }
      $('shdErr').textContent = '';
      return true;
    };
    const store = () => {
      const i = shades.findIndex(x => x.id === s.id);
      if (i < 0) shades.push(s); else shades[i] = s;
      paintDay(); paintWeek(); save();
    };
    if ($('shdStop')) $('shdStop').onclick = () => {
      if (!commitForm()) return;
      if (s.once) { $('shdErr').textContent = 'Only repeating shades can be stopped. Use Delete for a one-day shade.'; return; }
      if (s.from && stopDate <= s.from) { $('shdErr').textContent = 'That is the first day of this shade, so there is nothing to keep. Use Delete instead.'; return; }
      s.until = dayBefore(stopDate);
      Object.keys(s.skips).forEach(k => { if (k >= stopDate) delete s.skips[k]; });   // tidy up this shade's own day-offs after the stop
      Object.keys(s.over).forEach(k => { if (k >= stopDate) delete s.over[k]; });
      store(); closeEditor();
      if (typeof statusMsg !== 'undefined') statusMsg.textContent = `"${s.label}" now stops repeating from ${niceDate(stopDate)}.`;
    };
    $('shdCan').onclick = closeEditor;
    $('shdSave').onclick = () => { if (!commitForm()) return; store(); closeEditor(); };
    if ($('shdDel')) $('shdDel').onclick = () => {
      if ($('shdDel').dataset.sure !== '1') { $('shdDel').dataset.sure = '1'; $('shdDel').textContent = 'Tap again to delete'; return; }
      shades = shades.filter(x => x.id !== s.id); paintDay(); paintWeek(); save(); closeEditor();
    };

    // "Skip for..." / "Change for..." : month calendar, many days at once
    const picker = mode => {
      if (!commitForm()) return;
      const skip = mode === 'skip';
      const applies = k => !!shadeOn(s, k);
      const sel = new Set(skip ? Object.keys(s.skips) : (date && applies(date) ? [date] : []));
      let m = new Date((date || selectedDate()) + 'T00:00:00'); m = new Date(m.getFullYear(), m.getMonth(), 1);
      let tS = s.start, tE = s.end;
      const draw = () => {
        if ($('shdOS')) { tS = fromTime($('shdOS').value); tE = fromTime($('shdOE').value); }
        const first = (m.getDay() + 6) % 7, dim = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
        let g = DN.map(n => `<i>${n[0]}</i>`).join('') + '<span></span>'.repeat(first);
        for (let d = 1; d <= dim; d++) {
          const k = ymd(new Date(m.getFullYear(), m.getMonth(), d));
          g += `<button type="button" data-k="${k}" class="${sel.has(k) ? 'sel' : ''} ${k === isoToday() ? 'td' : ''}" ${applies(k) ? '' : 'disabled'}>${d}</button>`;
        }
        $('shdPick').innerHTML = `<div class="shd-mini"><div class="shd-mh"><button type="button" class="shd-btn" id="shdMP">\u2039</button>${m.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}<button type="button" class="shd-btn" id="shdMN">\u203A</button></div>
          <div class="shd-g">${g}</div>
          <p class="shd-hint">Tap days to select (tap again to undo). Greyed days aren't on this shade. ${sel.size} selected.</p>
          ${skip ? '' : `<label>New times for the selected days</label><div class="shd-row"><input type="time" id="shdOS" value="${toTime(tS)}"><input type="time" id="shdOE" value="${toTime(tE)}"></div>`}
          <div class="shd-acts"><button type="button" class="shd-btn" id="shdMC">${skip ? 'Clear all' : 'Back to normal'}</button><span style="flex:1"></span><button type="button" class="shd-btn shd-fill" id="shdMA">Apply</button></div></div>`;
        $('shdMP').onclick = () => { m = new Date(m.getFullYear(), m.getMonth() - 1, 1); draw(); };
        $('shdMN').onclick = () => { m = new Date(m.getFullYear(), m.getMonth() + 1, 1); draw(); };
        $('shdMC').onclick = () => { if (skip) { sel.clear(); draw(); } else { sel.forEach(k => delete s.over[k]); store(); closeEditor(); } };
        $('shdMA').onclick = () => {
          if (skip) { s.skips = {}; sel.forEach(k => s.skips[k] = true); }
          else {
            let a = fromTime($('shdOS').value), b = fromTime($('shdOE').value);
            if (b <= a) b = Math.min(a + 60, 1440);
            sel.forEach(k => { s.over[k] = { start: a, end: b }; delete s.skips[k]; });
          }
          store(); closeEditor();
        };
        $('shdPick').querySelectorAll('.shd-g button[data-k]').forEach(b => b.onclick = () => { const k = b.dataset.k; sel.has(k) ? sel.delete(k) : sel.add(k); draw(); });
      };
      draw();
    };
    if ($('shdSkip')) $('shdSkip').onclick = () => picker('skip');
    if ($('shdChg')) $('shdChg').onclick = () => picker('change');
  }

  /* ---------- "+ Add" menu (Add block / Add shade) in the Day view ---------- */
  function addButton() {
    const host = document.querySelector('.calendar-hint-actions');
    if (!host || document.getElementById('shdAddWrap')) return;
    const wrap = document.createElement('div');
    wrap.id = 'shdAddWrap';
    wrap.className = 'shd-addwrap';
    wrap.innerHTML = `<button type="button" class="secondary" id="shdAddBtn" aria-haspopup="true">\uFF0B Add</button>
      <div class="shd-menu" id="shdMenu"><button type="button" id="shdAddBlock">\u25AD Add block</button><button type="button" id="shdAddShade">\u2592 Add shade</button></div>`;
    host.insertBefore(wrap, host.firstChild);
    const menu = wrap.querySelector('#shdMenu');
    wrap.querySelector('#shdAddBtn').addEventListener('click', e => { e.stopPropagation(); menu.classList.toggle('show'); });
    document.addEventListener('click', () => menu.classList.remove('show'));
    wrap.querySelector('#shdAddShade').addEventListener('click', () => openEditor(null, selectedDate()));
    wrap.querySelector('#shdAddBlock').addEventListener('click', () => {
      if (currentDayLocked) { statusMsg.textContent = `This day is locked (${currentDayLockLabel}) \u2014 timetable editing is disabled.`; return; }
      const n = new Date();
      let start = (ymd(n) === selectedDate()) ? Math.ceil((n.getHours() * 60 + n.getMinutes()) / SLOT_MIN) * SLOT_MIN : 9 * 60;
      start = Math.max(DAY_START, Math.min(DAY_END - SLOT_MIN, start));
      openDrawer({ start, end: Math.min(DAY_END, start + 60), category: categories[0] ? categories[0].name : 'Other', activity: '', note: '' }, window.innerHeight / 2);
    });
  }

  /* ---------- open a block form for any date while staying in the Week view ---------- */
  // The form lives inside the Day section, so move it to the page level once (it is position:fixed anyway).
  if (typeof eventDrawer !== 'undefined' && eventDrawer.parentNode !== document.body) document.body.appendChild(eventDrawer);
  const weekVisible = () => document.getElementById('weekViewSection').style.display !== 'none';
  async function loadDayQuietly(date) {
    await flushAutoSaveIfPending();
    calendarDate.value = date;
    await loadDay();
    attachCurrentDayListener();
    syncMiniCalToSelected();
  }
  async function weekBlockForm(date, opts) {      // opts: {start,end} to find an existing block, or {newStart} to add
    await loadDayQuietly(date);
    if (opts.newStart != null) {
      if (currentDayLocked) { statusMsg.textContent = `This day is locked (${currentDayLockLabel}) \u2014 timetable editing is disabled.`; return; }
      openDrawer({ start: opts.newStart, end: Math.min(DAY_END, opts.newStart + 60), category: categories[0] ? categories[0].name : 'Other', activity: '', note: '' }, window.innerHeight / 2);
    } else {
      const ev = events.find(x => x.start === opts.start && x.end === opts.end) || events.find(x => x.start <= opts.start && x.end > opts.start);
      if (!ev) { statusMsg.textContent = 'Could not find that block.'; return; }
      openDrawer(ev, window.innerHeight / 2);
    }
  }
  // After Save / Delete / Cancel in the form, refresh the week so it shows the change.
  ['drawerSave', 'drawerDelete'].forEach(id => document.getElementById(id).addEventListener('click', () => {
    setTimeout(async () => { if (weekVisible()) { await flushAutoSaveIfPending(); await renderWeekView(); } }, 80);
  }));

  /* ---------- "+ Add" menu in the Week view ---------- */
  function weekDefaultDate() {
    const t = isoToday();
    return (typeof currentWeekDates !== 'undefined' && currentWeekDates.length)
      ? (currentWeekDates.includes(t) ? t : currentWeekDates[0]) : t;
  }
  // Small box that asks "which day?", then opens that day's block form
  function askDayThenAddBlock() {
    closeEditor();
    overlay = document.createElement('div');
    overlay.className = 'shd-modal';
    overlay.innerHTML = `<div class="shd-sheet"><h2>Add a block</h2>
      <label>Which day?</label><input type="date" id="shdWkDate" value="${weekDefaultDate()}">
      <p class="shd-err" id="shdWkErr"></p>
      <div class="shd-acts"><span style="flex:1"></span><button type="button" class="shd-btn" id="shdWkCan">Cancel</button><button type="button" class="shd-btn shd-fill" id="shdWkGo">Next</button></div></div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', e => { if (e.target === overlay) closeEditor(); });
    overlay.querySelector('#shdWkCan').onclick = closeEditor;
    overlay.querySelector('#shdWkGo').onclick = async () => {
      const d = overlay.querySelector('#shdWkDate').value;
      if (!d) { overlay.querySelector('#shdWkErr').textContent = 'Pick a day.'; return; }
      closeEditor();
      await weekBlockForm(d, { newStart: 9 * 60 });
    };
  }
  function weekAddButton() {
    const host = document.querySelector('.week-view-header');
    const before = document.getElementById('blockOutBtn');
    if (!host || !before || document.getElementById('shdWkAddWrap')) return;
    const wrap = document.createElement('div');
    wrap.id = 'shdWkAddWrap';
    wrap.className = 'shd-addwrap';
    wrap.innerHTML = `<button type="button" class="shd-blush" id="shdWkAddBtn" aria-haspopup="true">\uFF0B Add</button>
      <div class="shd-menu" id="shdWkMenu"><button type="button" id="shdWkBlock">\u25AD Add block</button><button type="button" id="shdWkShade">\u2592 Add shade</button></div>`;
    const group = document.createElement('div');       // Add + Block out dates sit together, on the right
    group.className = 'shd-wk-actions';
    host.insertBefore(group, before);
    // small (i) button beside Add: the how-to-tap help shows only when tapped
    const hintP = document.querySelector('#weekViewSection > .calendar-hint');
    if (hintP) {
      const ib = document.createElement('button');
      ib.type = 'button'; ib.className = 'info-btn'; ib.textContent = 'i';
      ib.setAttribute('aria-label', 'How to use the week view'); ib.setAttribute('aria-expanded', 'false');
      const pop = document.createElement('div');
      pop.className = 'info-pop';
      pop.appendChild(hintP);
      group.appendChild(ib);
      group.appendChild(pop);
      const setI = o => { pop.classList.toggle('open', o); ib.setAttribute('aria-expanded', o ? 'true' : 'false'); };
      ib.addEventListener('click', e => { e.stopPropagation(); setI(!pop.classList.contains('open')); });
      pop.addEventListener('click', e => e.stopPropagation());
      document.addEventListener('click', () => setI(false));
    }
    group.appendChild(wrap);
    group.appendChild(before);
    const menu = wrap.querySelector('#shdWkMenu');
    wrap.querySelector('#shdWkAddBtn').addEventListener('click', e => { e.stopPropagation(); menu.classList.toggle('show'); });
    document.addEventListener('click', () => menu.classList.remove('show'));
    wrap.querySelector('#shdWkShade').addEventListener('click', () => openEditor(null, weekDefaultDate()));
    wrap.querySelector('#shdWkBlock').addEventListener('click', askDayThenAddBlock);
  }

  /* ---------- Week view: long-press (or right-click) a day -> Open day / Add block / Add shade ---------- */
  (function weekLongPress() {
    const grid = document.getElementById('weekGrid');
    if (!grid) return;
    let timer = null, sx = 0, sy = 0, pid = null, ctx = null, shownAt = 0, swallow = false;
    const closeCtx = () => { if (ctx) { ctx.remove(); ctx = null; } };
    function minutesAt(col, clientY) {
      const r = col.getBoundingClientRect();
      const full = col.offsetHeight || r.height;                     // un-zoomed height (phone zoom scales the grid)
      const y = (clientY - r.top) / (r.height || 1) * full;
      const m = DAY_START + ((y - WEEK_VPAD) / WEEK_SLOT_H) * SLOT_MIN;
      return Math.max(DAY_START, Math.min(DAY_END - SLOT_MIN, Math.floor(m / SLOT_MIN) * SLOT_MIN));
    }
    function showMenu(date, startMin, x, y, noOpen) {
      closeCtx();
      shownAt = Date.now();
      const nice = new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
      ctx = document.createElement('div');
      ctx.className = 'shd-ctx';
      ctx.innerHTML = `<div class="shd-ctx-title">${esc(nice)}</div>
        ${noOpen ? '' : '<button type="button" data-a="open">\uD83D\uDCC5 Open day view</button>'}
        <button type="button" data-a="block">\u25AD Add block</button>
        <button type="button" data-a="shade">\u2592 Add shade</button>`;
      document.body.appendChild(ctx);
      const w = ctx.offsetWidth, h = ctx.offsetHeight, m = 8;      // keep it fully on screen
      ctx.style.left = Math.max(m, Math.min(x - w / 2, window.innerWidth - w - m)) + 'px';
      ctx.style.top = Math.max(m, Math.min(y + 6, window.innerHeight - h - m)) + 'px';
      ctx.addEventListener('pointerdown', e => e.stopPropagation());
      ctx.addEventListener('click', async e => {
        const b = e.target.closest('button[data-a]'); if (!b) return;
        e.stopPropagation();
        const a = b.dataset.a; closeCtx();
        if (a === 'shade') { openEditor(null, date, { start: startMin, end: Math.min(startMin + 60, DAY_END) }); return; }
        if (a === 'block') { await weekBlockForm(date, { newStart: startMin }); return; }
        await goToDayFromWeek(date);                       // "Open day view"
      });
    }
    const target = e => {
      const col = e.target.closest('.week-day-col'), head = e.target.closest('.week-day-header');
      if (col) return { date: col.dataset.date, col };
      if (head && head.dataset.date) return { date: head.dataset.date, col: null };
      return null;
    };
    const fire = (t, x, y) => {
      swallow = true; setTimeout(() => { swallow = false; }, 700);   // the release must not also open the day
      if (navigator.vibrate) { try { navigator.vibrate(15); } catch (er) {} }
      showMenu(t.date, t.col ? minutesAt(t.col, y) : 9 * 60, x, y);
    };
    grid.addEventListener('pointerdown', e => {
      closeCtx();
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const t = target(e); if (!t) return;
      clearTimeout(timer); pid = e.pointerId; sx = e.clientX; sy = e.clientY;
      timer = setTimeout(() => { timer = null; fire(t, sx, sy); }, LONG_PRESS_MS);
    });
    grid.addEventListener('pointermove', e => {
      if (timer && e.pointerId === pid && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) { clearTimeout(timer); timer = null; }
    });
    const stop = () => { clearTimeout(timer); timer = null; };
    grid.addEventListener('pointerup', stop);
    grid.addEventListener('pointercancel', stop);
    grid.addEventListener('contextmenu', e => {                       // desktop right-click (and some phones' long hold)
      const t = target(e); if (!t) return;
      e.preventDefault(); stop();
      if (Date.now() - shownAt < 900) return;                         // the long-press already showed it
      fire(t, e.clientX, e.clientY);
    });
    grid.addEventListener('click', e => { if (swallow) { e.stopImmediatePropagation(); e.preventDefault(); swallow = false; } }, true);

    // 1 click = select the day (no jump to the Day view). Double click: a block -> its details / edit form;
    // free space -> choose Add block or Add shade; a day heading -> open that day.
    let last = { k: null, t: 0 };
    grid.addEventListener('click', e => {
      if (e.target.closest('.shd-ctx')) return;
      const t = target(e); if (!t) return;
      e.stopImmediatePropagation(); e.preventDefault();
      let blockEl = null;
      if (t.col) {
        blockEl = [...t.col.querySelectorAll('.week-event-block')].reverse().find(b => {
          const r = b.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom;
        }) || null;
      }
      selectWeekDay(t.date, blockEl ? { date: t.date, top: blockEl.style.top, height: blockEl.style.height } : null);
      const startMin = t.col ? minutesAt(t.col, e.clientY) : 9 * 60;
      const k = t.date + '|' + (blockEl ? blockEl.style.top : t.col ? 's' + startMin : 'head');
      const now = Date.now();
      if (last.k !== k || now - last.t > 350) { last = { k, t: now }; return; }
      last = { k: null, t: 0 };                                   // that was a double click
      if (!t.col) { goToDayFromWeek(t.date); return; }
      if (blockEl) {
        const top = parseFloat(blockEl.style.top), ht = parseFloat(blockEl.style.height);
        const toMin = px => Math.round((DAY_START + ((px - WEEK_VPAD) / WEEK_SLOT_H) * SLOT_MIN) / 5) * 5;
        weekBlockForm(t.date, { start: toMin(top), end: toMin(top + ht) });
      } else {
        showMenu(t.date, startMin, e.clientX, e.clientY);
      }
    }, true);
    document.addEventListener('pointerdown', e => { if (ctx && !ctx.contains(e.target)) closeCtx(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCtx(); });
    window.addEventListener('scroll', closeCtx, true);
  })();

  /* ---------- hold + drag on an empty slot to draw a shade ---------- */
  (function drawByHolding() {
    let timer = null, armed = false, startY = 0, sm = 0, em = 0, ghost = null, pid = null;
    const minAt = y => {
      const m = DAY_START + ((gridY(y) - VPAD) / SLOT_H) * SLOT_MIN;
      return Math.max(DAY_START, Math.min(DAY_END, Math.round(m / 15) * 15));
    };
    const show = () => {
      if (!ghost) { ghost = document.createElement('div'); ghost.className = 'shd-ghost'; }
      if (!ghost.isConnected) calendarGrid.appendChild(ghost);
      ghost.style.top = pxFromMinutes(sm) + 'px';
      ghost.style.height = (pxFromMinutes(em) - pxFromMinutes(sm)) + 'px';
    };
    const reset = () => { clearTimeout(timer); timer = null; armed = false; pid = null; if (ghost) ghost.remove(); };
    calendarGrid.addEventListener('pointerdown', e => {
      if (e.target !== calendarGrid && e.target !== linesLayer && e.target !== eventsLayer) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      reset();
      pid = e.pointerId; startY = e.clientY;
      timer = setTimeout(() => {
        timer = null; armed = true;
        sm = Math.min(minAt(startY), DAY_END - 60); em = sm + 60; show();
        if (navigator.vibrate) { try { navigator.vibrate(15); } catch (x) {} }
      }, LONG_PRESS_MS);
    });
    calendarGrid.addEventListener('pointermove', e => {
      if (e.pointerId !== pid) return;
      if (!armed) { if (timer && Math.abs(e.clientY - startY) > 8) { clearTimeout(timer); timer = null; } return; }
      em = Math.max(sm + 15, minAt(e.clientY)); show();
    });
    // Once the hold has registered, stop the page scrolling under the finger.
    calendarGrid.addEventListener('touchmove', e => { if (armed && e.cancelable) e.preventDefault(); }, { passive: false });
    const finish = () => {
      if (!armed) { reset(); return; }
      const a = sm, b = em;
      reset();
      suppressGridClick = true;                       // the release must not also open "new block"
      setTimeout(() => { suppressGridClick = false; }, 400);
      openEditor(null, selectedDate(), { start: a, end: b });
    };
    calendarGrid.addEventListener('pointerup', e => { if (e.pointerId === pid) finish(); });
    calendarGrid.addEventListener('pointercancel', reset);
  })();

  /* ---------- keep the block form fully on screen ---------- */
  // The form used to open next to where you clicked, which could push Activity / Notes / Save
  // below the bottom of the window on a tall block. Now it always sits in the middle of the
  // visible window and scrolls inside itself if the window is short.
  if (typeof positionDrawer === 'function') {
    const place = () => {
      const vh = (window.visualViewport && window.visualViewport.height) || document.documentElement.clientHeight || window.innerHeight;
      const m = 12;
      eventDrawer.style.maxHeight = (vh - m * 2) + 'px';
      const h = Math.min(eventDrawer.offsetHeight, vh - m * 2);
      eventDrawer.style.top = Math.max(m, Math.round((vh - h) / 2)) + 'px';
    };
    window.positionDrawer = positionDrawer = function () {
      place();
      requestAnimationFrame(place);          // again once the browser has finished laying it out
      setTimeout(place, 150);
    };
  }

  window.Shades = { load, openEditor, paintDay, paintWeek };

  addButton();
  weekAddButton();
  // If the app already signed in before this file ran (rare), catch up now.
  if (typeof currentUid !== 'undefined' && currentUid) load().then(() => { startLive(); paintDay(); paintWeek(); });
})();
