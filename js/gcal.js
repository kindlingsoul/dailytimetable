/* ============================================================
   GOOGLE CALENDAR (view only)   js/gcal.js
   Shows your Google Calendar events inside the timetable.
   - Read only: it only ever READS from Google (calendar.readonly).
   - Fetches a month at a time, only when you open the app, change to
     a month it has not loaded yet, or press Sync now.
   - Events are never saved in your timetable. Only these settings are
     saved: planners/{uid}/data/gcal = which emails are ticked + which
     Google colour means which category.
   Hooks into timetable.js WITHOUT editing it. Must load AFTER shades.js.
   ============================================================ */
(function () {
  'use strict';
  if (typeof renderEvents !== 'function' || typeof renderWeekView !== 'function' || typeof showSettingsView !== 'function') return;

  const CLIENT_ID = window.GCAL_CLIENT_ID || '';
  const SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
  const API = 'https://www.googleapis.com/calendar/v3/';
  // Google's 11 event colours: [name, hex, colorId]
  const GCOL = [['Tomato', '#d50000', '11'], ['Flamingo', '#e67c73', '4'], ['Tangerine', '#f4511e', '6'], ['Banana', '#f6bf26', '5'], ['Sage', '#33b679', '2'], ['Basil', '#0b8043', '10'], ['Peacock', '#039be5', '7'], ['Blueberry', '#3f51b5', '9'], ['Lavender', '#7986cb', '1'], ['Grape', '#8e24aa', '3'], ['Graphite', '#616161', '8']];
  const GNAME_BY_ID = {}; GCOL.forEach(c => { GNAME_BY_ID[c[2]] = c[0]; });

  let cfg = { accounts: [], map: {} }; // accounts: [{email,on}], map: {GoogleColourName: categoryName}
  let cache = {};      // 'email|YYYY-MM' -> [day entries]
  let inflight = {};
  let tried = {};      // when we last tried each month (so we never hammer Google)
  let stamp = {};      // when each month was last fetched OK
  const pendingTok = {};
  let needReconnect = false;
  let lastSync = '';

  const $ = id => document.getElementById(id);
  const p2 = n => String(n).padStart(2, '0');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ymd = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const selectedDate = () => (typeof calendarDate !== 'undefined' && calendarDate.value) || ymd(new Date());
  const clampM = m => Math.max(DAY_START, Math.min(DAY_END, m));
  const fmtT = m => (typeof formatTime === 'function') ? formatTime(m) : p2(Math.floor(m / 60)) + ':' + p2(m % 60);
  function msg(t) { const m = $('gcalMsg'); if (m) m.textContent = t || ''; }

  /* ---------- saved settings ---------- */
  async function loadCfg() {
    try {
      const r = await dbGet('gcal');
      const v = (r && r.value) ? JSON.parse(r.value) : null;
      cfg = { accounts: (v && v.accounts) || [], map: (v && v.map) || {} };
    } catch (e) { cfg = { accounts: [], map: {} }; }
  }
  async function saveCfg() {
    try { await dbSet('gcal', JSON.stringify(cfg)); }
    catch (e) { msg('Could not save: ' + e.message); }
  }

  /* ---------- Google sign-in (token only, nothing is stored on a server) ---------- */
  let gisP = null;
  function loadGis() {
    if (gisP) return gisP;
    gisP = new Promise((res, rej) => {
      if (window.google && google.accounts && google.accounts.oauth2) return res();
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = () => res(); s.onerror = () => { gisP = null; rej(new Error('Could not reach Google sign-in')); };
      document.head.appendChild(s);
    });
    return gisP;
  }
  function savedTokens() { try { return JSON.parse(sessionStorage.getItem('gcalTok') || '{}'); } catch (e) { return {}; } }
  function putToken(email, t, secs) {
    const all = savedTokens(); all[email] = { t, exp: Date.now() + (secs || 3600) * 1000 };
    try { sessionStorage.setItem('gcalTok', JSON.stringify(all)); } catch (e) {}
  }
  function dropToken(email) { const all = savedTokens(); delete all[email]; try { sessionStorage.setItem('gcalTok', JSON.stringify(all)); } catch (e) {} }
  function askGoogle(email, prompt) {
    if (!CLIENT_ID) return Promise.reject(new Error('setup'));
    return loadGis().then(() => new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error('timeout')), prompt === 'none' ? 8000 : 25000);
      const cfgTc = { client_id: CLIENT_ID, scope: SCOPE, prompt,
        callback: r => { clearTimeout(timer); r.error ? rej(new Error(r.error)) : res(r); },
        error_callback: e => { clearTimeout(timer); rej(new Error((e && e.type) || 'blocked')); } };
      if (email) cfgTc.hint = email;
      google.accounts.oauth2.initTokenClient(cfgTc).requestAccessToken();
    }));
  }
  // interactive = true when the person just tapped something (a popup is allowed)
  function tokenFor(email, interactive) {
    const s = savedTokens()[email];
    if (s && s.exp - 60000 > Date.now()) return Promise.resolve(s.t);
    const k = email + (interactive ? 'i' : 's');
    if (pendingTok[k]) return pendingTok[k];
    pendingTok[k] = askGoogle(email, interactive ? '' : 'none').then(r => { putToken(email, r.access_token, Number(r.expires_in)); return r.access_token; })
      .finally(() => { delete pendingTok[k]; });
    return pendingTok[k];
  }
  async function api(email, path) {
    const t = await tokenFor(email, false);
    const r = await fetch(API + path, { headers: { Authorization: 'Bearer ' + t } });
    if (r.status === 401) { dropToken(email); throw new Error('auth'); }
    if (r.status === 403) throw new Error('Google says no (is the Calendar API switched on?)');
    if (!r.ok) throw new Error('Google error ' + r.status);
    return r.json();
  }

  /* ---------- fetching (one month at a time, only when needed) ---------- */
  function addDays(ds, n) { const d = new Date(ds + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); }
  function normalise(item) {
    const out = [];
    if (item.status === 'cancelled' || !item.start) return out;
    const base = { id: item.id, title: item.summary || '(no title)', note: item.description || '', where: item.location || '', colorId: item.colorId || '', link: item.htmlLink || '', join: joinLink(item) };
    if (item.start.date) { // all-day (end date is exclusive)
      let guard = 0;
      for (let d = item.start.date; d < (item.end && item.end.date || addDays(item.start.date, 1)) && guard++ < 62; d = addDays(d, 1)) out.push(Object.assign({ date: d, allDay: true, s: 0, e: 0 }, base));
      return out;
    }
    const s = new Date(item.start.dateTime), e = new Date(item.end.dateTime);
    let guard = 0;
    for (let day = new Date(s.getFullYear(), s.getMonth(), s.getDate()); day < e && guard++ < 62; day.setDate(day.getDate() + 1)) {
      const ds = ymd(day), dayStart = new Date(day), dayEnd = new Date(day); dayEnd.setDate(dayEnd.getDate() + 1);
      const a = Math.max(s, dayStart), b = Math.min(e, dayEnd);
      out.push(Object.assign({ date: ds, allDay: false, s: Math.round((a - dayStart) / 60000), e: Math.round((b - dayStart) / 60000), realS: s, realE: e }, base));
    }
    return out;
  }
  function joinLink(item) {
    if (item.hangoutLink) return item.hangoutLink;
    const ep = item.conferenceData && item.conferenceData.entryPoints;
    if (ep) { const v = ep.find(x => x.entryPointType === 'video' && x.uri); if (v) return v.uri; }
    const m = ((item.location || '') + ' ' + (item.description || '')).match(/https?:\/\/(?:[\w-]+\.)?(?:zoom\.us|teams\.microsoft\.com|teams\.live\.com|meet\.google\.com)\/[^\s"'<>)]+/i);
    return m ? m[0] : '';
  }
  async function fetchMonth(email, ym, force) {
    const key = email + '|' + ym;
    if (inflight[key]) return false;
    if (!force && tried[key] && Date.now() - tried[key] < 5 * 60000) return false;
    tried[key] = Date.now(); inflight[key] = true;
    try {
      const y = Number(ym.slice(0, 4)), mo = Number(ym.slice(5, 7)) - 1;
      const q = new URLSearchParams({ singleEvents: 'true', orderBy: 'startTime', maxResults: '250',
        timeMin: new Date(y, mo, 1).toISOString(), timeMax: new Date(y, mo + 1, 1).toISOString(),
        fields: 'items(id,summary,description,location,start,end,colorId,hangoutLink,htmlLink,status,conferenceData/entryPoints)' });
      const data = await api(email, 'calendars/primary/events?' + q);
      cache[key] = (data.items || []).flatMap(normalise); stamp[key] = Date.now();
      persist(); needReconnect = false;
      return true;
    } catch (e) {
      if (e.message === 'auth' || e.message === 'timeout' || /blocked|popup|interaction|immediate|access_denied|login_required/i.test(e.message)) needReconnect = true;
      else msg(e.message);
      return false;
    } finally { delete inflight[key]; }
  }
  // remember the last events on this device, so they show instantly next time you open the app
  const lsKey = () => 'gcalCache:' + (typeof currentUid !== 'undefined' ? currentUid : '');
  function restore() {
    try { const o = JSON.parse(localStorage.getItem(lsKey()) || '{}'); Object.keys(o).forEach(k => { if (Date.now() - o[k].at < 14 * 864e5) { cache[k] = o[k].items; stamp[k] = o[k].at; } }); } catch (e) {}
  }
  function persist() {
    try { const o = {}; Object.keys(cache).sort().slice(-8).forEach(k => { o[k] = { at: stamp[k] || Date.now(), items: cache[k] }; }); localStorage.setItem(lsKey(), JSON.stringify(o)); } catch (e) {}
  }
  const onAccounts = () => cfg.accounts.filter(a => a.on);
  async function ensureMonths(dates, force) {
    const yms = [...new Set(dates.map(d => d.slice(0, 7)))];
    const jobs = [];
    onAccounts().forEach(a => yms.forEach(ym => jobs.push(fetchMonth(a.email, ym, force))));
    if (!jobs.length) return;
    const done = await Promise.all(jobs);
    if (done.some(Boolean)) { paintDay(); paintWeek(); }
    paintBar();
  }
  function neighbours(ds) { // load the months either side quietly, so flipping to them is instant
    const d = new Date(ds + 'T00:00:00');
    return [new Date(d.getFullYear(), d.getMonth() - 1, 1), new Date(d.getFullYear(), d.getMonth() + 1, 1)].map(x => ymd(x));
  }
  function visibleDates() {
    const ds = [selectedDate()];
    document.querySelectorAll('#weekGrid .week-day-col').forEach(c => { if (c.dataset.date) ds.push(c.dataset.date); });
    return ds;
  }
  function itemsOn(ds) {
    const seen = {}, out = [];
    onAccounts().forEach(a => {
      Object.keys(cache).forEach(k => {
        if (k.indexOf(a.email + '|') !== 0) return;
        cache[k].forEach(it => { if (it.date === ds && !seen[it.id + ds]) { seen[it.id + ds] = 1; out.push(it); } });
      });
    });
    return out;
  }

  /* ---------- which category does an event belong to? ---------- */
  function categoryOf(it) {
    const g = GNAME_BY_ID[it.colorId];
    const cats = (typeof categories !== 'undefined') ? categories : [];
    let name = g && cfg.map[g];
    if (name && !cats.some(c => c.name === name)) name = null;
    if (!name) {
      const m = it.title.match(/^\s*([^:\-\u2013]+?)\s*[:\-\u2013]\s*\S/);
      if (m) { const hit = cats.find(c => c.name.toLowerCase() === m[1].toLowerCase()); if (hit) name = hit.name; }
    }
    return name || null;
  }

  /* ---------- drawing: Day view ---------- */
  let layer = null;
  function layout(list) { // side-by-side columns for overlapping Google events
    list.sort((a, b) => a.s - b.s || b.e - a.e);
    let cluster = [], end = -1;
    const flush = () => { const n = cluster.reduce((m, x) => Math.max(m, x.col + 1), 1); cluster.forEach(x => { x.cols = n; }); cluster = []; };
    list.forEach(it => {
      if (it.s >= end && cluster.length) { flush(); end = -1; }
      const used = cluster.filter(x => x.e > it.s).map(x => x.col);
      let c = 0; while (used.includes(c)) c++;
      it.col = c; cluster.push(it); end = Math.max(end, it.e);
    });
    flush();
  }
  function styleItem(el, it) {
    const cat = categoryOf(it);
    if (cat) { el.classList.add('gcal-cat'); el.style.setProperty('--gc', categoryColor(cat)); el.dataset.cat = cat; }
  }
  function mkItem(it, week) {
    const el = document.createElement('div');
    el.className = 'gcal-item' + (week ? ' gcal-wk' : '');
    el.dataset.gid = it.id; el.dataset.gdate = it.date;
    styleItem(el, it);
    el.title = it.title;
    el.innerHTML = week ? `<b>${esc(it.title)}</b>` : `<span class="gcal-tag">Google</span><b>${esc(it.title)}</b><small>${esc(fmtT(it.s))}${it.where ? ' \u00B7 ' + esc(it.where) : ''}</small>`;
    return el;
  }
  function paintDay() {
    if (typeof calendarGrid === 'undefined') return;
    if (!layer || !layer.isConnected) {
      layer = document.createElement('div'); layer.id = 'gcalLayer'; layer.className = 'gcal-layer';
      calendarGrid.appendChild(layer);
    }
    layer.innerHTML = '';
    let strip = $('gcalAllDay');
    const ds = selectedDate();
    const all = itemsOn(ds);
    const timed = all.filter(i => !i.allDay && clampM(i.e) > clampM(i.s) && i.e > DAY_START && i.s < DAY_END).map(i => Object.assign({}, i));
    layout(timed);
    timed.forEach(it => {
      const a = clampM(it.s), b = clampM(it.e), el = mkItem(it, false);
      el.style.top = (pxFromMinutes(a) + 1) + 'px';
      el.style.height = Math.max(SLOT_H - 4, pxFromMinutes(b) - pxFromMinutes(a) - 3) + 'px';
      const w = 44 / it.cols;
      el.style.width = w + '%'; el.style.right = (4 + (it.cols - 1 - it.col) * w) + '%';
      layer.appendChild(el);
    });
    const ad = all.filter(i => i.allDay);
    if (ad.length) {
      if (!strip) { strip = document.createElement('div'); strip.id = 'gcalAllDay'; strip.className = 'gcal-allday'; const w = $('calendarWrap'); w.parentNode.insertBefore(strip, w); }
      strip.innerHTML = '';
      ad.forEach(it => { const el = mkItem(it, true); el.classList.add('gcal-chip'); el.innerHTML = `<span class="gcal-tag">Google</span> ${esc(it.title)}`; strip.appendChild(el); });
    } else if (strip) strip.remove();
    ensureMonths([ds]);
  }

  /* ---------- drawing: Week view (read only) ---------- */
  function paintWeek() {
    const cols = document.querySelectorAll('#weekGrid .week-day-col');
    cols.forEach(col => {
      col.querySelectorAll('.gcal-item').forEach(n => n.remove());
      const ds = col.dataset.date; if (!ds) return;
      const timed = itemsOn(ds).filter(i => !i.allDay && i.e > DAY_START && i.s < DAY_END).map(i => Object.assign({}, i));
      layout(timed);
      timed.forEach(it => {
        const a = clampM(it.s), b = clampM(it.e), el = mkItem(it, true);
        const top = weekPxFromMinutes(a);
        el.style.top = top + 'px'; el.style.height = Math.max(10, weekPxFromMinutes(b) - top) + 'px';
        const w = 50 / it.cols; el.style.width = w + '%'; el.style.right = (1 + (it.cols - 1 - it.col) * w) + '%';
        col.appendChild(el);
      });
    });
    if (cols.length) ensureMonths([...cols].map(c => c.dataset.date).filter(Boolean));
  }

  /* ---------- details window ---------- */
  let overlay = null;
  function closeDetail() { if (overlay) { overlay.remove(); overlay = null; } }
  function openDetail(id, date) {
    const it = itemsOn(date).find(x => x.id === id); if (!it) return;
    closeDetail();
    const when = it.allDay ? 'All day' : `${fmtT(it.s)} \u2013 ${fmtT(it.e === 1440 ? 1440 : it.e)}`;
    const note = it.note.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 700);
    const cat = categoryOf(it);
    overlay = document.createElement('div'); overlay.className = 'shd-modal';
    overlay.innerHTML = `<div class="shd-sheet"><h2>${esc(it.title)}</h2>
      <p class="shd-hint">${esc(new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' }))} \u00B7 ${esc(when)}${cat ? ' \u00B7 ' + esc(cat) : ''}</p>
      ${it.where ? `<label>Where</label><div>${esc(it.where)}</div>` : ''}
      ${note ? `<label>Notes</label><div style="font-size:13px;line-height:1.45">${esc(note)}</div>` : ''}
      <p class="shd-hint">From Google Calendar. View only: change it in Google, then press Sync now.</p>
      <div class="shd-acts">${it.join ? `<a class="shd-btn shd-fill gcal-a" href="${esc(it.join)}" target="_blank" rel="noopener">Join meeting</a>` : ''}${it.link ? `<a class="shd-btn gcal-a" href="${esc(it.link)}" target="_blank" rel="noopener">Open in Google</a>` : ''}<span style="flex:1"></span><button type="button" class="shd-btn" id="gcalClose">Close</button></div></div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', e => { if (e.target === overlay) closeDetail(); });
    overlay.querySelector('#gcalClose').addEventListener('click', closeDetail);
  }
  // keep the timetable's own tap/drag handling away from Google items, then open the details
  ['pointerdown', 'mousedown', 'touchstart', 'pointerup', 'mouseup', 'touchend', 'dblclick', 'contextmenu'].forEach(ev => document.addEventListener(ev, e => {
    if (e.target.closest && e.target.closest('.gcal-item')) e.stopPropagation();
  }, true));
  document.addEventListener('click', e => {
    const el = e.target.closest && e.target.closest('.gcal-item'); if (!el) return;
    e.stopPropagation(); e.preventDefault();
    openDetail(el.dataset.gid, el.dataset.gdate);
  }, true);

  /* ---------- reconnect pill (only shown when Google needs a tap) ---------- */
  function paintBar() {
    let bar = $('gcalBar');
    if (!needReconnect || !onAccounts().length) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'gcalBar'; bar.className = 'gcal-bar';
      bar.innerHTML = '<span>Google Calendar needs a quick reconnect.</span><button type="button" class="secondary" id="gcalReconBtn">Reconnect</button>';
      const w = $('calendarWrap'); w.parentNode.insertBefore(bar, w);
      $('gcalReconBtn').addEventListener('click', async () => { await syncNow(); });
    }
  }

  /* ---------- sync ---------- */
  async function syncNow() {
    if (!onAccounts().length) { msg('Tick an email first.'); return; }
    msg('Syncing\u2026');
    tried = {};
    try { for (const a of onAccounts()) { dropToken(a.email); await tokenFor(a.email, true); } }
    catch (e) { msg(e.message === 'setup' ? 'Google setup is not finished yet.' : 'Google did not connect: ' + e.message); needReconnect = true; paintBar(); return; }
    needReconnect = false;
    await ensureMonths(visibleDates(), true);
    ensureMonths(neighbours(selectedDate()), true);
    lastSync = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    msg(needReconnect ? 'Could not reach Google.' : 'Synced at ' + lastSync + '.');
    paintDay(); paintWeek(); paintBar();
  }
  async function quietStart() {
    if (!onAccounts().length) return;
    for (const a of onAccounts()) { try { await tokenFor(a.email, false); } catch (e) { needReconnect = true; } }
    paintBar();
    if (!needReconnect) { await ensureMonths(visibleDates()); ensureMonths(neighbours(selectedDate())); }
  }

  /* ---------- Settings: General > Calendar controls ---------- */
  function drawAccounts() {
    const box = $('gcalAccts'); if (!box) return;
    box.innerHTML = '';
    if (!cfg.accounts.length) { const p = document.createElement('div'); p.className = 'gcal-empty'; p.textContent = 'No Google email yet. Press + Add calendar.'; box.appendChild(p); }
    cfg.accounts.forEach((a, i) => {
      const row = document.createElement('label'); row.className = 'gcal-row gcal-acct';
      row.innerHTML = `<span class="gcal-em">${esc(a.email)}</span><button type="button" class="gcal-x" title="Remove this email" data-i="${i}">&times;</button><input type="checkbox" ${a.on ? 'checked' : ''} data-i="${i}">`;
      box.appendChild(row);
    });
  }
  function bindSettings() {
    SETTINGS_VIEW_IDS.push('settingsGeneralView', 'settingsGoogleColoursView');
    $('openGeneralBtn').addEventListener('click', () => showSettingsView('settingsGeneralView'));
    $('backFromGeneralBtn').addEventListener('click', () => showSettingsView('settingsMainView'));
    $('gcalHead').addEventListener('click', () => {
      const b = $('gcalBody'), open = b.style.display === 'none';
      b.style.display = open ? 'block' : 'none'; $('gcalArrow').textContent = open ? '\u2304' : '\u203A';
    });
    $('gcalGoogleRow').addEventListener('click', () => {
      const b = $('gcalAccts'), open = b.style.display === 'none';
      b.style.display = open ? 'block' : 'none'; $('gcalGArrow').textContent = open ? '\u2304' : '\u203A';
    });
    $('gcalSyncBtn').addEventListener('click', syncNow);
    $('gcalAddBtn').addEventListener('click', async () => {
      msg('');
      try {
        const r = await askGoogle(null, 'select_account');
        const tmpKey = '__new';
        putToken(tmpKey, r.access_token, Number(r.expires_in));
        const prof = await (await fetch(API + 'calendars/primary?fields=id', { headers: { Authorization: 'Bearer ' + r.access_token } })).json();
        dropToken(tmpKey);
        const email = prof.id; if (!email) throw new Error('no email');
        putToken(email, r.access_token, Number(r.expires_in));
        let a = cfg.accounts.find(x => x.email === email);
        if (!a) { a = { email, on: true }; cfg.accounts.push(a); } else a.on = true;
        await saveCfg(); drawAccounts(); $('gcalAccts').style.display = 'block'; $('gcalGArrow').textContent = '\u2304';
        cache = {}; tried = {}; needReconnect = false; await ensureMonths(visibleDates(), true); paintDay(); paintWeek();
        msg('Added ' + email + '.');
      } catch (e) { msg(e.message === 'setup' ? 'Google setup is not finished yet (see the steps Claude gave you).' : 'Could not add: ' + e.message); }
    });
    $('gcalAccts').addEventListener('change', async e => {
      const cb = e.target.closest('input[type=checkbox]'); if (!cb) return;
      const a = cfg.accounts[Number(cb.dataset.i)]; if (!a) return;
      if (cb.checked) {
        try { await tokenFor(a.email, true); a.on = true; needReconnect = false; await saveCfg(); await ensureMonths(visibleDates(), true); msg(a.email + ' is on.'); }
        catch (err) { cb.checked = false; a.on = false; msg(err.message === 'setup' ? 'Google setup is not finished yet.' : 'Google did not connect: ' + err.message); }
      } else { a.on = false; await saveCfg(); msg(a.email + ' is off.'); }
      paintDay(); paintWeek(); paintBar();
    });
    $('gcalAccts').addEventListener('click', async e => {
      const x = e.target.closest('.gcal-x'); if (!x) return;
      e.preventDefault(); e.stopPropagation();
      const a = cfg.accounts[Number(x.dataset.i)]; if (!a) return;
      cfg.accounts.splice(Number(x.dataset.i), 1); dropToken(a.email);
      Object.keys(cache).forEach(k => { if (k.indexOf(a.email + '|') === 0) delete cache[k]; });
      await saveCfg(); drawAccounts(); paintDay(); paintWeek(); paintBar();
    });
    // Category > Google colour matching
    $('openGColoursBtn').addEventListener('click', () => { drawColourList(); showSettingsView('settingsGoogleColoursView'); });
    $('backFromGColoursBtn').addEventListener('click', () => showSettingsView('settingsCategoryMenuView'));
    // category form: optional Google colour (only unused ones)
    $('categoryFormSaveBtn').addEventListener('click', () => {
      const name = ($('categoryFormName').value || '').trim();
      const old = (editingCategoryIdx !== null && categories[editingCategoryIdx]) ? categories[editingCategoryIdx].name : null;
      const existed = categories.some(c => c.name.toLowerCase() === name.toLowerCase());
      if (!name || (old === null && existed) || (old !== null && old !== name && existed)) return; // timetable.js will show its own error
      const pick = formSel;
      setTimeout(() => {
        if (!categories.some(c => c.name === name)) return;
        Object.keys(cfg.map).forEach(g => { if (cfg.map[g] === old || cfg.map[g] === name) delete cfg.map[g]; });
        if (pick) cfg.map[pick] = name;
        saveCfg(); paintDay(); paintWeek();
      }, 0);
    }, true);
    const _show = showSettingsView;
    window.showSettingsView = showSettingsView = function (id) {
      _show.apply(this, arguments);
      if (id === 'settingsCategoryFormView') drawFormSw();
      if (id === 'settingsGeneralView') drawAccounts();
    };
  }
  function drawColourList() {
    const ul = $('gcalColourList'); ul.innerHTML = '';
    GCOL.forEach(([n, hex]) => {
      const used = Object.keys(cfg.map).filter(g => g !== n).map(g => cfg.map[g]);
      const li = document.createElement('li'); li.className = 'gcal-clr';
      li.innerHTML = `<span class="gcal-dot" style="background:${hex}"></span><span class="gcal-cn">${n}</span><span class="gcal-chip-c" style="background:${cfg.map[n] ? categoryColor(cfg.map[n]) : 'transparent'}"></span>
        <select><option value="">none</option>${categories.filter(c => !used.includes(c.name)).map(c => `<option${cfg.map[n] === c.name ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
      li.querySelector('select').addEventListener('change', async ev => {
        if (ev.target.value) cfg.map[n] = ev.target.value; else delete cfg.map[n];
        await saveCfg(); drawColourList(); paintDay(); paintWeek();
      });
      ul.appendChild(li);
    });
  }
  let formSel = '';
  function drawFormSw() {
    const cur = (editingCategoryIdx !== null && categories[editingCategoryIdx]) ? categories[editingCategoryIdx].name : null;
    formSel = (cur && Object.keys(cfg.map).find(g => cfg.map[g] === cur)) || '';
    const box = $('gcalFormSw'); box.innerHTML = '';
    const mk = (name, hex) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'gcal-sw' + (formSel === name ? ' on' : ''); b.title = name || 'none'; if (hex) b.style.background = hex; else { b.textContent = 'none'; b.classList.add('none'); } b.addEventListener('click', () => { formSel = name; box.querySelectorAll('.gcal-sw').forEach(x => x.classList.remove('on')); b.classList.add('on'); }); box.appendChild(b); };
    mk('', '');
    GCOL.forEach(([n, hex]) => { if (!cfg.map[n] || cfg.map[n] === cur) mk(n, hex); });
  }

  /* ---------- hook into timetable.js (no edits to that file) ---------- */
  const _renderEvents = renderEvents;
  window.renderEvents = renderEvents = function () { const r = _renderEvents.apply(this, arguments); paintDay(); return r; };
  const _renderWeekView = renderWeekView;
  window.renderWeekView = renderWeekView = async function () { const r = await _renderWeekView.apply(this, arguments); paintWeek(); return r; };
  const _init = init;
  window.init = init = async function () { await _init.apply(this, arguments); cache = {}; stamp = {}; tried = {}; inflight = {}; needReconnect = false; await loadCfg(); restore(); drawAccounts(); paintDay(); paintWeek(); quietStart(); };
  $('signOutBtn').addEventListener('click', () => { try { sessionStorage.removeItem('gcalTok'); localStorage.removeItem(lsKey()); } catch (e) {} cache = {}; cfg = { accounts: [], map: {} }; });
  bindSettings();
})();
