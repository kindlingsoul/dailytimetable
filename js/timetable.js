if (typeof FIREBASE_CONFIG === 'undefined') {
  document.write('<p style="font-family:monospace; padding:24px; color:#A8402F;">config.js not found (or didn\'t load) — see the setup comment near the top of this file, and the instructions inside config.js.</p>');
  throw new Error('FIREBASE_CONFIG missing — add config.js next to this HTML file.');
}

firebase.initializeApp(FIREBASE_CONFIG);
const auth = firebase.auth();
const db = firebase.firestore();
const googleProvider = new firebase.auth.GoogleAuthProvider();

let currentUid = null;
let liveUnsubscribers = []; // active onSnapshot listeners, torn down/rebuilt as needed

function stopAllLiveListeners() {
  liveUnsubscribers.forEach(unsub => { try { unsub(); } catch (e) {} });
  liveUnsubscribers = [];
}

// ---- Firestore-backed replacements for the old window.storage API ----
// Every planner value (a day's plan, recurring rules, category colours)
// is stored as one document at planners/{uid}/data/{key}, where {key}
// is the exact same string the app already used (e.g. "day:2026-07-30").

function dataCollection() {
  return db.collection('planners').doc(currentUid).collection('data');
}

async function dbGet(key) {
  const snap = await dataCollection().doc(key).get();
  if (!snap.exists) return null;
  return { key, value: snap.data().value };
}

async function dbSet(key, value) {
  await dataCollection().doc(key).set({ value, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
  return { key, value };
}

async function dbDelete(key) {
  await dataCollection().doc(key).delete();
  return { key, deleted: true };
}

async function dbList(prefix) {
  const snap = await dataCollection()
    .where(firebase.firestore.FieldPath.documentId(), '>=', prefix)
    .where(firebase.firestore.FieldPath.documentId(), '<', prefix + '\uf8ff')
    .get();
  const keys = [];
  snap.forEach(d => keys.push(d.id));
  return { keys };
}

// ---- Sign-in gate ----
const authGate = document.getElementById('authGate');
const appRoot = document.getElementById('appRoot');
const authError = document.getElementById('authError');

document.getElementById('signInBtn').addEventListener('click', async () => {
  authError.textContent = '';
  try {
    await auth.signInWithPopup(googleProvider);
  } catch (err) {
    authError.textContent = 'Sign-in failed — please try again.';
  }
});
document.getElementById('signOutBtn').addEventListener('click', () => {
  stopAllLiveListeners();
  if (window.Tracker) Tracker.stop(); // TRACKER
  auth.signOut();
});

auth.onAuthStateChanged((user) => {
  if (user) {
    currentUid = user.uid;
    authGate.style.display = 'none';
    appRoot.style.display = 'block';
    startApp();
  } else {
    currentUid = null;
    stopAllLiveListeners();
    authGate.style.display = 'flex';
    appRoot.style.display = 'none';
  }
});

/* ---------- Time model: minutes-from-midnight, 30-min grid, 6:00 AM to 12:00 AM ---------- */
const DAY_START = 6 * 60;
const DAY_END = 24 * 60;
const SLOT_MIN = 30;
const SLOT_H = 28; // px per 30-min slot
const TOTAL_H = ((DAY_END - DAY_START) / SLOT_MIN) * SLOT_H;
const VPAD = 14; // px breathing room so the first/last hour labels aren't clipped

const BOUNDARIES = [];
for (let m = DAY_START; m <= DAY_END; m += SLOT_MIN) BOUNDARIES.push(m);

function formatTime(mins) {
  const wrapped = ((mins % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  const period = h < 12 ? 'AM' : 'PM';
  let display = h % 12;
  if (display === 0) display = 12;
  return mm === 0 ? `${display}:00 ${period}` : `${display}:${String(mm).padStart(2, '0')} ${period}`;
}
function boundaryLabel(m) { return m === 1440 ? '12:00 AM' : formatTime(m); }
function pxFromMinutes(m) { return VPAD + ((m - DAY_START) / SLOT_MIN) * SLOT_H; }

const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const orderedWeekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Starting point only — used to seed the editable category list the very
// first time the app runs. After that, the saved 'categories' list (which
// the person can add to, rename, recolour, or delete from) is authoritative.
const DEFAULT_CATEGORIES = [
  { name: 'Work', color: '#3B6EA5' },
  { name: 'Meeting', color: '#D9622B' },
  { name: 'Study', color: '#3E8E7E' },
  { name: 'Exercise', color: '#6B4FA0' },
  { name: 'Personal', color: '#B3455B' },
  { name: 'Break', color: '#8A8371' },
  { name: 'Other', color: '#4A4A4A' }
];
let categories = []; // [{ name, color }] — the live, editable list; loaded in init()

function categoryColor(name) {
  const c = categories.find(c => c.name === name);
  return c ? c.color : '#4A4A4A'; // fallback grey for an entry saved under a category that's since been renamed/deleted
}
async function saveCategories() {
  try { await dbSet('categories', JSON.stringify(categories)); }
  catch (err) { statusMsg.textContent = 'Could not save categories — please try again.'; }
}
async function loadCategories() {
  try {
    const result = await dbGet('categories');
    if (result && result.value) { categories = JSON.parse(result.value); return; }
  } catch (err) { /* fall through to defaults below */ }
  // First run (or the read failed): start from the built-in defaults, but
  // carry over any colours saved under the old, pre-custom-categories format.
  let legacyColors = {};
  try {
    const legacy = await dbGet('category-colors');
    if (legacy && legacy.value) legacyColors = JSON.parse(legacy.value);
  } catch (err) { /* no legacy data — fine */ }
  categories = DEFAULT_CATEGORIES.map(c => ({ name: c.name, color: legacyColors[c.name] || c.color }));
  await saveCategories(); // persist immediately so this migration only ever runs once
}

// Rebuilds the category <option> lists used by the event drawer and the
// recurring-event form. Called on load and after any create/edit/delete.
function renderCategorySelectOptions() {
  [drawerCategory, recurCategorySel].forEach(sel => {
    const prevValue = sel.value;
    sel.innerHTML = '';
    categories.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.name; opt.textContent = c.name;
      sel.appendChild(opt);
    });
    if (categories.some(c => c.name === prevValue)) sel.value = prevValue;
  });
}

/* ---------- Blocked date ranges (e.g. "Overseas trip") ---------- */
// [{ id, start: 'YYYY-MM-DD', end: 'YYYY-MM-DD', label, color, locked }]
// 'locked' ranges block timetable editing for the days they cover; unlocked
// ranges are just a visual label — either way, days you've already saved
// are untouched.
let blockedRanges = [];

async function loadBlockedRanges() {
  try {
    const result = await dbGet('blocked-ranges');
    blockedRanges = (result && result.value) ? JSON.parse(result.value) : [];
  } catch (err) { blockedRanges = []; }
}
async function saveBlockedRanges() {
  try { await dbSet('blocked-ranges', JSON.stringify(blockedRanges)); }
  catch (err) { statusMsg.textContent = 'Could not save blocked dates — please try again.'; }
}
// dateStr and range.start/end are all 'YYYY-MM-DD', so plain string
// comparison sorts chronologically correctly — no Date parsing needed.
function getLockedRangeForDate(dateStr) {
  return blockedRanges.find(r => r.locked && dateStr >= r.start && dateStr <= r.end) || null;
}
function getAnyRangeForDate(dateStr) {
  return blockedRanges.find(r => dateStr >= r.start && dateStr <= r.end) || null;
}
function hexToRgbTriplet(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
  if (!m) return '168,64,47';
  return `${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)}`;
}

/* ============================================================
   LOCATION, WEATHER & PUBLIC HOLIDAYS
   Weather: Open-Meteo (no API key needed, https://open-meteo.com)
   Holidays: Nager.Date (no API key needed, https://date.nager.at)
   Both are free public APIs callable straight from the browser — no
   backend needed, which matters since this is a static GitHub Pages site.
   ============================================================ */
const COUNTRY_LOCATIONS = [
  { code: 'SG', name: 'Singapore', lat: 1.3521, lon: 103.8198 },
  { code: 'MY', name: 'Malaysia', lat: 3.1390, lon: 101.6869 },
  { code: 'ID', name: 'Indonesia', lat: -6.2088, lon: 106.8456 },
  { code: 'TH', name: 'Thailand', lat: 13.7563, lon: 100.5018 },
  { code: 'VN', name: 'Vietnam', lat: 21.0278, lon: 105.8342 },
  { code: 'PH', name: 'Philippines', lat: 14.5995, lon: 120.9842 },
  { code: 'JP', name: 'Japan', lat: 35.6762, lon: 139.6503 },
  { code: 'KR', name: 'South Korea', lat: 37.5665, lon: 126.9780 },
  { code: 'CN', name: 'China', lat: 39.9042, lon: 116.4074 },
  { code: 'HK', name: 'Hong Kong', lat: 22.3193, lon: 114.1694 },
  { code: 'TW', name: 'Taiwan', lat: 25.0330, lon: 121.5654 },
  { code: 'IN', name: 'India', lat: 28.6139, lon: 77.2090 },
  { code: 'AU', name: 'Australia', lat: -35.2809, lon: 149.1300 },
  { code: 'NZ', name: 'New Zealand', lat: -41.2865, lon: 174.7762 },
  { code: 'GB', name: 'United Kingdom', lat: 51.5072, lon: -0.1276 },
  { code: 'IE', name: 'Ireland', lat: 53.3498, lon: -6.2603 },
  { code: 'FR', name: 'France', lat: 48.8566, lon: 2.3522 },
  { code: 'DE', name: 'Germany', lat: 52.5200, lon: 13.4050 },
  { code: 'ES', name: 'Spain', lat: 40.4168, lon: -3.7038 },
  { code: 'PT', name: 'Portugal', lat: 38.7223, lon: -9.1393 },
  { code: 'IT', name: 'Italy', lat: 41.9028, lon: 12.4964 },
  { code: 'NL', name: 'Netherlands', lat: 52.3676, lon: 4.9041 },
  { code: 'BE', name: 'Belgium', lat: 50.8503, lon: 4.3517 },
  { code: 'CH', name: 'Switzerland', lat: 46.9480, lon: 7.4474 },
  { code: 'AT', name: 'Austria', lat: 48.2082, lon: 16.3738 },
  { code: 'SE', name: 'Sweden', lat: 59.3293, lon: 18.0686 },
  { code: 'NO', name: 'Norway', lat: 59.9139, lon: 10.7522 },
  { code: 'DK', name: 'Denmark', lat: 55.6761, lon: 12.5683 },
  { code: 'FI', name: 'Finland', lat: 60.1699, lon: 24.9384 },
  { code: 'PL', name: 'Poland', lat: 52.2297, lon: 21.0122 },
  { code: 'CZ', name: 'Czechia', lat: 50.0755, lon: 14.4378 },
  { code: 'GR', name: 'Greece', lat: 37.9838, lon: 23.7275 },
  { code: 'TR', name: 'Turkey', lat: 39.9334, lon: 32.8597 },
  { code: 'AE', name: 'United Arab Emirates', lat: 24.4539, lon: 54.3773 },
  { code: 'SA', name: 'Saudi Arabia', lat: 24.7136, lon: 46.6753 },
  { code: 'IL', name: 'Israel', lat: 31.7683, lon: 35.2137 },
  { code: 'EG', name: 'Egypt', lat: 30.0444, lon: 31.2357 },
  { code: 'ZA', name: 'South Africa', lat: -25.7479, lon: 28.2293 },
  { code: 'NG', name: 'Nigeria', lat: 9.0765, lon: 7.3986 },
  { code: 'KE', name: 'Kenya', lat: -1.2921, lon: 36.8219 },
  { code: 'US', name: 'United States', lat: 38.9072, lon: -77.0369 },
  { code: 'CA', name: 'Canada', lat: 45.4215, lon: -75.6972 },
  { code: 'MX', name: 'Mexico', lat: 19.4326, lon: -99.1332 },
  { code: 'BR', name: 'Brazil', lat: -15.8267, lon: -47.9218 },
  { code: 'AR', name: 'Argentina', lat: -34.6037, lon: -58.3816 },
  { code: 'CL', name: 'Chile', lat: -33.4489, lon: -70.6693 },
  { code: 'CO', name: 'Colombia', lat: 4.7110, lon: -74.0721 },
  { code: 'PE', name: 'Peru', lat: -12.0464, lon: -77.0428 }
];

const DEFAULT_LOCATION = COUNTRY_LOCATIONS[0]; // Singapore
let appLocation = DEFAULT_LOCATION;

async function loadLocation() {
  try {
    const result = await dbGet('location');
    appLocation = (result && result.value) ? JSON.parse(result.value) : DEFAULT_LOCATION;
  } catch (err) { appLocation = DEFAULT_LOCATION; }
}
async function saveLocation() {
  try { await dbSet('location', JSON.stringify(appLocation)); }
  catch (err) { statusMsg.textContent = 'Could not save location — please try again.'; }
}

// WMO weather codes, as used by Open-Meteo — https://open-meteo.com/en/docs
const WEATHER_ICONS = {
  0: '\u2600\uFE0F', 1: '\uD83C\uDF24\uFE0F', 2: '\u26C5', 3: '\u2601\uFE0F',
  45: '\uD83C\uDF2B\uFE0F', 48: '\uD83C\uDF2B\uFE0F',
  51: '\uD83C\uDF26\uFE0F', 53: '\uD83C\uDF26\uFE0F', 55: '\uD83C\uDF26\uFE0F',
  56: '\uD83C\uDF27\uFE0F', 57: '\uD83C\uDF27\uFE0F',
  61: '\uD83C\uDF27\uFE0F', 63: '\uD83C\uDF27\uFE0F', 65: '\uD83C\uDF27\uFE0F',
  66: '\uD83C\uDF27\uFE0F', 67: '\uD83C\uDF27\uFE0F',
  71: '\u2744\uFE0F', 73: '\u2744\uFE0F', 75: '\u2744\uFE0F', 77: '\u2744\uFE0F',
  80: '\uD83C\uDF26\uFE0F', 81: '\uD83C\uDF27\uFE0F', 82: '\u26C8\uFE0F',
  85: '\uD83C\uDF28\uFE0F', 86: '\uD83C\uDF28\uFE0F',
  95: '\u26C8\uFE0F', 96: '\u26C8\uFE0F', 99: '\u26C8\uFE0F'
};
function weatherIconFor(code) { return WEATHER_ICONS[code] || '\uD83C\uDF21\uFE0F'; }

// Cached in memory only (not persisted) — cheap to refetch each session,
// and weather/holiday data goes stale anyway.
let weatherByDate = {};   // 'YYYY-MM-DD' -> { code, max, min }
let weatherFetchedAt = 0;
let holidaysByYear = {};  // '2026' -> { 'YYYY-MM-DD': 'Holiday name' }

async function fetchWeather() {
  if (weatherFetchedAt && (Date.now() - weatherFetchedAt) < 30 * 60 * 1000) return weatherByDate; // reuse for 30 min
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${appLocation.lat}&longitude=${appLocation.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=16`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('weather request failed');
    const data = await resp.json();
    const byDate = {};
    (data.daily && data.daily.time || []).forEach((dateStr, i) => {
      byDate[dateStr] = {
        code: data.daily.weather_code[i],
        max: Math.round(data.daily.temperature_2m_max[i]),
        min: Math.round(data.daily.temperature_2m_min[i])
      };
    });
    weatherByDate = byDate;
    weatherFetchedAt = Date.now();
  } catch (err) {
    // Offline, or the API hiccuped — just show nothing rather than breaking the page.
    weatherByDate = {};
    weatherFetchedAt = Date.now(); // still avoid hammering it again immediately
  }
  return weatherByDate;
}

async function fetchHolidaysForYear(year) {
  if (holidaysByYear[year]) return holidaysByYear[year];
  try {
    const resp = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/${appLocation.code}`);
    if (!resp.ok) throw new Error('holiday request failed');
    const data = await resp.json();
    const map = {};
    (data || []).forEach(h => { map[h.date] = h.localName || h.name; });
    holidaysByYear[year] = map;
  } catch (err) {
    holidaysByYear[year] = {}; // country not covered, or offline — degrade quietly
  }
  return holidaysByYear[year];
}
function holidayNameForDate(dateStr) {
  const year = dateStr.slice(0, 4);
  return (holidaysByYear[year] || {})[dateStr] || null;
}

/* ---------- DOM refs ---------- */
const calendarWrap = document.getElementById('calendarWrap');
const calendarAxis = document.getElementById('calendarAxis');
const calendarGrid = document.getElementById('calendarGrid');
const linesLayer = document.getElementById('linesLayer');
const eventsLayer = document.getElementById('eventsLayer');

const calendarDate = document.getElementById('calendarDate');
const weekdayDisplay = document.getElementById('weekdayDisplay');
const monthDisplay = document.getElementById('monthDisplay');
const yearDisplay = document.getElementById('yearDisplay');
const dateTab = document.getElementById('dateTab');
const miniCalLabel = document.getElementById('miniCalLabel');
const miniCalGrid = document.getElementById('miniCalGrid');
const statusMsg = document.getElementById('statusMsg');
const checkList = document.getElementById('checkList');
const checkInput = document.getElementById('checkInput');

const eventDrawer = document.getElementById('eventDrawer');
const drawerStart = document.getElementById('drawerStart');
const drawerEnd = document.getElementById('drawerEnd');
const drawerCategory = document.getElementById('drawerCategory');
const drawerActivity = document.getElementById('drawerActivity');
const drawerNote = document.getElementById('drawerNote');
const drawerError = document.getElementById('drawerError');
const drawerNoteWrap = document.getElementById('drawerNoteWrap');
const drawerNoteToggle = document.getElementById('drawerNoteToggle');
const drawerRepeatWrap = document.getElementById('drawerRepeatWrap');
const drawerRepeatToggle = document.getElementById('drawerRepeatToggle');
const drawerWeekdayPicks = document.getElementById('drawerWeekdayPicks');
const repeatLabel1 = document.getElementById('repeatLabel1');
const repeatNum = document.getElementById('repeatNum');
const repeatUnit = document.getElementById('repeatUnit');
const repeatForWrap = document.getElementById('repeatForWrap');
const repeatNum2 = document.getElementById('repeatNum2');
const repeatUnit2 = document.getElementById('repeatUnit2');
const repeatHint1 = document.getElementById('repeatHint1');
const repeatHint2 = document.getElementById('repeatHint2');
let drawerAnchorY = 0;
let repeatLastUnit = 'weeks';

orderedWeekdays.forEach(day => {
  const label = document.createElement('label');
  label.innerHTML = `<input type="checkbox" value="${day}"> ${day.slice(0, 3)}`;
  drawerWeekdayPicks.appendChild(label);
});

function positionDrawer() {
  const margin = 12;
  const h = eventDrawer.offsetHeight;
  let top = drawerAnchorY + margin;
  if (top + h > window.innerHeight - margin) top = drawerAnchorY - h - margin;
  top = Math.max(margin, Math.min(top, window.innerHeight - h - margin));
  eventDrawer.style.top = top + 'px';
}

function setNoteOpen(open) {
  drawerNoteWrap.style.display = open ? 'flex' : 'none';
  drawerNoteToggle.classList.toggle('active', open);
  drawerNoteToggle.textContent = open ? '\u2212 Note' : '+ Note';
}
function setRepeatOpen(open) {
  drawerRepeatWrap.style.display = open ? 'block' : 'none';
  drawerRepeatToggle.classList.toggle('active', open);
  if (open) updateRepeatUI();
}
drawerNoteToggle.addEventListener('click', () => {
  setNoteOpen(drawerNoteWrap.style.display === 'none');
  positionDrawer();
});
drawerRepeatToggle.addEventListener('click', () => {
  setRepeatOpen(drawerRepeatWrap.style.display === 'none');
  positionDrawer();
});

function prettyDate(str) {
  const [y, m, d] = str.split('-');
  return `${Number(d)} ${monthNames[Number(m) - 1].slice(0, 3)} ${y}`;
}

// Last day of "repeat for N units", counted from the day on screen.
function repeatBaseStr() {
  if (editingRecurIdx !== null) {
    const r = recurringRules[editingRecurIdx];
    return (r && r.from) || currentDateStr();
  }
  return currentDateStr();
}
function repeatEndDate(n, unit) {
  if (unit === 'forever') return null;
  const [y, m, d] = repeatBaseStr().split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (unit === 'days') dt.setDate(dt.getDate() + n);
  if (unit === 'weeks') dt.setDate(dt.getDate() + n * 7);
  if (unit === 'months') dt.setMonth(dt.getMonth() + n);
  if (unit === 'years') dt.setFullYear(dt.getFullYear() + n);
  dt.setDate(dt.getDate() - 1);
  return dateToStr(dt);
}

// Start times for an "every N hours" event, kept inside the day.
function hourlyStartTimes(start, end, everyHours) {
  const dur = end - start;
  const times = [];
  if (!(everyHours > 0) || dur <= 0 || everyHours * 60 < dur) return times;
  for (let t = start; t + dur <= DAY_END && times.length < 48; t += everyHours * 60) {
    times.push(Math.round(t));
  }
  return times;
}

function updateRepeatUI() {
  const unit = repeatUnit.value;
  const hourly = unit === 'hours';
  if (unit !== repeatLastUnit) {
    if (hourly) { repeatNum.value = 2; repeatNum.step = '0.5'; repeatNum.min = '0.5'; }
    else if (repeatLastUnit === 'hours') { repeatNum.value = 4; repeatNum.step = '1'; repeatNum.min = '1'; }
    repeatLastUnit = unit;
  }
  repeatForWrap.style.display = hourly ? 'block' : 'none';
  repeatLabel1.textContent = hourly ? 'Repeat every' : 'Repeat for';
  repeatNum.style.display = unit === 'forever' ? 'none' : 'block';
  repeatNum2.style.display = repeatUnit2.value === 'forever' ? 'none' : 'block';

  const startText = prettyDate(repeatBaseStr());
  const endText = (n, u) => {
    if (u === 'forever') return 'no end date';
    if (!(n >= 1)) return 'enter a number of 1 or more';
    return 'ends ' + prettyDate(repeatEndDate(n, u));
  };
  if (hourly) {
    const n = parseFloat(repeatNum.value);
    const s = Number(drawerStart.value), en = Number(drawerEnd.value);
    if (!(n > 0)) repeatHint1.textContent = 'Enter an interval above 0';
    else if (en <= s) repeatHint1.textContent = 'Set an end time after the start time';
    else if (n * 60 < en - s) repeatHint1.textContent = 'The gap must be at least as long as the event';
    else {
      const ts = hourlyStartTimes(s, en, n);
      repeatHint1.textContent = ts.length + ' a day: ' + ts.slice(0, 4).map(formatTime).join(', ') + (ts.length > 4 ? ' \u2026' : '');
    }
    repeatHint2.textContent = `Starts ${startText} \u00B7 ` + endText(parseInt(repeatNum2.value, 10), repeatUnit2.value);
  } else {
    repeatHint1.textContent = `Starts ${startText} \u00B7 ` + endText(parseInt(repeatNum.value, 10), unit);
    repeatHint2.textContent = '';
  }
  positionDrawer();
}
[repeatNum, repeatNum2].forEach(el => el.addEventListener('input', updateRepeatUI));
[repeatUnit, repeatUnit2].forEach(el => el.addEventListener('change', updateRepeatUI));
[drawerStart, drawerEnd].forEach(el => el.addEventListener('change', () => {
  if (drawerRepeatWrap.style.display !== 'none') updateRepeatUI();
}));

// Turns the Repeat section into a saved recurring rule, or an error message.
function buildRuleFromDrawer({ start, end, category, activity, note }) {
  const weekdays = Array.from(drawerWeekdayPicks.querySelectorAll('input:checked')).map(cb => cb.value);
  if (weekdays.length === 0) return { error: 'Pick at least one day to repeat on.' };
  const unit = repeatUnit.value;
  const rule = { activity, start, end, category, weekdays, note, from: currentDateStr() };
  if (unit === 'hours') {
    const n = parseFloat(repeatNum.value);
    if (!(n > 0)) return { error: 'Enter how many hours between repeats.' };
    if (Math.abs(n * 2 - Math.round(n * 2)) > 1e-9) return { error: 'Use steps of half an hour, like 1, 1.5 or 2.' };
    if (n * 60 < end - start) return { error: 'The gap between repeats must be at least as long as the event.' };
    rule.everyHours = n;
    if (repeatUnit2.value !== 'forever') {
      const n2 = parseInt(repeatNum2.value, 10);
      if (!(n2 >= 1)) return { error: 'Enter how long to keep repeating.' };
      rule.until = repeatEndDate(n2, repeatUnit2.value);
    }
  } else if (unit !== 'forever') {
    const n = parseInt(repeatNum.value, 10);
    if (!(n >= 1)) return { error: `Enter how many ${unit} to repeat for.` };
    rule.until = repeatEndDate(n, unit);
  }
  return { rule };
}

/* ---------- Build static calendar chrome (axis + gridlines) ---------- */
calendarAxis.style.height = (TOTAL_H + VPAD * 2) + 'px';
calendarGrid.style.height = (TOTAL_H + VPAD * 2) + 'px';

BOUNDARIES.forEach(m => {
  const top = pxFromMinutes(m);
  const line = document.createElement('div');
  line.className = 'grid-line ' + (m % 60 === 0 ? 'hour-line' : 'half-line');
  line.style.top = top + 'px';
  linesLayer.appendChild(line);

  if (m % 60 === 0 && m < DAY_END) {
    const label = document.createElement('div');
    label.className = 'axis-label';
    label.style.top = top + 'px';
    label.textContent = boundaryLabel(m);
    calendarAxis.appendChild(label);
  }
});

BOUNDARIES.forEach(m => {
  const opt1 = document.createElement('option'); opt1.value = m; opt1.textContent = boundaryLabel(m);
  drawerStart.appendChild(opt1);
  const opt2 = document.createElement('option'); opt2.value = m; opt2.textContent = boundaryLabel(m);
  drawerEnd.appendChild(opt2);
});
// Category options for drawerCategory/recurCategorySel are populated by
// renderCategorySelectOptions() once the saved category list loads in init().

/* ---------- State ---------- */
let events = [];       // {id, start, end, category, activity, note}
let checklist = [];
let recurringRules = []; // {weekdays, start, end, category, activity}
let editingId = null;
let uidCounter = 1;
function nextId() { return 'ev' + (Date.now()) + '-' + (uidCounter++); }

/* ---------- Rendering events ---------- */
function renderEvents() {
  eventsLayer.innerHTML = '';
  events.slice().sort((a, b) => a.start - b.start).forEach(ev => {
    const block = document.createElement('div');
    block.className = 'event-block';
    block.dataset.id = ev.id;
    block.style.top = (pxFromMinutes(ev.start) + 2) + 'px';
    block.style.height = Math.max(SLOT_H - 4, pxFromMinutes(ev.end) - pxFromMinutes(ev.start) - 4) + 'px';
    block.style.background = categoryColor(ev.category);
    block.innerHTML = `
      <button type="button" class="ev-delete" data-id="${ev.id}">&times;</button>
      <span class="ev-activity">${ev.activity || ev.category}${ev.note ? '<span class="ev-note-dots">&hellip;</span>' : ''}</span>
      <div class="resize-handle" data-id="${ev.id}"></div>
    `;
    eventsLayer.appendChild(block);
  });
}

/* ---------- Drawer ---------- */
function openDrawer(ev, anchorY) {
  editingId = ev.id || null;
  drawerStart.value = ev.start;
  drawerEnd.value = ev.end;
  drawerCategory.value = ev.category;
  drawerActivity.value = ev.activity || '';
  drawerNote.value = ev.note || '';
  drawerError.textContent = '';
  setNoteOpen(!!ev.note);
  drawerWeekdayPicks.querySelectorAll('input').forEach(cb => {
    cb.checked = (cb.value === weekdayDisplay.textContent);
  });
  repeatUnit.value = 'weeks'; repeatLastUnit = 'weeks';
  repeatNum.value = 4; repeatNum.step = '1'; repeatNum.min = '1';
  repeatUnit2.value = 'weeks'; repeatNum2.value = 4;
  setRepeatOpen(false);
  document.getElementById('drawerDelete').style.display = editingId ? 'inline-block' : 'none';
  eventDrawer.style.display = 'block';
  drawerAnchorY = (typeof anchorY === 'number') ? anchorY : window.innerHeight / 2;
  positionDrawer();
}
function closeDrawer() {
  eventDrawer.style.display = 'none';
  editingId = null;
  editingRecurIdx = null;
  drawerRepeatToggle.style.display = '';
  document.getElementById('drawerModeLabel').style.display = 'none';
}

document.getElementById('drawerCancel').addEventListener('click', closeDrawer);

document.getElementById('drawerSave').addEventListener('click', async () => {
  const editingRule = editingRecurIdx !== null;
  if (!editingRule && currentDayLocked) { statusMsg.textContent = `This day is locked (${currentDayLockLabel}) — timetable editing is disabled.`; closeDrawer(); return; }
  const start = Number(drawerStart.value);
  const end = Number(drawerEnd.value);
  if (end <= start) { drawerError.textContent = 'End time must be after start time.'; positionDrawer(); return; }
  const category = drawerCategory.value;
  const activity = drawerActivity.value.trim() || category;
  const note = drawerNote.value;

  let newRule = null;
  if (editingRule || drawerRepeatToggle.classList.contains('active')) {
    const result = buildRuleFromDrawer({ start, end, category, activity, note });
    if (result.error) { drawerError.textContent = result.error; positionDrawer(); return; }
    newRule = result.rule;
  }
  drawerError.textContent = '';

  // Editing an existing recurring event from the list
  if (editingRule) {
    const old = recurringRules[editingRecurIdx];
    if (!old) { closeDrawer(); return; }
    if (old.from) newRule.from = old.from; else delete newRule.from;
    recurringRules[editingRecurIdx] = newRule;
    expandedRecurCats.add(category);
    closeDrawer();
    renderRecurringList();
    await saveRecurringRules();
    statusMsg.textContent = `Updated "${activity}".`;
    return;
  }

  if (editingId) {
    const idx = events.findIndex(e => e.id === editingId);
    if (idx > -1) events[idx] = { id: editingId, start, end, category, activity, note };
  } else {
    events.push({ id: nextId(), start, end, category, activity, note });
  }
  // An hourly repeat also fills in the rest of today's slots
  if (newRule && newRule.everyHours && newRule.weekdays.includes(weekdayDisplay.textContent)) {
    hourlyStartTimes(start, end, newRule.everyHours).slice(1).forEach(t => {
      events.push({ id: nextId(), start: t, end: t + (end - start), category, activity, note });
    });
  }
  renderEvents();
  closeDrawer();
  scheduleAutoSave();

  if (newRule) {
    recurringRules.push(newRule);
    expandedRecurCats.add(category);
    renderRecurringList();
    await saveRecurringRules();
  }
});

document.getElementById('drawerDelete').addEventListener('click', () => {
  if (currentDayLocked) { statusMsg.textContent = `This day is locked (${currentDayLockLabel}) — timetable editing is disabled.`; closeDrawer(); return; }
  if (editingId) events = events.filter(e => e.id !== editingId);
  renderEvents();
  closeDrawer();
  scheduleAutoSave();
});

/* ---------- Creating a new event by clicking empty grid space ---------- */
function minutesFromClientY(clientY) {
  const rect = calendarGrid.getBoundingClientRect();
  const y = clientY - rect.top - VPAD;   // subtract the top padding
  let minutes = DAY_START + (y / SLOT_H) * SLOT_MIN;
  minutes = Math.floor(minutes / SLOT_MIN) * SLOT_MIN;   // floor, not round
  return Math.max(DAY_START, Math.min(DAY_END - SLOT_MIN, minutes));
}

let suppressGridClick = false;

calendarGrid.addEventListener('click', (e) => {
  if (suppressGridClick) { suppressGridClick = false; return; }
  if (currentDayLocked) { statusMsg.textContent = `This day is locked (${currentDayLockLabel}) — timetable editing is disabled.`; return; }
  if (e.target !== calendarGrid && e.target !== linesLayer && e.target !== eventsLayer) return;
  const start = minutesFromClientY(e.clientY);
    openDrawer({ start, end: Math.min(DAY_END, start + 30), category: categories[0] ? categories[0].name : 'Other', activity: '', note: '' }, e.clientY);
});

/* ---------- Dragging & resizing existing blocks ---------- */
// A block has touch-action:none (see CSS), so the browser never scrolls it
// natively — that's what let a real hold-then-drag lose the race against
// the browser's own scroll gesture before. Instead: if a touch starts on a
// block and moves before the hold completes, WE scroll the container
// ourselves in JS, giving us full, reliable control either way. Mouse
// users are unaffected — dragging there still starts instantly.
const TOUCH_HOLD_MS = 400;        // how long a touch must hold still before drag/resize arms — raise (e.g. 600–800) if you still get accidental drags, lower if it feels sluggish
const TOUCH_MOVE_CANCEL_PX = 10;  // finger movement past this, before the hold completes, is treated as a scroll swipe and cancels the hold

let dragState = null;   // { id, mode: 'move'|'resize', startY, origStart, origEnd, moved }
let pendingTouch = null; // { id, mode, target, blockEl, pointerId, startX, startY, origStart, origEnd, timer }
let touchScrollState = null; // { pointerId, lastY } — active once a pending touch turns into a manual scroll

function clearPendingTouch() {
  if (pendingTouch) {
    clearTimeout(pendingTouch.timer);
    pendingTouch = null;
  }
}

function endDragVisuals(id) {
  const blockEl = eventsLayer.querySelector(`.event-block[data-id="${id}"]`);
  if (blockEl) blockEl.classList.remove('touch-armed');
}

eventsLayer.addEventListener('pointerdown', (e) => {
  if (currentDayLocked) return;
  const id = e.target.dataset.id;
  if (!id) return;
  const ev = events.find(x => x.id === id);
  if (!ev) return;

  if (e.target.classList.contains('ev-delete')) return; // handled by its own click
  const mode = e.target.classList.contains('resize-handle') ? 'resize' : 'move';

  if (e.pointerType === 'mouse') {
    dragState = { id, mode, startY: e.clientY, origStart: ev.start, origEnd: ev.end, moved: false };
    try { e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId); } catch (err) {}
    return;
  }

  // Touch or pen: arm the drag only after a brief hold-still, so a normal
  // scroll swipe starting on a block isn't mistaken for a drag.
  clearPendingTouch();
  touchScrollState = null;
  const blockEl = e.target.closest('.event-block');
  const target = e.target;
  const pointerId = e.pointerId;
  pendingTouch = {
    id, mode, target, blockEl, pointerId,
    startX: e.clientX, startY: e.clientY,
    origStart: ev.start, origEnd: ev.end,
    timer: setTimeout(() => {
      if (!pendingTouch) return;
      dragState = { id: pendingTouch.id, mode: pendingTouch.mode, startY: pendingTouch.startY, origStart: pendingTouch.origStart, origEnd: pendingTouch.origEnd, moved: false };
      try { target.setPointerCapture && target.setPointerCapture(pointerId); } catch (err) {}
      if (blockEl) blockEl.classList.add('touch-armed');
      if (navigator.vibrate) { try { navigator.vibrate(12); } catch (err) {} } // small buzz confirming the hold registered, where supported
      pendingTouch = null;
    }, TOUCH_HOLD_MS)
  };
});

document.addEventListener('pointermove', (e) => {
  if (pendingTouch && e.pointerId === pendingTouch.pointerId) {
    e.preventDefault(); // touch-action:none means the browser won't scroll on its own — we decide what happens
    const dx = e.clientX - pendingTouch.startX;
    const dy = e.clientY - pendingTouch.startY;
    if (Math.sqrt(dx * dx + dy * dy) > TOUCH_MOVE_CANCEL_PX) {
      // Confirmed scroll intent, not a hold — take over scrolling manually
      // since the browser was never going to do it for us here.
      const pointerId = pendingTouch.pointerId;
      clearPendingTouch();
      touchScrollState = { pointerId, lastY: e.clientY };
    }
    return;
  }
  if (touchScrollState && e.pointerId === touchScrollState.pointerId) {
    e.preventDefault();
    calendarWrap.scrollTop -= (e.clientY - touchScrollState.lastY);
    touchScrollState.lastY = e.clientY;
    suppressGridClick = true; // this gesture was a scroll, not a tap — don't open the drawer on release
    return;
  }
  if (!dragState) return;
  e.preventDefault(); // block scrolling for the rest of this gesture now that a drag is actually underway
  const deltaY = e.clientY - dragState.startY;
  if (Math.abs(deltaY) > 3) dragState.moved = true;
  const deltaMin = Math.round(deltaY / SLOT_H) * SLOT_MIN;
  const ev = events.find(x => x.id === dragState.id);
  if (!ev) return;

  if (dragState.mode === 'move') {
    const duration = dragState.origEnd - dragState.origStart;
    let newStart = dragState.origStart + deltaMin;
    newStart = Math.max(DAY_START, Math.min(DAY_END - duration, newStart));
    ev.start = newStart;
    ev.end = newStart + duration;
  } else {
    let newEnd = dragState.origEnd + deltaMin;
    newEnd = Math.max(dragState.origStart + SLOT_MIN, Math.min(DAY_END, newEnd));
    ev.end = newEnd;
  }
  renderEvents();
}, { passive: false });

function finishDrag() {
  clearPendingTouch();
  touchScrollState = null;
  if (dragState) {
    if (dragState.moved) {
      suppressGridClick = true;
      scheduleAutoSave();
    }
    endDragVisuals(dragState.id);
  }
  dragState = null;
}
document.addEventListener('pointerup', finishDrag);
document.addEventListener('pointercancel', finishDrag);

eventsLayer.addEventListener('click', (e) => {
  if (currentDayLocked) { statusMsg.textContent = `This day is locked (${currentDayLockLabel}) — timetable editing is disabled.`; return; }
  if (e.target.classList.contains('ev-delete')) {
    const id = e.target.dataset.id;
    events = events.filter(x => x.id !== id);
    renderEvents();
    suppressGridClick = true;
    scheduleAutoSave();
    return;
  }
  const block = e.target.closest('.event-block');
  if (!block) return;
  if (suppressGridClick) return; // this click was the end of a drag, not a tap
  const ev = events.find(x => x.id === block.dataset.id);
    if (ev) openDrawer(ev, e.clientY);
});

/* ---------- Date / weekday controls ---------- */
function pad(n) { return String(n).padStart(2, '0'); }
const now = new Date();
calendarDate.value = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

function getParts() {
  const [y, m, d] = calendarDate.value.split('-');
  return { y, m, d };
}
function currentKey() {
  const { y, m, d } = getParts();
  return `day:${y}-${m}-${d}`;
}
const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function updateDateDisplay() {
  const { y, m, d } = getParts();
  const label = `${d}/${m}/${y}`;
  dateTab.textContent = label;
  monthDisplay.textContent = monthNames[Number(m) - 1];
  yearDisplay.textContent = y;
  const weekdayIdx = new Date(Number(y), Number(m) - 1, Number(d)).getDay();
  weekdayDisplay.textContent = weekdayNames[weekdayIdx];
}

/* ---------- Checklist ---------- */
function escapeAttr(str) {
  return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

let editingCheckIdx = null;

// "Workout x2" (also x3, *2, ×2, 2x, 2*) = a to-do that needs that many taps. Returns { text, need }.
function parseTodoCount(raw) {
  const t = String(raw).trim();
  const m = t.match(/^(.*\S)\s+(?:[x×*]\s*([2-9])|([2-9])\s*[x×*])$/i);
  if (!m) return { text: t, need: 0 };
  return { text: m[1].trim(), need: Number(m[2] || m[3]) };
}
function todoCountBadge(item) {
  return item.need > 1 ? ` <span class="count-badge">${item.done ? item.need : (item.got || 0)}/${item.need}</span>` : '';
}

// Ticked to-dos drop into a "Completed (n)" section under the list. Open/closed is remembered while the page is open.
let completedOpen = false;
function renderChecklist() {
  checkList.innerHTML = '';
  const completedUl = document.createElement('ul');
  completedUl.className = 'completed-list';
  checklist.forEach((item, idx) => {
    const li = document.createElement('li');
    li.dataset.idx = idx;
    if (idx === editingCheckIdx) {
      li.className = 'check-item editing';
      li.innerHTML = `
        <span class="check-drag-handle-spacer"></span>
        <input type="checkbox" ${item.done ? 'checked' : ''} disabled>
        <input type="text" class="check-edit-input" id="check-edit-${idx}" value="${escapeAttr(item.text + (item.need > 1 ? ' x' + item.need : ''))}">
        <div class="check-actions">
          <button class="stamp check-edit-save" data-idx="${idx}">Save</button>
          <button class="secondary check-edit-cancel" data-idx="${idx}">Cancel</button>
        </div>
      `;
    } else if (item.status === 'rescheduled') {
      li.className = 'check-item rescheduled';
      li.innerHTML = `
        <span class="check-drag-handle" title="Drag to reorder">&#10495;</span>
        <span class="resched-flag">&#8594; ${item.rescheduledTo}</span>
        <span class="check-text">${item.text}</span>
        <div class="check-actions">
          <button class="edit-btn" data-idx="${idx}">Edit</button>
          <button class="remove-btn" data-idx="${idx}">Remove</button>
        </div>
      `;
    } else {
      li.className = 'check-item' + (item.done ? ' done' : (item.got > 0 ? ' partial' : ''));
      li.innerHTML = `
        <span class="check-drag-handle" title="Drag to reorder">&#10495;</span>
        <input type="checkbox" ${item.done ? 'checked' : ''} data-idx="${idx}">
        ${item.repeatId ? '<span class="repeat-flag" title="Repeating to-do">&#128257;</span>' : ''}
        <span class="check-text">${item.text}${todoCountBadge(item)}</span>
        <div class="check-actions">
          <button class="edit-btn" data-idx="${idx}">Edit</button>
          <button class="resched-btn" data-idx="${idx}">Reschedule</button>
          <button class="goal-link-btn" data-idx="${idx}">${item.goalLink ? 'Goal &#10003;' : 'Goal'}</button>
          <button class="habit-link-btn" data-idx="${idx}">${item.habitLink ? 'Habit &#10003;' : 'Habit'}</button>
          <button class="repeat-open repeat-btn" data-idx="${idx}">${item.repeatId ? 'Repeat &#10003;' : 'Repeat'}</button>
          <button class="remove-btn" data-idx="${idx}">Remove</button>
        </div>
        <div class="resched-inline" id="resched-inline-${idx}" style="display:none;">
          <input type="date" id="resched-date-${idx}">
          <button class="stamp resched-confirm" data-idx="${idx}">Confirm</button>
          <button class="secondary resched-cancel" data-idx="${idx}">Cancel</button>
        </div>
      `;
    }
    const inCompleted = item.done && item.status !== 'rescheduled';
    (inCompleted ? completedUl : checkList).appendChild(li);
  });
  if (completedUl.children.length) {
    const editingDone = editingCheckIdx !== null && completedUl.querySelector(`.check-item[data-idx="${editingCheckIdx}"]`);
    const open = completedOpen || !!editingDone;
    const section = document.createElement('li');
    section.className = 'check-completed' + (open ? ' open' : '');
    section.innerHTML = `<button type="button" class="completed-toggle" aria-expanded="${open}">Completed (${completedUl.children.length}) <span aria-hidden="true">${open ? '&#9662;' : '&#9656;'}</span></button>`;
    completedUl.style.display = open ? '' : 'none';
    section.appendChild(completedUl);
    checkList.appendChild(section);
  }
  if (editingCheckIdx !== null) {
    const input = document.getElementById(`check-edit-${editingCheckIdx}`);
    if (input) { input.focus(); input.select(); }
  }
  if (window.TaskRepeats) TaskRepeats.afterRender(); // TRACKER: re-opens a Repeat panel after redraw
  if (window.Tracker) Tracker.afterChecklistRender(); // TRACKER: goal tags and the "link to goal" panel
}

async function pushChecklistItemToDay(targetDateStr, text) {
  const targetKey = `day:${targetDateStr}`;
  const [ty, tm, td] = targetDateStr.split('-');
  let targetData = null;
  try {
    const result = await dbGet(targetKey);
    if (result && result.value) targetData = JSON.parse(result.value);
  } catch (err) {
    targetData = null; // no saved plan yet for that date — normal, we'll create one below
  }
  if (!targetData) {
    const weekdayIdx = new Date(Number(ty), Number(tm) - 1, Number(td)).getDay();
    targetData = { weekday: weekdayNames[weekdayIdx], date: `${td}/${tm}/${ty}`, events: [], checklist: [] };
  }
  targetData.checklist = targetData.checklist || [];
  targetData.checklist.push({ text, done: false });
  try {
    await dbSet(targetKey, JSON.stringify(targetData));
    await refreshSavedDays();
  } catch (err) {
    statusMsg.textContent = 'Could not reschedule — please try again.';
  }
}

async function rescheduleItem(idx, targetDateStr) {
  const item = checklist[idx];
  if (!item) return;
  const [ty, tm, td] = targetDateStr.split('-');
  item.status = 'rescheduled';
  item.rescheduledTo = `${td}/${tm}/${ty}`;
  renderChecklist();
  await pushChecklistItemToDay(targetDateStr, item.text);
  await saveDay();
  statusMsg.textContent = `Moved "${item.text}" to ${item.rescheduledTo}.`;
}

function saveChecklistEdit(idx) {
  const input = document.getElementById(`check-edit-${idx}`);
  if (!input) return;
  const parsed = parseTodoCount(input.value);
  const text = parsed.text;
  if (!text) { statusMsg.textContent = 'Task text can\'t be empty.'; return; }
  checklist[idx].text = text;
  if (parsed.need !== (checklist[idx].need || 0)) {
    if (parsed.need) { checklist[idx].need = parsed.need; checklist[idx].got = Math.min(checklist[idx].got || 0, parsed.need - 1); }
    else { delete checklist[idx].need; delete checklist[idx].got; }
  }
  editingCheckIdx = null;
  renderChecklist();
  scheduleAutoSave();
}

checkList.addEventListener('click', (e) => {
  const idx = Number(e.target.dataset.idx);
  if (e.target.matches('input[type="checkbox"]')) {
    const it = checklist[idx];
    if (it.need > 1) {
      // A counted to-do: each tap is one of the set. Only the last tap ticks it (and pays); unticking steps back to need-1.
      if (e.target.checked) {
        it.got = (it.got || 0) + 1;
        if (it.got < it.need) { renderChecklist(); scheduleAutoSave(); return; }
        it.done = true;
      } else {
        it.done = false; it.got = it.need - 1;
      }
    } else it.done = e.target.checked;
    // TRACKER: give the to-do a lasting id, then pay (or take back) its 5 coins
    if (!checklist[idx].id) checklist[idx].id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    if (window.Tracker) Tracker.onTaskToggle(currentDateStr(), checklist[idx]);
    renderChecklist();
    scheduleAutoSave();
  } else if (e.target.closest('.completed-toggle')) {
    completedOpen = !completedOpen;
    renderChecklist();
  } else if (e.target.classList.contains('remove-btn')) {
    // TRACKER: a repeating to-do asks "just this day or stop repeating"
    if (checklist[idx].repeatId && window.TaskRepeats) { TaskRepeats.askRemove(idx); return; }
    if (window.Tracker) Tracker.onTaskRemoved(currentDateStr(), checklist[idx]);
    if (editingCheckIdx === idx) editingCheckIdx = null;
    checklist.splice(idx, 1);
    renderChecklist();
    scheduleAutoSave();
  } else if (e.target.classList.contains('edit-btn')) {
    editingCheckIdx = idx;
    renderChecklist();
  } else if (e.target.classList.contains('check-edit-save')) {
    saveChecklistEdit(idx);
  } else if (e.target.classList.contains('check-edit-cancel')) {
    editingCheckIdx = null;
    renderChecklist();
  } else if (e.target.classList.contains('resched-btn')) {
    const inline = document.getElementById(`resched-inline-${idx}`);
    inline.style.display = inline.style.display === 'none' ? 'flex' : 'none';
  } else if (e.target.classList.contains('resched-cancel')) {
    document.getElementById(`resched-inline-${idx}`).style.display = 'none';
  } else if (e.target.classList.contains('resched-confirm')) {
    const dateInput = document.getElementById(`resched-date-${idx}`);
    if (!dateInput.value) { statusMsg.textContent = 'Pick a date first.'; return; }
    rescheduleItem(idx, dateInput.value);
  }
});
checkList.addEventListener('keydown', (e) => {
  if (!e.target.classList.contains('check-edit-input')) return;
  const idx = Number(e.target.id.replace('check-edit-', ''));
  if (e.key === 'Enter') { e.preventDefault(); saveChecklistEdit(idx); }
  else if (e.key === 'Escape') { e.preventDefault(); editingCheckIdx = null; renderChecklist(); }
});

/* ---- Drag-to-reorder via the dedicated handle ---- */
// A dedicated handle (rather than the whole row) means no scroll/drag
// ambiguity on touch — only a touch that starts on the handle itself can
// ever begin a reorder, so it can start instantly with no hold delay, and
// a swipe anywhere else on the row or page still scrolls normally.
let checklistDragIdx = null;
let checklistDragPointerId = null;

checkList.addEventListener('pointerdown', (e) => {
  const handle = e.target.closest('.check-drag-handle');
  if (!handle) return;
  const li = handle.closest('.check-item');
  if (!li) return;
  checklistDragIdx = Number(li.dataset.idx);
  checklistDragPointerId = e.pointerId;
  li.classList.add('dragging');
  try { handle.setPointerCapture && handle.setPointerCapture(e.pointerId); } catch (err) {}
  e.preventDefault();
});

document.addEventListener('pointermove', (e) => {
  if (checklistDragIdx === null || e.pointerId !== checklistDragPointerId) return;
  e.preventDefault();
  // Only the rows in the main list can be dragged past (ticked ones live in the Completed section).
  // Rows carry their position in the saved list (data-idx), which can skip numbers.
  const others = Array.from(checkList.querySelectorAll(':scope > .check-item')).filter(row => Number(row.dataset.idx) !== checklistDragIdx);
  let targetIdx;
  let before = null;
  for (let i = 0; i < others.length; i++) {
    const rect = others[i].getBoundingClientRect();
    if (e.clientY < rect.top + rect.height / 2) { before = Number(others[i].dataset.idx); break; }
  }
  if (before !== null) targetIdx = before > checklistDragIdx ? before - 1 : before;
  else if (others.length) { const last = Number(others[others.length - 1].dataset.idx); targetIdx = (last > checklistDragIdx ? last - 1 : last) + 1; }
  else targetIdx = checklistDragIdx;
  if (targetIdx !== checklistDragIdx) {
    const [moved] = checklist.splice(checklistDragIdx, 1);
    checklist.splice(targetIdx, 0, moved);
    checklistDragIdx = targetIdx;
    renderChecklist();
    const draggedLi = checkList.querySelector(`.check-item[data-idx="${targetIdx}"]`);
    if (draggedLi) draggedLi.classList.add('dragging');
  }
});

function finishChecklistDrag(e) {
  if (checklistDragIdx === null || e.pointerId !== checklistDragPointerId) return;
  const li = checkList.querySelector('.check-item.dragging');
  if (li) li.classList.remove('dragging');
  checklistDragIdx = null;
  checklistDragPointerId = null;
  scheduleAutoSave();
}
document.addEventListener('pointerup', finishChecklistDrag);
document.addEventListener('pointercancel', finishChecklistDrag);

document.getElementById('addCheckBtn').addEventListener('click', () => {
  const text = checkInput.value.trim();
  if (!text) return;
  const parsed = parseTodoCount(text);
  const newItem = { text: parsed.text, done: false };
  if (parsed.need) { newItem.need = parsed.need; newItem.got = 0; }
  checklist.push(newItem);
  checkInput.value = '';
  renderChecklist();
  scheduleAutoSave();
});
checkInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') document.getElementById('addCheckBtn').click(); });

function wireToggle(toggleId, bodyId) {
  const toggle = document.getElementById(toggleId);
  const body = document.getElementById(bodyId);
  toggle.addEventListener('click', () => {
    const isOpen = body.style.display !== 'none';
    body.style.display = isOpen ? 'none' : 'block';
    toggle.setAttribute('aria-expanded', String(!isOpen));
  });
}

/* ---------- Recurring events ---------- */
wireToggle('recurringToggle', 'recurringBody');
const settingsBtn = document.getElementById('settingsBtn');
const settingsPanel = document.getElementById('settingsPanel');

const SETTINGS_VIEW_IDS = ['settingsMainView', 'settingsLocationView', 'settingsCategoryMenuView', 'settingsCategoryColoursView', 'settingsCategoryFormView', 'settingsRepeatView'];
function showSettingsView(viewId) {
  SETTINGS_VIEW_IDS.forEach(id => {
    document.getElementById(id).style.display = (id === viewId) ? 'block' : 'none';
  });
}

function openSettingsPanel() {
  showSettingsView('settingsMainView');
  resetDeleteRangeUI();
  settingsPanel.style.display = 'block';
  settingsBtn.setAttribute('aria-expanded', 'true');
}
function closeSettingsPanel() {
  settingsPanel.style.display = 'none';
  settingsBtn.setAttribute('aria-expanded', 'false');
  openCategoryKebabIdx = null;
  deleteConfirmCategoryIdx = null;
}
settingsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const isOpen = settingsPanel.style.display !== 'none';
  if (isOpen) closeSettingsPanel(); else openSettingsPanel();
});
document.addEventListener('click', (e) => {
  if (settingsPanel.style.display === 'none') return;
  if (!settingsPanel.contains(e.target) && e.target !== settingsBtn) { closeSettingsPanel(); return; }
  // Close an open category "⋮" menu when tapping anywhere else in the panel
  // (clicks inside the list itself never reach here — see stopPropagation below)
  if (openCategoryKebabIdx !== null && !e.target.closest('#categoryManageList')) {
    openCategoryKebabIdx = null;
    renderCategoryManageList();
  }
});

/* ---- Settings navigation: Settings -> Category -> (Category colours | Create new category) ---- */
document.getElementById('openCategoryMenuBtn').addEventListener('click', () => showSettingsView('settingsCategoryMenuView'));

/* ---- Location settings ---- */
const locationSelect = document.getElementById('locationSelect');
COUNTRY_LOCATIONS.forEach(loc => {
  const opt = document.createElement('option');
  opt.value = loc.code;
  opt.textContent = loc.name;
  locationSelect.appendChild(opt);
});
document.getElementById('openLocationMenuBtn').addEventListener('click', () => {
  locationSelect.value = appLocation.code;
  showSettingsView('settingsLocationView');
});
document.getElementById('backFromLocationBtn').addEventListener('click', () => showSettingsView('settingsMainView'));
document.getElementById('locationSaveBtn').addEventListener('click', async () => {
  const chosen = COUNTRY_LOCATIONS.find(l => l.code === locationSelect.value);
  if (!chosen) return;
  appLocation = chosen;
  await saveLocation();
  // Cached data was fetched for the old location — throw it out so the next
  // lookup goes out for the new one instead of showing stale weather/holidays.
  weatherByDate = {};
  weatherFetchedAt = 0;
  holidaysByYear = {};
  statusMsg.textContent = `Location set to ${chosen.name}.`;
  showSettingsView('settingsMainView');
  updateDayWeatherHoliday();
  if (document.getElementById('weekViewSection').style.display !== 'none') renderWeekView();
});

document.getElementById('backFromCategoryMenuBtn').addEventListener('click', () => showSettingsView('settingsMainView'));
document.getElementById('openCategoryColoursBtn').addEventListener('click', () => {
  openCategoryKebabIdx = null;
  deleteConfirmCategoryIdx = null;
  renderCategoryManageList();
  showSettingsView('settingsCategoryColoursView');
});
document.getElementById('backFromColoursBtn').addEventListener('click', () => showSettingsView('settingsCategoryMenuView'));
document.getElementById('openCategoryCreateBtn').addEventListener('click', beginCreateCategory);
document.getElementById('backFromCategoryFormBtn').addEventListener('click', () => showSettingsView('settingsCategoryMenuView'));
document.getElementById('categoryFormCancelBtn').addEventListener('click', () => showSettingsView('settingsCategoryMenuView'));

/* ---- Category management: list with a "⋮" menu per row (Edit / Delete) ---- */
let openCategoryKebabIdx = null;   // which row's "⋮" menu is open, if any
let deleteConfirmCategoryIdx = null; // which row is showing its inline "delete this?" confirm
let editingCategoryIdx = null;     // null = the form is creating a new category; a number = editing that index

function renderCategoryManageList() {
  const list = document.getElementById('categoryManageList');
  list.innerHTML = '';
  if (categories.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'recurring-empty';
    empty.textContent = 'No categories yet — create one to get started.';
    list.appendChild(empty);
    return;
  }
  categories.forEach((cat, idx) => {
    const li = document.createElement('li');
    if (deleteConfirmCategoryIdx === idx) {
      li.className = 'category-manage-item category-delete-confirm';
      li.innerHTML = `
        <div class="category-delete-confirm-text">Delete "${cat.name}"? Days already saved keep their old label and colour, but "${cat.name}" won't be offered as a choice anymore.</div>
        <div class="settings-actions">
          <button class="secondary category-delete-cancel" data-idx="${idx}">Cancel</button>
          <button class="stamp category-delete-confirm-btn" data-idx="${idx}">Delete</button>
        </div>
      `;
      list.appendChild(li);
      return;
    }
    const isMenuOpen = openCategoryKebabIdx === idx;
    li.className = 'category-manage-item';
    li.innerHTML = `
      <span class="rec-swatch" style="background:${cat.color}"></span>
      <span class="category-manage-name">${cat.name}</span>
      <button type="button" class="icon-btn category-kebab-btn" data-idx="${idx}" aria-expanded="${isMenuOpen}">&#8942;</button>
    `;
    list.appendChild(li);
    if (isMenuOpen) {
      // Rendered as a normal in-flow row right under the category it belongs
      // to (not an absolutely positioned popup), so it can't get clipped by
      // the list's own scrollbar regardless of panel size.
      const actionsLi = document.createElement('li');
      actionsLi.className = 'category-inline-actions';
      actionsLi.innerHTML = `
        <button type="button" class="secondary category-edit-btn" data-idx="${idx}">Edit</button>
        <button type="button" class="category-delete-btn" data-idx="${idx}">Delete</button>
      `;
      list.appendChild(actionsLi);
    }
  });
}

document.getElementById('categoryManageList').addEventListener('click', (e) => {
  e.stopPropagation(); // this handler rebuilds the list's HTML, which detaches the clicked element — without this, the outside-click-closes-panel listener sees a "detached" target and closes the whole panel
  const kebabBtn = e.target.closest('.category-kebab-btn');
  if (kebabBtn) {
    const idx = Number(kebabBtn.dataset.idx);
    openCategoryKebabIdx = (openCategoryKebabIdx === idx) ? null : idx;
    renderCategoryManageList();
    return;
  }
  if (e.target.classList.contains('category-edit-btn')) {
    openCategoryKebabIdx = null;
    beginEditCategory(Number(e.target.dataset.idx));
    return;
  }
  if (e.target.classList.contains('category-delete-btn')) {
    openCategoryKebabIdx = null;
    deleteConfirmCategoryIdx = Number(e.target.dataset.idx);
    renderCategoryManageList();
    return;
  }
  if (e.target.classList.contains('category-delete-cancel')) {
    deleteConfirmCategoryIdx = null;
    renderCategoryManageList();
    return;
  }
  if (e.target.classList.contains('category-delete-confirm-btn')) {
    deleteCategory(Number(e.target.dataset.idx));
  }
});

async function deleteCategory(idx) {
  const removed = categories[idx];
  if (!removed) return;
  categories.splice(idx, 1);
  deleteConfirmCategoryIdx = null;
  await saveCategories();
  renderCategorySelectOptions();
  renderEvents();
  renderRecurringList();
  renderCategoryManageList();
  statusMsg.textContent = `Deleted "${removed.name}".`;
}

/* ---- Create / edit category form (shared) ---- */
const categoryFormName = document.getElementById('categoryFormName');
const categoryFormColorInput = document.getElementById('categoryFormColorInput');
const categoryFormSwatch = document.getElementById('categoryFormSwatch');
const categoryFormError = document.getElementById('categoryFormError');
const categoryFormTitle = document.getElementById('categoryFormTitle');
const categoryFormSaveBtn = document.getElementById('categoryFormSaveBtn');

categoryFormColorInput.addEventListener('input', (e) => {
  categoryFormSwatch.style.background = e.target.value;
});

function beginCreateCategory() {
  editingCategoryIdx = null;
  categoryFormTitle.textContent = 'Create new category';
  categoryFormName.value = '';
  categoryFormColorInput.value = '#3B6EA5';
  categoryFormSwatch.style.background = '#3B6EA5';
  categoryFormSaveBtn.textContent = 'Add category';
  categoryFormError.textContent = '';
  showSettingsView('settingsCategoryFormView');
}

function beginEditCategory(idx) {
  const cat = categories[idx];
  if (!cat) return;
  editingCategoryIdx = idx;
  categoryFormTitle.textContent = 'Edit category';
  categoryFormName.value = cat.name;
  categoryFormColorInput.value = cat.color;
  categoryFormSwatch.style.background = cat.color;
  categoryFormSaveBtn.textContent = 'Save changes';
  categoryFormError.textContent = '';
  showSettingsView('settingsCategoryFormView');
}

categoryFormSaveBtn.addEventListener('click', async () => {
  const name = categoryFormName.value.trim();
  const color = categoryFormColorInput.value;
  if (!name) { categoryFormError.textContent = 'Give the category a name.'; return; }
  const clash = categories.some((c, i) => c.name.toLowerCase() === name.toLowerCase() && i !== editingCategoryIdx);
  if (clash) { categoryFormError.textContent = 'A category with that name already exists.'; return; }
  categoryFormError.textContent = '';

  if (editingCategoryIdx !== null) {
    categories[editingCategoryIdx] = { name, color };
  } else {
    categories.push({ name, color });
  }
  await saveCategories();
  renderCategorySelectOptions();
  renderEvents();
  renderRecurringList();
  statusMsg.textContent = editingCategoryIdx !== null ? `Updated "${name}".` : `Added "${name}" as a new category.`;
  renderCategoryManageList();
  showSettingsView('settingsCategoryColoursView');
});

/* ---------- Delete past entries (date range) ---------- */
const deleteRangeFrom = document.getElementById('deleteRangeFrom');
const deleteRangeTo = document.getElementById('deleteRangeTo');
const deleteRangeSummary = document.getElementById('deleteRangeSummary');
const deleteRangeBtn = document.getElementById('deleteRangeBtn');
const deleteRangeCancelBtn = document.getElementById('deleteRangeCancelBtn');
let deleteRangeConfirmPending = false;

function datesInRange(fromStr, toStr) {
  const dates = [];
  let cur = new Date(fromStr + 'T00:00:00');
  const end = new Date(toStr + 'T00:00:00');
  while (cur <= end) {
    dates.push(`${cur.getFullYear()}-${pad(cur.getMonth() + 1)}-${pad(cur.getDate())}`);
    cur.setDate(cur.getDate() + 1);
  }
  return dates;
}

function resetDeleteRangeUI() {
  deleteRangeFrom.value = '';
  deleteRangeTo.value = '';
  deleteRangeSummary.textContent = '';
  deleteRangeConfirmPending = false;
  deleteRangeCancelBtn.style.display = 'none';
  deleteRangeBtn.disabled = true;
  deleteRangeBtn.textContent = 'Delete entries in range';
}

function updateDeleteRangeSummary() {
  deleteRangeConfirmPending = false;
  deleteRangeCancelBtn.style.display = 'none';
  deleteRangeBtn.textContent = 'Delete entries in range';

  const from = deleteRangeFrom.value;
  const to = deleteRangeTo.value;
  if (!from || !to) {
    deleteRangeSummary.textContent = '';
    deleteRangeBtn.disabled = true;
    return;
  }
  if (to < from) {
    deleteRangeSummary.textContent = 'The "To" date must be on or after "From".';
    deleteRangeBtn.disabled = true;
    return;
  }
  const dates = datesInRange(from, to);
  const savedCount = dates.filter(d => savedDatesSet.has(d)).length;
  deleteRangeSummary.textContent = `${dates.length} day${dates.length === 1 ? '' : 's'} selected \u2014 ${savedCount} ${savedCount === 1 ? 'has' : 'have'} a saved plan and would be deleted.`;
  deleteRangeBtn.disabled = savedCount === 0;
}
deleteRangeFrom.addEventListener('change', updateDeleteRangeSummary);
deleteRangeTo.addEventListener('change', updateDeleteRangeSummary);

deleteRangeCancelBtn.addEventListener('click', () => {
  deleteRangeConfirmPending = false;
  deleteRangeCancelBtn.style.display = 'none';
  updateDeleteRangeSummary();
});

// Two clicks required: the first arms the button and shows a plain-English
// count + a Cancel option; the second (on the same, now-armed button)
// actually deletes. This avoids depending on window.confirm(), which some
// embedded/sandboxed browser views silently suppress, making the button
// look unresponsive.
deleteRangeBtn.addEventListener('click', async () => {
  const from = deleteRangeFrom.value;
  const to = deleteRangeTo.value;
  if (!from || !to || to < from) return;
  const dates = datesInRange(from, to).filter(d => savedDatesSet.has(d));
  if (dates.length === 0) return;

  if (!deleteRangeConfirmPending) {
    deleteRangeConfirmPending = true;
    deleteRangeBtn.textContent = `Confirm delete of ${dates.length} day${dates.length === 1 ? '' : 's'}?`;
    deleteRangeCancelBtn.style.display = 'inline-block';
    return;
  }

  deleteRangeConfirmPending = false;
  deleteRangeCancelBtn.style.display = 'none';
  deleteRangeBtn.disabled = true;
  deleteRangeBtn.textContent = 'Deleting...';
  try {
    for (const d of dates) {
      await dbDelete(`day:${d}`);
    }
    await refreshSavedDays();
    const { y, m, d } = getParts();
    const currentDateStr = `${y}-${m}-${d}`;
    if (dates.includes(currentDateStr)) {
      await loadDay();
      attachCurrentDayListener();
    }
    statusMsg.textContent = `Deleted ${dates.length} saved day${dates.length === 1 ? '' : 's'}.`;
  } catch (err) {
    statusMsg.textContent = 'Could not delete some entries \u2014 please try again.';
  } finally {
    updateDeleteRangeSummary();
  }
});

const weekdayPicksEl = document.getElementById('weekdayPicks');
const recurStartSel = document.getElementById('recurStart');
const recurEndSel = document.getElementById('recurEnd');
const recurCategorySel = document.getElementById('recurCategory');
const recurActivityInput = document.getElementById('recurActivity');
const recurNoteInput = document.getElementById('recurNote');
const recurringListEl = document.getElementById('recurringList');

orderedWeekdays.forEach(day => {
  const label = document.createElement('label');
  label.innerHTML = `<input type="checkbox" value="${day}"> ${day.slice(0, 3)}`;
  weekdayPicksEl.appendChild(label);
});
BOUNDARIES.forEach(m => {
  const o1 = document.createElement('option'); o1.value = m; o1.textContent = boundaryLabel(m);
  recurStartSel.appendChild(o1);
  const o2 = document.createElement('option'); o2.value = m; o2.textContent = boundaryLabel(m);
  recurEndSel.appendChild(o2);
});
recurStartSel.value = 19 * 60; // 7:00 PM
recurEndSel.value = 21 * 60;   // 9:00 PM

let expandedRecurCats = new Set();
let editingRecurIdx = null;

function renderRecurringList() {
  recurringListEl.innerHTML = '';
  if (recurringRules.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'recurring-empty';
    empty.textContent = 'No recurring events yet — add one above.';
    recurringListEl.appendChild(empty);
    return;
  }
  const grouped = {};
  recurringRules.forEach((rule, idx) => {
    const cat = rule.category || 'Other';
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push({ rule, idx });
  });
  const orderedCats = categories.map(c => c.name).filter(name => grouped[name]);
  Object.keys(grouped).forEach(name => { if (!orderedCats.includes(name)) orderedCats.push(name); });

  orderedCats.forEach(catName => {
    const items = grouped[catName];
    const isOpen = expandedRecurCats.has(catName);
    const groupLi = document.createElement('li');
    groupLi.className = 'recurring-cat-group';
    groupLi.innerHTML = `
      <button type="button" class="recurring-cat-header" data-cat="${catName}" aria-expanded="${isOpen}">
        <span class="rec-swatch" style="background:${categoryColor(catName)}"></span>
        <span class="recurring-cat-name">${catName}</span>
        <span class="recurring-cat-count">${items.length}</span>
        <span class="chevron">${isOpen ? '\u25be' : '\u25b8'}</span>
      </button>
      <ul class="recurring-cat-items" style="display:${isOpen ? 'flex' : 'none'};"></ul>
    `;
    const itemsUl = groupLi.querySelector('.recurring-cat-items');
    items.forEach(({ rule, idx }) => {
      const li = document.createElement('li');
      li.className = 'recurring-item';
      li.innerHTML = `
        <div class="rec-info">
          ${rule.activity} &middot; ${boundaryLabel(rule.start)} \u2013 ${boundaryLabel(rule.end)}
                              <span class="rec-days">${rule.everyHours ? 'Every ' + rule.everyHours + (rule.everyHours === 1 ? ' hour' : ' hours') + ' &middot; ' : ''}${rule.weekdays.map(d => d.slice(0, 3)).join(', ')}${rule.until ? ' &middot; until ' + prettyDate(rule.until) : ''}${rule.note ? ' &middot; has note' : ''}</span>
        </div>
        <div class="rec-actions">
          <button class="edit-btn" data-idx="${idx}">Edit</button>
          <button class="remove-btn" data-idx="${idx}">Remove</button>
        </div>
      `;
      itemsUl.appendChild(li);
    });
    recurringListEl.appendChild(groupLi);
  });
}

function beginEditRecur(idx, anchorY) {
  const rule = recurringRules[idx];
  if (!rule) return;
  editingRecurIdx = idx;
  openDrawer({ start: rule.start, end: rule.end, category: rule.category, activity: rule.activity, note: rule.note || '' }, anchorY);

  drawerWeekdayPicks.querySelectorAll('input').forEach(cb => {
    cb.checked = rule.weekdays.includes(cb.value);
  });

  // Work out what the repeat boxes should show for this rule
  const base = rule.from || currentDateStr();
  const daysBetween = (a, b) => Math.max(1, Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000) + 1);
  if (rule.everyHours) {
    repeatUnit.value = 'hours'; repeatLastUnit = 'hours';
    repeatNum.value = rule.everyHours; repeatNum.step = '0.5'; repeatNum.min = '0.5';
    if (rule.until) { repeatUnit2.value = 'days'; repeatNum2.value = daysBetween(base, rule.until); }
    else { repeatUnit2.value = 'forever'; }
  } else if (rule.until) {
    repeatUnit.value = 'days'; repeatLastUnit = 'days';
    repeatNum.value = daysBetween(base, rule.until);
  } else {
    repeatUnit.value = 'forever'; repeatLastUnit = 'forever';
  }

  document.getElementById('drawerModeLabel').style.display = 'block';
  drawerRepeatToggle.style.display = 'none';
  document.getElementById('drawerDelete').style.display = 'none';
  setRepeatOpen(true);
  positionDrawer();
}

function endEditRecur() {
  editingRecurIdx = null;
  recurActivityInput.value = '';
  recurNoteInput.value = '';
  weekdayPicksEl.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = false);
  recurStartSel.value = 19 * 60;
  recurEndSel.value = 21 * 60;
  document.getElementById('addRecurBtn').textContent = 'Add';
  document.getElementById('cancelRecurEditBtn').style.display = 'none';
  document.getElementById('recurError').textContent = '';
}
document.getElementById('cancelRecurEditBtn').addEventListener('click', endEditRecur);
async function saveRecurringRules() {
  try { await dbSet('recurring-rules', JSON.stringify(recurringRules)); }
  catch (err) { statusMsg.textContent = 'Could not save recurring event — please try again.'; }
}
async function loadRecurringRules() {
  try {
    const result = await dbGet('recurring-rules');
    recurringRules = (result && result.value) ? JSON.parse(result.value) : [];
  } catch (err) { recurringRules = []; }
  renderRecurringList();
}
document.getElementById('addRecurBtn').addEventListener('click', async () => {
  const recurError = document.getElementById('recurError');
  const activity = recurActivityInput.value.trim();
  const start = Number(recurStartSel.value);
  const end = Number(recurEndSel.value);
  const category = recurCategorySel.value;
  const note = recurNoteInput.value.trim();
  const weekdays = Array.from(weekdayPicksEl.querySelectorAll('input[type="checkbox"]:checked')).map(cb => cb.value);

  if (!activity) { recurError.textContent = 'Give the recurring event an activity name.'; return; }
  if (weekdays.length === 0) { recurError.textContent = 'Pick at least one day of the week.'; return; }
  if (end <= start) { recurError.textContent = 'End time must be after start time.'; return; }
  recurError.textContent = '';

  const ruleData = { activity, start, end, category, weekdays, note };
    if (editingRecurIdx !== null) {
    const old = recurringRules[editingRecurIdx];
    if (old && old.from) ruleData.from = old.from;
    if (old && old.until) ruleData.until = old.until;
    if (old && old.everyHours) ruleData.everyHours = old.everyHours;
  }
  const wasEditing = editingRecurIdx !== null;

  if (wasEditing) {
    recurringRules[editingRecurIdx] = ruleData;
  } else {
    expandedRecurCats.add(category);
    recurringRules.push(ruleData);
  }
  endEditRecur();
  renderRecurringList();
  await saveRecurringRules();

  if (!wasEditing && !currentDayIsSaved && ruleData.weekdays.includes(weekdayDisplay.textContent)) {
    events.push({
      id: nextId(),
      start: ruleData.start,
      end: ruleData.end,
      category: ruleData.category,
      activity: ruleData.activity,
      note: ruleData.note || ''
    });
    renderEvents();
    statusMsg.textContent = `Added "${ruleData.activity}" to today's view — save this day to keep it, or change the block to override.`;
  } else if (wasEditing) {
    statusMsg.textContent = `Updated "${ruleData.activity}".`;
  }
});
recurringListEl.addEventListener('click', async (e) => {
  const header = e.target.closest('.recurring-cat-header');
  if (header) {
    const cat = header.dataset.cat;
    if (expandedRecurCats.has(cat)) expandedRecurCats.delete(cat); else expandedRecurCats.add(cat);
    renderRecurringList();
    return;
  }
  if (e.target.classList.contains('edit-btn')) {
    beginEditRecur(Number(e.target.dataset.idx), e.clientY);
    return;
  }
  if (e.target.classList.contains('remove-btn')) {
    const idx = Number(e.target.dataset.idx);
    if (editingRecurIdx !== null) closeDrawer(); // array indices shift after a removal — safest to drop out of edit mode
    recurringRules.splice(idx, 1);
    renderRecurringList();
    await saveRecurringRules();
  }
});

function ruleAppliesOn(rule, weekday, dateStr) {
  if (!rule.weekdays.includes(weekday)) return false;
  if (rule.from && dateStr < rule.from) return false;
  if (rule.until && dateStr > rule.until) return false;
  return true;
}
function ruleOccurrences(rule) {
  if (rule.everyHours) {
    const dur = rule.end - rule.start;
    const times = hourlyStartTimes(rule.start, rule.end, rule.everyHours);
    if (times.length) return times.map(t => ({ start: t, end: t + dur }));
  }
  return [{ start: rule.start, end: rule.end }];
}
function applyRecurringDefaults(weekday, dateStr) {
  recurringRules.forEach(rule => {
    if (!ruleAppliesOn(rule, weekday, dateStr)) return;
    ruleOccurrences(rule).forEach(o => {
      events.push({
        id: nextId(), start: o.start, end: o.end,
        category: rule.category, activity: rule.activity, note: rule.note || ''
      });
    });
  });
}

/* ---------- Save / load / clear day ---------- */
function clearForm() {
  events = [];
  checklist = [];
  renderEvents();
  renderChecklist();
  closeDrawer();
}

let currentDayIsSaved = false;
let currentDayLocked = false;
let currentDayLockLabel = '';

function updateDayLockBanner() {
  const banner = document.getElementById('dayLockBanner');
  const range = getAnyRangeForDate(currentDateStr());
  if (range) {
    banner.style.background = range.color || '#A8402F';
    banner.textContent = (range.locked ? '\uD83D\uDD12 ' : '') + range.label
      + (range.locked ? ' — timetable editing is disabled for this day.' : '');
    banner.style.display = 'block';
  } else {
    banner.style.display = 'none';
  }
}

// Shows the public holiday (if any) and weather forecast (if the date falls
// within the ~16-day window Open-Meteo can forecast) for the day on screen.
async function updateDayWeatherHoliday() {
  const dateStr = currentDateStr();
  const year = dateStr.slice(0, 4);
  const [holidays, weather] = await Promise.all([fetchHolidaysForYear(year), fetchWeather()]);
  if (currentDateStr() !== dateStr) return; // the person navigated to a different day while this was loading
  const el = document.getElementById('dayWeatherHoliday');
  const holidayName = holidays[dateStr];
  const w = weather[dateStr];
  const parts = [];
  if (holidayName) parts.push(`<span class="holiday-flag">${escapeAttr(holidayName)}</span>`);
  if (w) parts.push(`${weatherIconFor(w.code)} ${w.max}\u00B0 / ${w.min}\u00B0 in ${appLocation.name}`);
  if (parts.length === 0) { el.style.display = 'none'; return; }
  el.innerHTML = parts.join(' &nbsp;&middot;&nbsp; ');
  el.style.display = 'block';
}

async function loadDay() {
  updateDateDisplay();
  statusMsg.textContent = 'Loading...';
  const key = currentKey();
  const weekday = weekdayDisplay.textContent;
  const lockRange = getLockedRangeForDate(currentDateStr());
  currentDayLocked = !!lockRange;
  currentDayLockLabel = lockRange ? lockRange.label : '';
  updateDayLockBanner();
  updateDayWeatherHoliday(); // fire-and-forget — a network fetch shouldn't block the rest of the day loading
  try {
    const result = await dbGet(key);
    if (result && result.value) {
      const data = JSON.parse(result.value);
      events = data.events || [];
      checklist = data.checklist || [];
      if (window.TaskRepeats) TaskRepeats.apply(currentDateStr(), checklist); // TRACKER: repeating to-dos
      currentDayIsSaved = true;
      renderEvents();
      renderChecklist();
      closeDrawer();
      const { y, m, d } = getParts();
      statusMsg.textContent = `Loaded saved plan for ${d}/${m}/${y}`;
    } else {
      clearForm();
      currentDayIsSaved = false;
      applyRecurringDefaults(weekday, currentDateStr());
      if (window.TaskRepeats && TaskRepeats.apply(currentDateStr(), checklist)) renderChecklist(); // TRACKER
      renderEvents();
      statusMsg.textContent = 'No saved plan yet — showing your recurring defaults for ' + weekday + '.';
    }
  } catch (err) {
    clearForm();
    currentDayIsSaved = false;
    applyRecurringDefaults(weekday, currentDateStr());
    renderEvents();
    statusMsg.textContent = 'No saved plan yet — showing your recurring defaults for ' + weekday + '.';
  }
}

async function saveDay() {
  const key = currentKey();
  const { y, m, d } = getParts();
  const data = {
    weekday: weekdayDisplay.textContent,
    date: `${d}/${m}/${y}`,
    events,
    checklist
  };
  statusMsg.textContent = 'Saving...';
  try {
    const result = await dbSet(key, JSON.stringify(data));
    if (result) {
      currentDayIsSaved = true;
      statusMsg.textContent = `Autosaved \u2013 ${data.date}`;
      await refreshSavedDays();
    } else {
      statusMsg.textContent = 'Save failed — please try again.';
    }
  } catch (err) {
    statusMsg.textContent = 'Save failed — please try again.';
  }
}

let autoSaveTimer = null;
function scheduleAutoSave() {
  clearTimeout(autoSaveTimer);
  statusMsg.textContent = 'Editing...';
  autoSaveTimer = setTimeout(() => { saveDay(); }, 900);
}

let savedDatesSet = new Set();
let viewYear = null;
let viewMonth = null; // 0-indexed

function syncMiniCalToSelected() {
  const { y, m } = getParts();
  viewYear = Number(y);
  viewMonth = Number(m) - 1;
  renderMiniCalendar();
}

function renderMiniCalendar() {
  if (viewYear === null) return;
  miniCalLabel.textContent = `${monthNames[viewMonth]} ${viewYear}`;
  miniCalGrid.innerHTML = '';
  ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].forEach(dow => {
    const h = document.createElement('div');
    h.className = 'mini-cal-dow';
    h.textContent = dow;
    miniCalGrid.appendChild(h);
  });
  const firstDayJs = new Date(viewYear, viewMonth, 1).getDay(); // 0 = Sunday
  const leading = (firstDayJs + 6) % 7; // convert to Monday-first
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  for (let i = 0; i < leading; i++) {
    const blank = document.createElement('div');
    blank.className = 'mini-cal-blank';
    miniCalGrid.appendChild(blank);
  }
  const selectedStr = calendarDate.value;
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${viewYear}-${pad(viewMonth + 1)}-${pad(day)}`;
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'mini-cal-day';
    if (savedDatesSet.has(dateStr)) cell.classList.add('has-data');
    const range = getAnyRangeForDate(dateStr);
    if (range && range.locked) {
      cell.classList.add('is-locked');
      cell.style.setProperty('--lock-color', hexToRgbTriplet(range.color));
    }
    if (dateStr === selectedStr) cell.classList.add('selected');
    cell.dataset.date = dateStr;
    cell.textContent = String(day);
    miniCalGrid.appendChild(cell);
  }
  syncChecklistHeight();
}

/* ---------- Week-range picker (click the week label to jump to any week) ---------- */
const weekRangeLabelBtn = document.getElementById('weekRangeLabel');
const weekRangePicker = document.getElementById('weekRangePicker');
const weekPickerGrid = document.getElementById('weekPickerGrid');
const weekPickerLabel = document.getElementById('weekPickerLabel');
let weekPickerViewYear = null;
let weekPickerViewMonth = null;

function renderWeekPickerGrid() {
  if (weekPickerViewYear === null) return;
  weekPickerLabel.textContent = `${monthNames[weekPickerViewMonth]} ${weekPickerViewYear}`;
  weekPickerGrid.innerHTML = '';
  ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].forEach(dow => {
    const h = document.createElement('div');
    h.className = 'mini-cal-dow';
    h.textContent = dow;
    weekPickerGrid.appendChild(h);
  });
  const firstDayJs = new Date(weekPickerViewYear, weekPickerViewMonth, 1).getDay();
  const leading = (firstDayJs + 6) % 7;
  const daysInMonth = new Date(weekPickerViewYear, weekPickerViewMonth + 1, 0).getDate();
  for (let i = 0; i < leading; i++) {
    const blank = document.createElement('div');
    blank.className = 'mini-cal-blank';
    weekPickerGrid.appendChild(blank);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${weekPickerViewYear}-${pad(weekPickerViewMonth + 1)}-${pad(day)}`;
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'mini-cal-day';
    if (currentWeekDates.includes(dateStr)) cell.classList.add('in-week');
    if (dateStr === dateToStr(weekViewAnchorDate)) cell.classList.add('selected');
    cell.dataset.date = dateStr;
    cell.textContent = String(day);
    weekPickerGrid.appendChild(cell);
  }
}

function openWeekRangePicker() {
  const anchor = currentWeekDates[0] ? new Date(currentWeekDates[0] + 'T00:00:00') : weekViewAnchorDate;
  weekPickerViewYear = anchor.getFullYear();
  weekPickerViewMonth = anchor.getMonth();
  renderWeekPickerGrid();
  weekRangePicker.style.display = 'block';
  weekRangeLabelBtn.setAttribute('aria-expanded', 'true');
}
function closeWeekRangePicker() {
  weekRangePicker.style.display = 'none';
  weekRangeLabelBtn.setAttribute('aria-expanded', 'false');
}
weekRangeLabelBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (weekRangePicker.style.display === 'none') openWeekRangePicker(); else closeWeekRangePicker();
});
document.addEventListener('click', (e) => {
  if (weekRangePicker.style.display === 'none') return;
  if (!weekRangePicker.contains(e.target) && e.target !== weekRangeLabelBtn) closeWeekRangePicker();
});
document.getElementById('weekPickerPrevMonth').addEventListener('click', (e) => {
  e.stopPropagation();
  weekPickerViewMonth--;
  if (weekPickerViewMonth < 0) { weekPickerViewMonth = 11; weekPickerViewYear--; }
  renderWeekPickerGrid();
});
document.getElementById('weekPickerNextMonth').addEventListener('click', (e) => {
  e.stopPropagation();
  weekPickerViewMonth++;
  if (weekPickerViewMonth > 11) { weekPickerViewMonth = 0; weekPickerViewYear++; }
  renderWeekPickerGrid();
});
weekPickerGrid.addEventListener('click', async (e) => {
  e.stopPropagation();
  const cell = e.target.closest('.mini-cal-day');
  if (!cell) return;
  weekViewAnchorDate = new Date(cell.dataset.date + 'T00:00:00');
  closeWeekRangePicker();
  await renderWeekView();
});

function syncChecklistHeight() {
  const miniCal = document.getElementById('miniCalendar');
  const section = document.querySelector('.checklist-section');
  if (!miniCal || !section) return;
  if (window.innerWidth <= 640) { section.style.height = 'auto'; return; } // stacked layout — no side-by-side height to match
  section.style.height = 'auto'; // reset so we measure the section's true top, unaffected by any previous forced height
  const miniCalBottom = miniCal.getBoundingClientRect().bottom;
  const sectionTop = section.getBoundingClientRect().top;
  const height = miniCalBottom - sectionTop;
  if (height > 40) section.style.height = height + 'px';
}

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(syncChecklistHeight, 150);
});
window.addEventListener('load', syncChecklistHeight);

document.getElementById('miniCalPrev').addEventListener('click', () => {
  viewMonth--;
  if (viewMonth < 0) { viewMonth = 11; viewYear--; }
  renderMiniCalendar();
});
document.getElementById('miniCalNext').addEventListener('click', () => {
  viewMonth++;
  if (viewMonth > 11) { viewMonth = 0; viewYear++; }
  renderMiniCalendar();
});
miniCalGrid.addEventListener('click', async (e) => {
  const cell = e.target.closest('.mini-cal-day');
  if (!cell) return;
  await flushAutoSaveIfPending();
  calendarDate.value = cell.dataset.date;
  await loadDay();
  attachCurrentDayListener();
  renderMiniCalendar();
});
document.getElementById('miniCalToday').addEventListener('click', async () => {
  await flushAutoSaveIfPending();
  const t = new Date();
  calendarDate.value = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  await loadDay();
  attachCurrentDayListener();
  syncMiniCalToSelected();
});

async function refreshSavedDays() {
  try {
    const result = await dbList('day:');
    const keys = (result && result.keys) || [];
    savedDatesSet = new Set(keys.map(k => k.replace('day:', '')));
  } catch (err) {
    savedDatesSet = new Set();
  }
  renderMiniCalendar();
}

async function flushAutoSaveIfPending() {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
    await saveDay();
  }
}

calendarDate.addEventListener('change', async () => {
  await flushAutoSaveIfPending();
  await loadDay();
  attachCurrentDayListener();
  syncMiniCalToSelected();
});
document.getElementById('saveBtn').addEventListener('click', saveDay);
document.getElementById('clearBtn').addEventListener('click', async () => {
  clearTimeout(autoSaveTimer); // cancel any pending autosave so it can't recreate the entry we're about to delete
  autoSaveTimer = null;
  clearForm();
  const key = currentKey();
  try {
    await dbDelete(key);
  } catch (err) {
    // nothing was saved for this date anyway — that's the goal state either way
  }
  currentDayIsSaved = false;
  await refreshSavedDays(); // rebuilds savedDatesSet and re-renders the mini calendar, dropping the dot
  statusMsg.textContent = 'Cleared — this day has no saved plan now.';
});

/* ============================================================
   WEEK VIEW
   ============================================================ */
function currentDateStr() {
  const { y, m, d } = getParts();
  return `${y}-${m}-${d}`;
}

function setView(view) {
  const dayEl = document.getElementById('dayViewSection');
  const weekEl = document.getElementById('weekViewSection');
  document.getElementById('mainTitle').textContent = view === 'week' ? 'Weekly Timetable' : 'Daily Timetable';
  if (view === 'week') {
    dayEl.style.display = 'none';
    weekEl.style.display = 'block';
  } else {
    weekEl.style.display = 'none';
    dayEl.style.display = 'block';
  }
}

function mondayOfWeek(date) {
  const d = new Date(date);
  const day = d.getDay(); // 0 = Sunday .. 6 = Saturday
  const diff = (day === 0) ? -6 : 1 - day; // days to shift back/forward to reach Monday
  d.setDate(d.getDate() + diff);
  return d;
}
function dateToStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

let weekViewAnchorDate = new Date(); // any date within the currently-shown week
let currentWeekDates = [];           // the 7 'YYYY-MM-DD' strings for the visible week (Mon..Sun)

const WEEK_SLOT_H = 14; // half the day view's SLOT_H — a whole week fits with much less scrolling
const WEEK_TOTAL_H = ((DAY_END - DAY_START) / SLOT_MIN) * WEEK_SLOT_H;
const WEEK_VPAD = 10; // breathing room so the 6 AM / midnight labels aren't clipped by the sticky header — same idea as the day view's VPAD
function weekPxFromMinutes(m) { return WEEK_VPAD + ((m - DAY_START) / SLOT_MIN) * WEEK_SLOT_H; }

/* ---- Mobile week-view zoom (buttons + pinch) ----
   The grid is a fixed 600px+ wide layout (56px hour axis + 7 day columns),
   which is wider than most phones — that's the "cut off" problem. Rather
   than reflowing the grid itself, we scale the whole banners+grid block
   down with a CSS transform so the entire week can be seen at once, and
   let the person zoom back in with buttons or a two-finger pinch when they
   want to read the detail. Desktop has room already, so this is a no-op
   there (applyWeekZoom bails out immediately on non-mobile widths). */
const WEEK_ZOOM_MIN = 0.35;
const WEEK_ZOOM_MAX = 1.5;
const WEEK_ZOOM_STEP = 0.15;
let weekZoomScale = 1;
let weekZoomManual = false; // true once the person has zoomed by hand — stop auto-fitting after that

function isMobileWeekView() { return window.matchMedia('(max-width: 640px)').matches; }

function weekZoomFitScale() {
  const content = document.getElementById('weekZoomContent');
  const scrollEl = document.getElementById('weekGridScroll');
  if (!content || !scrollEl) return 1;
  const natural = content.scrollWidth;
  const available = scrollEl.clientWidth;
  if (!natural || !available) return 1;
  return Math.max(WEEK_ZOOM_MIN, Math.min(1, available / natural));
}

function applyWeekZoom() {
  const content = document.getElementById('weekZoomContent');
  const scrollEl = document.getElementById('weekGridScroll');
  if (!content || !scrollEl) return;
  if (!isMobileWeekView()) {
    // Desktop: leave the grid at its natural size, no scaling machinery.
    content.style.transform = 'none';
    scrollEl.style.height = '';
    return;
  }
  if (!weekZoomManual) weekZoomScale = weekZoomFitScale(); // default to "whole week visible" until the person zooms by hand
  const naturalH = content.scrollHeight;
  content.style.transform = `scale(${weekZoomScale})`;
  scrollEl.style.height = Math.ceil(naturalH * weekZoomScale) + 'px';
}

document.getElementById('weekZoomOutBtn').addEventListener('click', () => {
  weekZoomManual = true;
  weekZoomScale = Math.max(WEEK_ZOOM_MIN, +(weekZoomScale - WEEK_ZOOM_STEP).toFixed(2));
  applyWeekZoom();
});
document.getElementById('weekZoomInBtn').addEventListener('click', () => {
  weekZoomManual = true;
  weekZoomScale = Math.min(WEEK_ZOOM_MAX, +(weekZoomScale + WEEK_ZOOM_STEP).toFixed(2));
  applyWeekZoom();
});

// Two-finger pinch over the week grid — same effect as the zoom buttons.
(function setupWeekPinchZoom() {
  const scrollEl = document.getElementById('weekGridScroll');
  if (!scrollEl) return;
  let pinchStartDist = null;
  let pinchStartScale = 1;
  function touchDist(touches) {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.hypot(dx, dy);
  }
  scrollEl.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2 && isMobileWeekView()) {
      pinchStartDist = touchDist(e.touches);
      pinchStartScale = weekZoomScale;
    }
  }, { passive: true });
  scrollEl.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinchStartDist) {
      e.preventDefault(); // stop the browser's native page-zoom from also kicking in
      const ratio = touchDist(e.touches) / pinchStartDist;
      weekZoomManual = true;
      weekZoomScale = Math.max(WEEK_ZOOM_MIN, Math.min(WEEK_ZOOM_MAX, +(pinchStartScale * ratio).toFixed(2)));
      applyWeekZoom();
    }
  }, { passive: false });
  scrollEl.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) pinchStartDist = null;
  }, { passive: true });
})();

// Orientation flips / on-screen keyboard changes shift the available width —
// re-fit automatically as long as the person hasn't zoomed by hand.
window.addEventListener('resize', () => {
  if (!weekZoomManual && document.getElementById('weekViewSection').style.display !== 'none') applyWeekZoom();
});

const expandTimetableBtn = document.getElementById('expandTimetableBtn');
expandTimetableBtn.addEventListener('click', () => {
  const expanded = calendarWrap.classList.toggle('expanded');
  expandTimetableBtn.textContent = expanded ? 'Default view' : 'Expand';
});

document.getElementById('weekViewBtn').addEventListener('click', async () => {
  await flushAutoSaveIfPending();
  weekViewAnchorDate = new Date(calendarDate.value + 'T00:00:00');
  weekZoomManual = false; // reopen fresh, at "whole week visible" zoom
  setView('week');
  await renderWeekView();
});
document.getElementById('backToDayBtn').addEventListener('click', () => setView('day'));
document.getElementById('weekPrevBtn').addEventListener('click', async () => {
  weekViewAnchorDate.setDate(weekViewAnchorDate.getDate() - 7);
  await renderWeekView();
});
document.getElementById('weekNextBtn').addEventListener('click', async () => {
  weekViewAnchorDate.setDate(weekViewAnchorDate.getDate() + 7);
  await renderWeekView();
});

async function goToDayFromWeek(dateStr) {
  await flushAutoSaveIfPending();
  calendarDate.value = dateStr;
  setView('day');
  await loadDay();
  attachCurrentDayListener();
  syncMiniCalToSelected();
}

document.getElementById('weekGrid').addEventListener('click', (e) => {
  const header = e.target.closest('.week-day-header');
  const col = e.target.closest('.week-day-col');
  const dateStr = (header && header.dataset.date) || (col && col.dataset.date);
  if (dateStr) goToDayFromWeek(dateStr);
});

async function renderWeekView() {
  // Any in-progress "block out dates" form is tied to whatever week was
  // showing when it opened — reset it if the visible week changes under it.
  document.getElementById('blockRangeBackdrop').style.display = 'none';
  editingBlockRangeId = null;

  const monday = mondayOfWeek(weekViewAnchorDate);
  const dates = [];
  for (let i = 0; i < 7; i++) { const d = new Date(monday); d.setDate(monday.getDate() + i); dates.push(d); }
  currentWeekDates = dates.map(dateToStr);

  const firstLabel = `${dates[0].getDate()} ${monthNames[dates[0].getMonth()].slice(0, 3)}`;
  const lastLabel = `${dates[6].getDate()} ${monthNames[dates[6].getMonth()].slice(0, 3)} ${dates[6].getFullYear()}`;
  document.getElementById('weekRangeLabel').textContent = `${firstLabel} \u2013 ${lastLabel}`;

  const weekYears = [...new Set(currentWeekDates.map(d => d.slice(0, 4)))];
  const [weekWeather] = await Promise.all([fetchWeather(), ...weekYears.map(y => fetchHolidaysForYear(y))]);

  renderWeekBanners();

  const grid = document.getElementById('weekGrid');
  grid.innerHTML = '';
  grid.style.gridTemplateRows = `auto ${WEEK_TOTAL_H + WEEK_VPAD * 2}px`;

  const corner = document.createElement('div');
  corner.className = 'week-axis-corner';
  grid.appendChild(corner);

  const todayStr = dateToStr(new Date());
  currentWeekDates.forEach((dateStr, i) => {
    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'week-day-header';
    if (dateStr === todayStr) header.classList.add('is-today');
    if (getLockedRangeForDate(dateStr)) header.classList.add('is-locked');
    header.dataset.date = dateStr;
    const w = weekWeather[dateStr];
    const holidayName = holidayNameForDate(dateStr);
    let extra = '';
    if (w) extra += `<span class="week-day-weather">${weatherIconFor(w.code)} ${w.max}\u00B0</span>`;
    if (holidayName) extra += `<span class="week-day-holiday" title="${escapeAttr(holidayName)}">${escapeAttr(holidayName)}</span>`;
    header.innerHTML = `<span class="week-day-name">${orderedWeekdays[i].slice(0, 3)}</span>${dates[i].getDate()}${extra}`;
    grid.appendChild(header);
  });

  const axis = document.createElement('div');
  axis.className = 'week-axis';
  axis.style.height = (WEEK_TOTAL_H + WEEK_VPAD * 2) + 'px';
  BOUNDARIES.filter(m => m % 60 === 0 && m < DAY_END).forEach(m => {
    const label = document.createElement('div');
    label.className = 'week-axis-label';
    label.style.top = weekPxFromMinutes(m) + 'px';
    label.textContent = boundaryLabel(m);
    axis.appendChild(label);
  });
  grid.appendChild(axis);

  // Fetch all 7 days in parallel — this is a read-only glance view; editing
  // happens by tapping through into the familiar single-day planner.
  const dayResults = await Promise.all(
    currentWeekDates.map(dateStr => dbGet(`day:${dateStr}`).catch(() => null))
  );

  currentWeekDates.forEach((dateStr, i) => {
    const col = document.createElement('div');
    col.className = 'week-day-col';
    col.style.height = (WEEK_TOTAL_H + WEEK_VPAD * 2) + 'px';
    col.style.backgroundPosition = `0 ${WEEK_VPAD}px`; // keeps the hourly gridlines lined up with the (now padding-shifted) hour labels and blocks
    col.dataset.date = dateStr;
    if (getLockedRangeForDate(dateStr)) col.classList.add('is-locked');

    let dayEvents = [];
    const result = dayResults[i];
    if (result && result.value) {
      try { dayEvents = JSON.parse(result.value).events || []; } catch (err) { dayEvents = []; }
    } else {
      // No saved plan for this day yet — show recurring defaults, same as
      // the daily planner does until the day gets its own saved plan.
            const weekdayName = orderedWeekdays[i];
      recurringRules.forEach(rule => {
        if (!ruleAppliesOn(rule, weekdayName, dateStr)) return;
        ruleOccurrences(rule).forEach(o => dayEvents.push({ start: o.start, end: o.end, category: rule.category, activity: rule.activity, note: rule.note || '' }));
      });
    }
    dayEvents.forEach(ev => {
      const block = document.createElement('div');
      block.className = 'week-event-block';
      const top = weekPxFromMinutes(ev.start);
      const height = Math.max(4, weekPxFromMinutes(ev.end) - top);
      block.style.top = top + 'px';
      block.style.height = height + 'px';
      block.style.background = categoryColor(ev.category);
      if (height >= 13) block.textContent = ev.activity || ev.category; // skip label on slivers too short to read
      col.appendChild(block);
    });
    grid.appendChild(col);
  });
  if (weekRangePicker.style.display !== 'none') renderWeekPickerGrid();
  applyWeekZoom();
}

/* ---- Blocked-range banners (shown above the week grid) ---- */
let expandedBannerId = null;
let deleteConfirmBannerId = null;

function renderWeekBanners() {
  const container = document.getElementById('weekBanners');
  container.innerHTML = '';
  const weekStart = currentWeekDates[0], weekEnd = currentWeekDates[6];
  const relevant = blockedRanges.filter(r => r.start <= weekEnd && r.end >= weekStart);

  relevant.forEach(range => {
    let startIdx = currentWeekDates.findIndex(d => d >= range.start);
    if (startIdx === -1) startIdx = 0;
    let endIdx = 0;
    for (let i = 6; i >= 0; i--) { if (currentWeekDates[i] <= range.end) { endIdx = i; break; } }

    const row = document.createElement('div');
    row.className = 'week-banner-row';
    const bar = document.createElement('div');
    bar.className = 'week-banner-bar';
    bar.style.background = range.color || '#A8402F';
    bar.style.gridColumn = `${startIdx + 2} / ${endIdx + 3}`;
    bar.dataset.id = range.id;
    bar.textContent = (range.locked ? '\uD83D\uDD12 ' : '') + range.label;
    row.appendChild(bar);
    container.appendChild(row);

    if (expandedBannerId === range.id) {
      const actionsRow = document.createElement('div');
      actionsRow.className = 'week-banner-row';
      const actions = document.createElement('div');
      actions.className = 'week-banner-actions';
      actions.style.gridColumn = '1 / -1';
      if (deleteConfirmBannerId === range.id) {
        actions.innerHTML = `
          <span class="banner-label">Delete "${range.label}"? This only removes the label — any saved days keep their events.</span>
          <button class="secondary banner-delete-cancel" data-id="${range.id}">Cancel</button>
          <button class="stamp banner-delete-confirm" data-id="${range.id}">Delete</button>
        `;
      } else {
        actions.innerHTML = `
          <span class="banner-label">${range.start} \u2192 ${range.end}${range.locked ? ' \u2022 locked' : ''}</span>
          <button class="secondary banner-edit-btn" data-id="${range.id}">Edit</button>
          <button class="stamp banner-delete-btn" data-id="${range.id}">Delete</button>
        `;
      }
      actionsRow.appendChild(actions);
      container.appendChild(actionsRow);
    }
  });
}

document.getElementById('weekBanners').addEventListener('click', (e) => {
  e.stopPropagation();
  const bar = e.target.closest('.week-banner-bar');
  if (bar) {
    expandedBannerId = (expandedBannerId === bar.dataset.id) ? null : bar.dataset.id;
    deleteConfirmBannerId = null;
    renderWeekBanners();
    return;
  }
  if (e.target.classList.contains('banner-edit-btn')) { beginEditBlockRange(e.target.dataset.id); return; }
  if (e.target.classList.contains('banner-delete-btn')) {
    deleteConfirmBannerId = e.target.dataset.id;
    renderWeekBanners();
    return;
  }
  if (e.target.classList.contains('banner-delete-cancel')) {
    deleteConfirmBannerId = null;
    renderWeekBanners();
    return;
  }
  if (e.target.classList.contains('banner-delete-confirm')) {
    deleteBlockRange(e.target.dataset.id);
  }
});

// Re-checks whether the day currently open in the daily planner is locked —
// called after any create/edit/delete, since that can change mid-session
// without the person switching dates.
function refreshCurrentDayLockState() {
  const lock = getLockedRangeForDate(currentDateStr());
  currentDayLocked = !!lock;
  currentDayLockLabel = lock ? lock.label : '';
  updateDayLockBanner();
}

/* ---- Create / edit blocked range (shared modal form) ---- */
let editingBlockRangeId = null;
const DEFAULT_BLOCK_RANGE_COLOR = '#A8402F';
const blockRangeBackdrop = document.getElementById('blockRangeBackdrop');
const blockRangeColorInput = document.getElementById('blockRangeColorInput');
const blockRangeColorSwatch = document.getElementById('blockRangeColorSwatch');

blockRangeColorInput.addEventListener('input', (e) => {
  blockRangeColorSwatch.style.background = e.target.value;
});

function openBlockRangeModal() { blockRangeBackdrop.style.display = 'flex'; }
function closeBlockRangeModal() {
  blockRangeBackdrop.style.display = 'none';
  editingBlockRangeId = null;
}
// Clicking the dimmed backdrop itself (not the card) closes it, same as tapping outside a popover
blockRangeBackdrop.addEventListener('click', (e) => {
  if (e.target === blockRangeBackdrop) closeBlockRangeModal();
});

function beginCreateBlockRange() {
  editingBlockRangeId = null;
  document.getElementById('blockRangeFormTitle').textContent = 'Block out dates';
  document.getElementById('blockRangeFrom').value = currentWeekDates[0] || '';
  document.getElementById('blockRangeTo').value = currentWeekDates[6] || '';
  document.getElementById('blockRangeLabel').value = '';
  blockRangeColorInput.value = DEFAULT_BLOCK_RANGE_COLOR;
  blockRangeColorSwatch.style.background = DEFAULT_BLOCK_RANGE_COLOR;
  document.getElementById('blockRangeLock').checked = false;
  document.getElementById('blockRangeError').textContent = '';
  document.getElementById('blockRangeSaveBtn').textContent = 'Save';
  openBlockRangeModal();
}

function beginEditBlockRange(id) {
  const range = blockedRanges.find(r => r.id === id);
  if (!range) return;
  editingBlockRangeId = id;
  expandedBannerId = null;
  renderWeekBanners();
  document.getElementById('blockRangeFormTitle').textContent = 'Edit blocked dates';
  document.getElementById('blockRangeFrom').value = range.start;
  document.getElementById('blockRangeTo').value = range.end;
  document.getElementById('blockRangeLabel').value = range.label;
  const color = range.color || DEFAULT_BLOCK_RANGE_COLOR;
  blockRangeColorInput.value = color;
  blockRangeColorSwatch.style.background = color;
  document.getElementById('blockRangeLock').checked = !!range.locked;
  document.getElementById('blockRangeError').textContent = '';
  document.getElementById('blockRangeSaveBtn').textContent = 'Save changes';
  openBlockRangeModal();
}

document.getElementById('blockOutBtn').addEventListener('click', beginCreateBlockRange);
document.getElementById('blockRangeCancelBtn').addEventListener('click', closeBlockRangeModal);

document.getElementById('blockRangeSaveBtn').addEventListener('click', async () => {
  const from = document.getElementById('blockRangeFrom').value;
  const to = document.getElementById('blockRangeTo').value;
  const label = document.getElementById('blockRangeLabel').value.trim();
  const color = blockRangeColorInput.value;
  const locked = document.getElementById('blockRangeLock').checked;
  const errorEl = document.getElementById('blockRangeError');
  if (!from || !to) { errorEl.textContent = 'Pick a start and end date.'; return; }
  if (to < from) { errorEl.textContent = 'The "To" date must be on or after "From".'; return; }
  if (!label) { errorEl.textContent = 'Give this range a label.'; return; }
  errorEl.textContent = '';

  if (editingBlockRangeId) {
    const idx = blockedRanges.findIndex(r => r.id === editingBlockRangeId);
    if (idx > -1) blockedRanges[idx] = { id: editingBlockRangeId, start: from, end: to, label, color, locked };
  } else {
    blockedRanges.push({ id: 'range' + Date.now() + '-' + Math.floor(Math.random() * 1000), start: from, end: to, label, color, locked });
  }
  await saveBlockedRanges();
  closeBlockRangeModal();
  await renderWeekView();
  renderMiniCalendar();
  refreshCurrentDayLockState();
});

async function deleteBlockRange(id) {
  const idx = blockedRanges.findIndex(r => r.id === id);
  if (idx === -1) return;
  blockedRanges.splice(idx, 1);
  deleteConfirmBannerId = null;
  expandedBannerId = null;
  await saveBlockedRanges();
  await renderWeekView();
  renderMiniCalendar();
  refreshCurrentDayLockState();
}

async function init() {
  updateDateDisplay();
  syncMiniCalToSelected();
  renderChecklist();
  await loadCategories();
  renderCategorySelectOptions();
  await loadRecurringRules();
  await loadBlockedRanges();
  await loadLocation();
  if (window.TaskRepeats) await TaskRepeats.load(); // TRACKER: repeating to-dos
  await refreshSavedDays();
  await loadDay();
}

// Called after sign-in (see onAuthStateChanged above). Runs the normal
// startup sequence, then attaches live Firestore listeners so changes
// made on another signed-in device show up here automatically.
async function startApp() {
  stopAllLiveListeners();
  await init();
  attachLiveListeners();
  if (window.TaskRepeats) TaskRepeats.startLive(); // TRACKER
  if (window.Tracker) Tracker.start();            // TRACKER
  document.getElementById('weekViewBtn').click();  // Open on the week view; tap a day to see it in full
}

function attachLiveListeners() {
  // Recurring rules — live across devices
  liveUnsubscribers.push(dataCollection().doc('recurring-rules').onSnapshot((snap) => {
    if (snap.metadata.hasPendingWrites) return; // ignore the echo of our own write
    recurringRules = (snap.exists && snap.data().value) ? JSON.parse(snap.data().value) : [];
    renderRecurringList();
  }));

  // Categories (names + colours) — live across devices
  liveUnsubscribers.push(dataCollection().doc('categories').onSnapshot((snap) => {
    if (snap.metadata.hasPendingWrites) return;
    categories = (snap.exists && snap.data().value) ? JSON.parse(snap.data().value) : [];
    renderCategorySelectOptions();
    renderEvents();
    renderRecurringList();
    if (settingsPanel.style.display !== 'none') renderCategoryManageList();
  }));

  // Blocked date ranges (e.g. "Overseas trip") — live across devices
  liveUnsubscribers.push(dataCollection().doc('blocked-ranges').onSnapshot((snap) => {
    if (snap.metadata.hasPendingWrites) return;
    blockedRanges = (snap.exists && snap.data().value) ? JSON.parse(snap.data().value) : [];
    renderMiniCalendar();
    refreshCurrentDayLockState();
    if (document.getElementById('weekViewSection').style.display !== 'none') renderWeekView();
  }));

  // Which days have a saved plan — keeps the mini-calendar dots live
  liveUnsubscribers.push(
    dataCollection()
      .where(firebase.firestore.FieldPath.documentId(), '>=', 'day:')
      .where(firebase.firestore.FieldPath.documentId(), '<', 'day:\uf8ff')
      .onSnapshot((snap) => {
        savedDatesSet = new Set(snap.docs.map(d => d.id.replace('day:', '')));
        renderMiniCalendar();
      })
  );

  attachCurrentDayListener();
}

// Listens to just the day currently on screen, so an edit made on your
// phone appears here within a second or two. Re-attached every time the
// viewed date changes (see loadDay below).
let currentDayUnsub = null;
function attachCurrentDayListener() {
  if (currentDayUnsub) { currentDayUnsub(); currentDayUnsub = null; }
  const key = currentKey();
  currentDayUnsub = dataCollection().doc(key).onSnapshot((snap) => {
    if (snap.metadata.hasPendingWrites) return; // our own write echoing back — ignore
    if (dragState || eventDrawer.style.display === 'block') return; // don't yank the UI mid-edit
    if (!snap.exists) return;
    const data = snap.data().value ? JSON.parse(snap.data().value) : null;
    if (!data) return;
    events = data.events || [];
    checklist = data.checklist || [];
    if (window.TaskRepeats) TaskRepeats.apply(currentDateStr(), checklist); // TRACKER
    renderEvents();
    renderChecklist();
    statusMsg.textContent = 'Updated from another device.';
  });
  liveUnsubscribers.push(() => { if (currentDayUnsub) currentDayUnsub(); });
}
