/*
  tracker.js — the Tracker tab: habits, daily ticks, streaks, to-dos done,
  goals, the coin ledger and the coin balance.

  Loaded by index.html AFTER its main script, so it can use the things that
  script already set up: db, firebase, currentUid, blockedRanges,
  getAnyRangeForDate(), setView(), renderWeekView() and statusMsg.

  WHERE IT SAVES (all under users/{your id}/ in Firestore)
    habits/{habitId}     name, icon, room, activity, coins, order, hidden
    habitLogs/{date}     { habits: { move: { source: 'manual', at } } }
    goals/{goalId}       name, reward, reached, reachedOn, order
    ledger/{entryId}     amount, reason, kind, date, sourceId, at
    game/settings        read only here: coinsEarned (x1) and streakBonus (0.10)
    finance/...          the Finance tab saves here, written by finance.js (private, never in the ledger)

  Ledger ids are built from what earned the coins, so a tick can never pay
  twice, even from two devices:
    habit_{habitId}_{date}   task_{date}_{taskId}   goal_{goalId}
  Unticking deletes that entry, which takes the coins back.
  Coin balance = the sum of every ledger entry.
*/
(function () {
  'use strict';

  // ---------- Rules (Normal difficulty; game/settings can change the two multipliers) ----------
  const HABIT_COINS = 10;
  const TASK_COINS = 5;
  const GOAL_MIN = 50, GOAL_MAX = 200;
  const DAYS_BACK = 7;          // how far back you can catch up on a missed tick
  // Anti-cheat limits (Jojo's numbers, 20 Dec)
  const MAX_PAID_TODOS_PER_DAY = 50;   // to-dos that pay coins on one day (only today or the last DAYS_BACK days)
  const MAX_PAYING_HABITS = 10;        // only your first 10 visible habits earn coins
  const MAX_GOALS_PER_MONTH = 10;      // new goals you can add each month
  const GOAL_MIN_STEPS = 2;            // a goal pays only with this many steps, all ticked
  const LEDGER_PAGE = 30;

  const ROOMS = [
    { id: 'fitness', name: 'Fitness corner' }, { id: 'study', name: 'Study' },
    { id: 'garden', name: 'Garden or balcony' }, { id: 'kitchen', name: 'Kitchen' },
    { id: 'living', name: 'Living room' }, { id: 'bedroom', name: 'Bedroom' },
    { id: 'dining', name: 'Dining room' }, { id: 'pet', name: 'Pet room' }
  ];

  const DEFAULT_HABITS = [
    { id: 'move',   name: 'Move',   icon: '🏃‍♀️', room: 'fitness', activity: 'workout',   theme: 'fitness' },
    { id: 'study',  name: 'Study',  icon: '📚', room: 'study',   activity: 'studying',  theme: 'work' },
    { id: 'plants', name: 'Plants', icon: '🪴', room: 'garden',  activity: 'gardening', theme: 'home' },
    { id: 'cook',   name: 'Cook',   icon: '🍳', room: 'kitchen', activity: 'cooking',   theme: 'home' },
    { id: 'bake',   name: 'Bake',   icon: '🧁', room: 'kitchen', activity: 'baking',    theme: 'creative' },
    { id: 'music',  name: 'Music',  icon: '🎸', room: 'living',  activity: 'music',     theme: 'creative' },
    { id: 'read',   name: 'Read',   icon: '📖', room: 'living',  activity: 'reading',   theme: 'work' },
    { id: 'sleep',  name: 'Sleep',  icon: '😴', room: 'bedroom', activity: 'sleeping',  theme: 'rest' }
  ];

  // Themes: what kind of habit it is. The game will use them to decide which rooms your avatar spends time in.
  const THEMES = [
    { id: 'fitness', name: 'Fitness' }, { id: 'home', name: 'Home' }, { id: 'health', name: 'Health' },
    { id: 'work', name: 'Knowledge/Work' }, { id: 'creative', name: 'Creative' }, { id: 'rest', name: 'Rest' }
  ];
  const THEME_WORDS = {
    fitness: ['walk', 'run', 'jog', 'gym', 'workout', 'exercise', 'yoga', 'stretch', 'swim', 'cycl', 'bike', 'move', 'sport', 'hike', 'steps', 'pilates', 'train', 'dance'],
    health: ['water', 'drink', 'vitamin', 'medic', 'pill', 'doctor', 'dentist', 'floss', 'brush', 'teeth', 'skincare', 'veg', 'fruit', 'healthy', 'diet', 'posture', 'checkup'],
    work: ['study', 'read', 'learn', 'course', 'class', 'homework', 'book', 'language', 'revise', 'lesson', 'write', 'research', 'work', 'email', 'project', 'code', 'report', 'meeting'],
    home: ['clean', 'cook', 'tidy', 'laundry', 'dish', 'plant', 'garden', 'wash', 'declutter', 'grocer', 'meal', 'vacuum', 'chore'],
    creative: ['bake', 'music', 'guitar', 'piano', 'sing', 'draw', 'paint', 'craft', 'sew', 'knit', 'photo', 'art', 'design', 'journal'],
    rest: ['sleep', 'nap', 'meditat', 'rest', 'relax', 'bed', 'breath', 'bath', 'mindful', 'unwind']
  };
  const ICON_CHOICES = {
    fitness: ['🏃‍♀️', '🚶‍♀️', '🏋️', '🚴', '🧘‍♀️', '🏊', '💪', '⚽', '🤸', '🥾'],
    home: ['🪴', '🍳', '🧹', '🧺', '🌱', '🏠', '🛒', '🧽', '🧼', '🍽️'],
    health: ['💧', '💊', '🥗', '🍎', '🦷', '🩺', '🥦', '🧴', '😁', '🫁'],
    work: ['📚', '📖', '✏️', '🎓', '📝', '🧠', '💻', '💼', '🗣️', '🔬'],
    creative: ['🧁', '🎸', '🎹', '🎨', '🎤', '🧶', '📷', '🍰', '🎻', '✍️'],
    rest: ['😴', '🛏️', '🌙', '💤', '🛁', '☕', '🕯️', '📵', '🎧', '🧸']
  };
  const THEME_ICONS = {
    fitness: ['🏃', '🏋', '🚴', '🧘', '🏊', '🚶', '⚽', '💪', '🤸'],
    health: ['💧', '💊', '🥗', '🍎', '🦷', '🩺', '🥦'],
    work: ['📚', '📖', '✏', '🎓', '📝', '🧠', '💻', '💼'],
    home: ['🪴', '🍳', '🧹', '🧺', '🌱', '🏠', '🛒', '🧽'],
    creative: ['🧁', '🎸', '🎹', '🎨', '🎤', '🧶', '📷', '🍰', '🎻'],
    rest: ['😴', '🛏', '🌙', '💤', '🛁', '☕']
  };
  function suggestTheme(name, icon) {
    const n = String(name || '').toLowerCase();
    for (const t of THEMES) if (THEME_WORDS[t.id].some(w => n.includes(w))) return t.id;
    const ic = String(icon || '');
    for (const t of THEMES) if (THEME_ICONS[t.id].some(e => ic.includes(e))) return t.id;
    return 'home';
  }
  function habitTheme(h) { const t = h && h.theme === 'learning' ? 'work' : h && h.theme; return t || suggestTheme(h && h.name, h && h.icon); }
  function themeName(id) { const t = THEMES.find(x => x.id === id); return t ? t.name : 'Home'; }

  // How often: every day, a few times a day, or a number of days each week.
  const FREQS = [
    { id: 'daily', label: 'Every day', kind: 'daily', n: 1 },
    { id: 'day2', label: '2 times a day', kind: 'perDay', n: 2 },
    { id: 'day3', label: '3 times a day', kind: 'perDay', n: 3 },
    { id: 'week1', label: 'Once a week', kind: 'perWeek', n: 1 },
    { id: 'week2', label: '2 times a week', kind: 'perWeek', n: 2 },
    { id: 'week3', label: '3 times a week', kind: 'perWeek', n: 3 },
    { id: 'week4', label: '4 times a week', kind: 'perWeek', n: 4 },
    { id: 'week5', label: '5 times a week', kind: 'perWeek', n: 5 },
    { id: 'week6', label: '6 times a week', kind: 'perWeek', n: 6 }
  ];
  const MIN_GAP_MS = 3 * 60 * 60 * 1000; // ticks of a several-times-a-day habit must be 3 hours apart
  function freqOf(h) {
    const f = h && h.freq;
    if (!f || !f.kind) return FREQS[0];
    return FREQS.find(x => x.kind === f.kind && x.n === f.n) || FREQS[0];
  }
  function ticksNeeded(h) { const f = freqOf(h); return f.kind === 'perDay' ? f.n : 1; }
  function habitById(id) { return habits.find(h => h.id === id); }
  function durationText(h) {
    const m = Number(h && h.minutes);
    if (!(m > 0)) return '';
    return 'at least ' + (m >= 60 && m % 60 === 0 ? `${m / 60} ${m === 60 ? 'hour' : 'hours'}` : `${m} min`);
  }

  // ---------- State ----------
  let habits = [];            // [{id, name, icon, room, activity, coins, order, hidden}]
  let logs = {};              // { 'YYYY-MM-DD': { habitId: {source, at} } }
  let goals = [];             // [{id, name, reward, reached, reachedOn, order}]
  let ledger = [];            // [{id, amount, reason, kind, date, at}]
  let settings = { coinsEarned: 1, streakBonus: 0.10 };
  let unsubs = [];
  let seeded = false;
  let viewDate = todayStr();
  let page = 0;
  let editingHabits = null;   // a working copy while the Edit form is open
  let deletedHabitIds = [];   // habits removed in the open Edit form (deleted for real on Save)
  let confirmDel = null;      // index of the habit whose "Are you sure?" is showing
  let iconPickFor = null;     // index of the habit whose icon picker is open
  let addingGoal = false;
  let editingGoalId = null;
  let addingStepFor = null;
  let ledgerShown = LEDGER_PAGE;
  let pending = new Set();    // buttons whose save is still running
  let tasksForDate = { date: null, items: [] };
  let alertMsg = '';
  let built = false;

  // ---------- Small helpers ----------
  function pad(n) { return String(n).padStart(2, '0'); }
  function toStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function todayStr() { return toStr(new Date()); }
  function addDays(dateStr, n) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return toStr(new Date(y, m - 1, d + n));
  }
  function prettyDay(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const label = dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    if (dateStr === todayStr()) return 'Today · ' + label;
    if (dateStr === addDays(todayStr(), -1)) return 'Yesterday · ' + label;
    return label;
  }
  function shortDay(dateStr) {
    if (dateStr === todayStr()) return 'Today';
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  // Sets a to-do done/not done from outside the to-do list. A counted to-do ("Workout x2") is fully done or steps back to need-1.
  function setTodoDone(it, done) {
    it.done = !!done;
    if (it.need > 1) it.got = done ? it.need : Math.max(0, it.need - 1);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function col(name) { return db.collection('users').doc(currentUid).collection(name); }
  function $(id) { return document.getElementById(id); }
  function isFrozen(dateStr) {
    // Any blocked-out range (a trip, a holiday) freezes streaks instead of breaking them.
    return typeof getAnyRangeForDate === 'function' && !!getAnyRangeForDate(dateStr);
  }
  function setStatus(text) { if (typeof statusMsg !== 'undefined' && statusMsg) statusMsg.textContent = text; }
  function showError(err, fallback) {
    console.error(err);
    alertMsg = (err && err.code === 'permission-denied')
      ? 'The Tracker can\'t reach Firebase yet. Add the "users" rule in Firestore > Rules (see the setup note at the bottom of index.html).'
      : fallback;
    renderAlert();
  }

  // ---------- Rules: streaks and coins (pure, so they can be tested) ----------
  function logEntry(habitId, dateStr) { return logs[dateStr] && logs[dateStr][habitId]; }
  // Ticks recorded for a habit on a day (older records have no count: one tick).
  function ticksOn(habitId, dateStr) {
    const e = logEntry(habitId, dateStr);
    if (!e) return 0;
    return typeof e.n === 'number' ? e.n : 1;
  }
  // Is the day complete? (every tick of a several-times-a-day habit done)
  function isDone(habitId, dateStr) {
    const h = habitById(habitId);
    return ticksOn(habitId, dateStr) >= (h ? ticksNeeded(h) : 1);
  }
  function weekStartOf(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return addDays(dateStr, -((new Date(y, m - 1, d).getDay() + 6) % 7)); // Monday
  }
  // A "times a week" habit: was that Monday-to-Sunday week met? null = the whole week was blocked out.
  function weekMet(h, weekStart) {
    const days = []; for (let i = 0; i < 7; i++) days.push(addDays(weekStart, i));
    if (days.every(isFrozen)) return null;
    return days.filter(d => ticksOn(h.id, d) > 0).length >= freqOf(h).n;
  }
  // Weeks in a row that were met, ending with the week of dateStr (that week counts only if met).
  function weeksEndingOn(h, dateStr) {
    const first = weekStartOf(earliestLog());
    let wk = weekStartOf(dateStr), s = 0;
    for (let i = 0; i < 300 && wk >= first; i++, wk = addDays(wk, -7)) {
      const m = weekMet(h, wk);
      if (m === null) continue;
      if (m) s++; else break;
    }
    return s;
  }
  function earliestLog() {
    const keys = Object.keys(logs);
    return keys.length ? keys.sort()[0] : todayStr();
  }
  // Days in a row ending ON dateStr. Frozen (blocked-out) days are skipped:
  // they neither add to the streak nor break it.
  // For a "times a week" habit the streak is counted in weeks, returned as days (weeks x 7) so one rule fits all.
  function streakEndingOn(habitId, dateStr) {
    const h = habitById(habitId);
    if (h && freqOf(h).kind === 'perWeek') return weeksEndingOn(h, dateStr) * 7;
    const first = earliestLog();
    let s = 0, d = dateStr;
    for (let i = 0; i < 1000 && d >= first; i++, d = addDays(d, -1)) {
      if (isDone(habitId, d)) s++;
      else if (isFrozen(d)) continue;
      else break;
    }
    return s;
  }
  // What the habit list shows: today's streak if ticked, otherwise the streak
  // that is still alive from yesterday (it only breaks once the day is over).
  function shownStreak(habitId, dateStr) {
    const h = habitById(habitId);
    if (h && freqOf(h).kind === 'perWeek') {
      const wk = weekStartOf(dateStr);
      return (weekMet(h, wk) ? weeksEndingOn(h, dateStr) : weeksEndingOn(h, addDays(wk, -1))) * 7;
    }
    return isDone(habitId, dateStr) ? streakEndingOn(habitId, dateStr) : streakEndingOn(habitId, addDays(dateStr, -1));
  }
  function streakBonusFor(streak) { return Math.floor(streak / 7) * (settings.streakBonus || 0); }
  // Coins for one tick. A habit pays its day's coins once in total, split over its ticks (10 -> 5+5, or 3+3+4).
  // A late catch-up tick (a past day) pays the plain amount, with no streak boost.
  function habitCoins(habit, dateStr, tickIdx) {
    const need = ticksNeeded(habit);
    const total = habit.coins || HABIT_COINS;
    const share = need === 1 ? total : (tickIdx === need - 1 ? total - Math.floor(total / need) * (need - 1) : Math.floor(total / need));
    let bonus = 0;
    if (dateStr >= todayStr()) {
      bonus = freqOf(habit).kind === 'perWeek'
        ? weeksEndingOn(habit, addDays(weekStartOf(dateStr), -1)) * (settings.streakBonus || 0)
        : streakBonusFor(1 + streakEndingOn(habit.id, addDays(dateStr, -1))); // the streak once this tick counts
    }
    return Math.round(share * (1 + bonus) * (settings.coinsEarned || 1));
  }
  // What a whole day of this habit would pay.
  function habitDayTotal(habit, dateStr) {
    let t = 0; for (let k = 0; k < ticksNeeded(habit); k++) t += habitCoins(habit, dateStr, k); return t;
  }
  // Coins a habit actually paid on a day (null if none).
  function habitPaidOn(habitId, dateStr) {
    const rows = ledger.filter(e => e.kind === 'habit' && e.sourceId === habitId && e.date === dateStr);
    return rows.length ? rows.reduce((s, e) => s + (Number(e.amount) || 0), 0) : null;
  }
  function streakLabel(h, daysEq) {
    if (h && freqOf(h).kind === 'perWeek') { const w = Math.round(daysEq / 7); return `${w} ${w === 1 ? 'week' : 'weeks'}`; }
    return `${daysEq} ${daysEq === 1 ? 'day' : 'days'}`;
  }
  function balance() { return ledger.reduce((sum, e) => sum + (Number(e.amount) || 0), 0); }
  // ---------- Limits: who is allowed to earn coins ----------
  function payingHabitIds() { return habits.filter(h => !h.hidden).slice(0, MAX_PAYING_HABITS).map(h => h.id); }
  // Can this habit earn coins for this day? (the tick itself always counts for the streak)
  function habitPay(habit, dateStr) {
    if (!payingHabitIds().includes(habit.id)) return { ok: false, why: `only your first ${MAX_PAYING_HABITS} habits earn coins` };
    if (habit.createdOn && dateStr <= habit.createdOn) return { ok: false, why: 'a new habit earns from the next day' };
    const others = new Set(ledger.filter(e => e.kind === 'habit' && e.date === dateStr && e.sourceId !== habit.id).map(e => e.sourceId)).size;
    if (others >= MAX_PAYING_HABITS) return { ok: false, why: `${MAX_PAYING_HABITS} habits have already paid that day` };
    return { ok: true, why: '' };
  }
  // Can a to-do on this day earn coins? Only today or the last DAYS_BACK days, and 50 paid to-dos a day.
  function taskPay(dateStr, taskId) {
    const today = todayStr();
    if (dateStr > today) return { ok: false, why: 'a to-do for a future day earns nothing' };
    if (dateStr < addDays(today, -DAYS_BACK)) return { ok: false, why: `to-dos older than ${DAYS_BACK} days earn nothing` };
    const others = ledger.filter(e => e.kind === 'task' && e.date === dateStr && e.sourceId !== taskId).length;
    if (others >= MAX_PAID_TODOS_PER_DAY) return { ok: false, why: `${MAX_PAID_TODOS_PER_DAY} to-dos have already paid that day` };
    return { ok: true, why: '' };
  }
  function goalsAddedThisMonth() {
    const month = todayStr().slice(0, 7);
    return goals.filter(g => g.createdOn && g.createdOn.slice(0, 7) === month).length;
  }
  // Can this goal be marked reached (and paid) now?
  function goalCanPay(g) {
    const steps = goalSteps(g);
    if (steps.length < GOAL_MIN_STEPS) return { ok: false, why: `Add at least ${GOAL_MIN_STEPS} steps first.` };
    if (steps.some(s => !s.done)) return { ok: false, why: 'Tick every step first.' };
    if (g.createdOn && g.createdOn >= todayStr()) return { ok: false, why: 'A goal can be marked reached from the day after you add it.' };
    return { ok: true, why: '' };
  }
  function earnedOn(dateStr) { return ledger.filter(e => e.date === dateStr && e.amount > 0).reduce((s, e) => s + e.amount, 0); }

  // ---------- Firestore: load once, then listen for changes ----------
  async function start() {
    stop();
    if (!currentUid) return;
    build();
    viewDate = todayStr();
    try {
      const s = await db.collection('users').doc(currentUid).collection('game').doc('settings').get();
      if (s.exists) {
        const v = s.data() || {};
        if (typeof v.coinsEarned === 'number') settings.coinsEarned = v.coinsEarned;
        if (typeof v.streakBonus === 'number') settings.streakBonus = v.streakBonus;
      }
    } catch (err) { /* no settings yet: Normal difficulty */ }

    unsubs.push(col('habits').onSnapshot((snap) => {
      habits = snap.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => (a.order || 0) - (b.order || 0));
      if (!habits.length && !snap.metadata.fromCache && !seeded) seedHabits();
      renderHabits(); renderSummary();
    }, (err) => showError(err, 'Could not load your habits.')));

    unsubs.push(col('habitLogs').onSnapshot((snap) => {
      logs = {};
      snap.docs.forEach(d => { logs[d.id] = (d.data() && d.data().habits) || {}; });
      renderHabits(); renderSummary();
    }, (err) => showError(err, 'Could not load your habit ticks.')));

    unsubs.push(col('goals').onSnapshot((snap) => {
      goals = snap.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => (a.order || 0) - (b.order || 0));
      renderGoals(); renderSummary();
      // Goal tags on to-dos show goal names, so redraw the to-do list if it has any.
      if (typeof checklist !== 'undefined' && checklist.some(it => it.goalLink) && editingCheckIdx === null) renderChecklist();
    }, (err) => showError(err, 'Could not load your goals.')));

    unsubs.push(col('ledger').onSnapshot((snap) => {
      ledger = snap.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => (b.at || 0) - (a.at || 0));
      renderBalance();
      renderLedger();
      renderTasks();
      renderSummary();
    }, (err) => showError(err, 'Could not load your coins.')));
  }

  function stop() {
    unsubs.forEach(u => { try { u(); } catch (e) {} });
    unsubs = [];
    habits = []; logs = {}; goals = []; ledger = []; seeded = false;
    if (window.Finance) Finance.stop();
  }

  async function seedHabits() {
    seeded = true;
    const batch = db.batch();
    // Fixed ids, so two devices seeding at once just write the same thing.
    DEFAULT_HABITS.forEach((h, i) => {
      batch.set(col('habits').doc(h.id), {
        name: h.name, icon: h.icon, room: h.room, activity: h.activity, theme: h.theme,
        freq: { kind: 'daily', n: 1 }, coins: HABIT_COINS, order: i, hidden: false, createdAt: Date.now()
      });
    });
    try { await batch.commit(); } catch (err) { showError(err, 'Could not set up your starter habits.'); }
  }

  // ---------- Actions ----------
  // Tapping a habit's tick box. A once-a-day (or weekly) habit has one box; a several-times-a-day habit has
  // one box per tick: tap the next empty one to tick, or the last ticked one to take it back.
  function tapHabit(habitId, k) {
    const h = habitById(habitId);
    if (!h) return;
    const need = ticksNeeded(h), cur = ticksOn(habitId, viewDate);
    let delta = 0;
    if (need === 1) delta = cur ? -1 : 1;
    else if (k === cur) delta = 1;
    else if (k === cur - 1) delta = -1;
    if (delta) return changeHabitTicks(habitId, viewDate, delta, 'manual');
  }
  function setHabitTick(habitId, date, wantOn, source) { return changeHabitTicks(habitId, date, wantOn ? 1 : -1, source); }

  let flashTimer = null;
  function flash(text) {
    alertMsg = text; renderAlert();
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { if (alertMsg === text) { alertMsg = ''; renderAlert(); } }, 6000);
  }
  function timeText(ms) { return new Date(ms).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/^0/, '').toUpperCase(); }
  function habitLedgerId(habit, date, k) {
    return ticksNeeded(habit) === 1 ? `habit_${habit.id}_${date}` : `habit_${habit.id}_${date}_${k}`;
  }

  // Adds (delta +1) or removes (delta -1) one tick of a habit on a day. Used by the habit's own boxes and by a
  // to-do linked to it, so a linked pair can only ever pay once. The coin entry has its own fixed id per tick.
  async function changeHabitTicks(habitId, date, delta, source) {
    const habit = habitById(habitId);
    if (!habit || pending.has('h:' + habitId)) return;
    if (habit.createdOn && date < habit.createdOn) { flash(`${habit.name} didn't exist yet on that day.`); return; }
    const need = ticksNeeded(habit);
    const cur = ticksOn(habitId, date);
    const nextN = Math.max(0, Math.min(need, cur + delta));
    if (nextN === cur) return;
    const entry = logEntry(habitId, date) || {};
    const ats = Array.isArray(entry.ats) ? entry.ats.slice(0, cur) : (cur ? [entry.at || Date.now()] : []);
    // A several-times-a-day habit: today's ticks must be at least 3 hours apart.
    if (delta > 0 && need > 1 && date === todayStr() && cur > 0) {
      const last = ats[cur - 1];
      if (last && Date.now() - last < MIN_GAP_MS) { flash(`${habit.name}: the next tick opens at ${timeText(last + MIN_GAP_MS)} (ticks are 3 hours apart).`); return; }
    }
    const logRef = col('habitLogs').doc(date);
    const batch = db.batch();
    if (delta > 0) {
      const pay = habitPay(habit, date);
      ats.push(Date.now());
      batch.set(logRef, { habits: { [habitId]: { source: source || 'manual', at: entry.at || Date.now(), n: nextN, ats } } }, { merge: true });
      if (pay.ok) {
        batch.set(col('ledger').doc(habitLedgerId(habit, date, nextN)), {
          amount: Math.min(200, habitCoins(habit, date, nextN - 1)),
          reason: need > 1 ? `${habit.name} habit (${nextN} of ${need})` : `${habit.name} habit`,
          kind: 'habit', date, dayNum: dayNum(date), sourceId: habitId, at: Date.now()
        });
      } else setStatus(`${habit.name} ticked, but no coins: ${pay.why}.`);
    } else {
      ats.pop();
      if (nextN === 0) batch.set(logRef, { habits: { [habitId]: firebase.firestore.FieldValue.delete() } }, { merge: true });
      else batch.set(logRef, { habits: { [habitId]: { n: nextN, ats } } }, { merge: true });
      batch.delete(col('ledger').doc(habitLedgerId(habit, date, cur)));
    }
    pending.add('h:' + habitId);
    renderHabits();
    try {
      await batch.commit();
      // A habit that has to-dos linked to it ticks them too (only reads the day if a link was ever made).
      if (source !== 'todo' && habit.linked && need === 1) await syncTodosFromHabit(habitId, date, delta > 0);
    }
    catch (err) { showError(err, 'Could not save that tick. Please try again.'); }
    finally { pending.delete('h:' + habitId); renderHabits(); }
  }

  // Ticks/unticks the to-dos linked to a habit on one day.
  async function syncTodosFromHabit(habitId, date, done) {
    const match = it => it.habitLink && it.habitLink.habitId === habitId && it.status !== 'rescheduled' && !!it.done !== done;
    const onScreen = typeof currentDateStr === 'function' && currentDateStr() === date && typeof checklist !== 'undefined';
    if (onScreen) {
      const hit = checklist.filter(match);
      if (!hit.length) return;
      hit.forEach(it => setTodoDone(it, done));
      renderChecklist();
      await saveDay();
      for (const it of hit) await syncStepFromTodo(it);
    } else {
      const r = await dbGet('day:' + date);
      if (!r || !r.value) return;
      const data = JSON.parse(r.value);
      data.checklist = data.checklist || [];
      if (window.TaskRepeats) TaskRepeats.apply(date, data.checklist);
      const hit = data.checklist.filter(match);
      if (!hit.length) return;
      hit.forEach(it => setTodoDone(it, done));
      await dbSet('day:' + date, JSON.stringify(data));
      for (const it of hit) await syncStepFromTodo(it);
    }
    tasksForDate.date = null;
    renderTasks();
  }

  // Called by index.html when a to-do is ticked or unticked.
  async function onTaskToggle(dateStr, item) {
    if (!currentUid || !item || !item.id) return;
    tasksForDate.date = null; // the Tasks page re-reads the to-do list
    try {
      // Same ledger id whether ticked here or from the goal's step, so it only ever pays once.
      if (item.habitLink) await setHabitTick(item.habitLink.habitId, dateStr, !!item.done, 'todo'); // pays the habit's coins once
      else await taskLedgerWrite(dateStr, item.id, item.text, !!item.done);
      await syncStepFromTodo(item);
    } catch (err) { showError(err, 'Could not update the coins for that to-do.'); }
  }
  // Called by index.html when a to-do is removed: a ticked one gives its coins back.
  async function onTaskRemoved(dateStr, item) {
    if (!currentUid || !item || !item.id) return;
    tasksForDate.date = null;
    try {
      if (item.goalLink) await unlinkTodo(Object.assign({}, item), false); // the step stays on the goal
      if (item.done) await col('ledger').doc(`task_${dateStr}_${item.id}`).delete();
    } catch (err) { showError(err, 'Could not take back the coins for that to-do.'); }
  }

  // ---------- Goals: finish-by date, steps, progress ----------
  // A goal: { name, reward, dueDate, reached, reachedOn, order, steps: [{ id, text, done, doneOn, task }] }
  // step.task = { date, taskId } when the step is also a to-do in the timetable.
  // Coins for a linked step come ONLY from its to-do's ledger entry
  // (task_{date}_{taskId}), so ticking it from either side can never pay twice.
  function goalSteps(g) { return Array.isArray(g.steps) ? g.steps : []; }
  function goalPercent(g) {
    const s = goalSteps(g);
    if (!s.length) return g.reached ? 100 : 0;
    return Math.round(s.filter(x => x.done).length / s.length * 100);
  }
  function daysBetween(a, b) {
    const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number);
    return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  }
  function dueLabel(g) {
    if (g.reached) return { text: 'Reached ' + shortDay(g.reachedOn || todayStr()), late: false };
    if (!g.dueDate) return { text: 'No finish date', late: false };
    const n = daysBetween(todayStr(), g.dueDate);
    if (n > 1) return { text: `${n} days left`, late: false };
    if (n === 1) return { text: '1 day left', late: false };
    if (n === 0) return { text: 'Due today', late: false };
    return { text: `${-n} ${n === -1 ? 'day' : 'days'} late`, late: true };
  }
  function saveSteps(goalId, steps) { return col('goals').doc(goalId).update({ steps }); }
  // 2026-12-20 -> 20261220. Stored on every coin entry so Firebase's rule can refuse future dates.
  function dayNum(dateStr) { return Number(String(dateStr).replace(/-/g, '')); }
  function newId(prefix) { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }

  // Changes one to-do in a day's list, wherever that day is (on screen or saved).
  async function modifyTodo(dateStr, taskId, fn) {
    if (typeof currentDateStr === 'function' && currentDateStr() === dateStr && typeof checklist !== 'undefined') {
      const item = checklist.find(it => it.id === taskId);
      if (!item) return null;
      fn(item);
      renderChecklist();
      await saveDay();
      return item;
    }
    const r = await dbGet('day:' + dateStr);
    if (!r || !r.value) return null;
    const data = JSON.parse(r.value);
    const item = (data.checklist || []).find(it => it.id === taskId);
    if (!item) return null;
    fn(item);
    await dbSet('day:' + dateStr, JSON.stringify(data));
    return item;
  }
  // Adds a new to-do to a day's list (same shape the timetable uses).
  async function addTodo(dateStr, item) {
    if (typeof currentDateStr === 'function' && currentDateStr() === dateStr && typeof checklist !== 'undefined') {
      checklist.push(item); renderChecklist(); await saveDay(); return;
    }
    const [y, m, d] = dateStr.split('-');
    const r = await dbGet('day:' + dateStr);
    const data = (r && r.value) ? JSON.parse(r.value)
      : { weekday: weekdayNames[new Date(Number(y), Number(m) - 1, Number(d)).getDay()], date: `${d}/${m}/${y}`, events: [], checklist: [] };
    data.checklist = data.checklist || [];
    data.checklist.push(item);
    await dbSet('day:' + dateStr, JSON.stringify(data));
    if (typeof refreshSavedDays === 'function') refreshSavedDays();
  }
  function taskLedgerWrite(dateStr, taskId, text, done) {
    const ref = col('ledger').doc(`task_${dateStr}_${taskId}`);
    if (done) {
      const pay = taskPay(dateStr, taskId);
      if (!pay.ok) { setStatus(`To-do ticked, but no coins: ${pay.why}.`); return Promise.resolve(); }
    }
    return done
      ? ref.set({ amount: Math.round(TASK_COINS * (settings.coinsEarned || 1)), reason: 'Task: ' + text, kind: 'task', date: dateStr, dayNum: dayNum(dateStr), sourceId: taskId, at: Date.now() })
      : ref.delete();
  }

  async function toggleGoal(goalId) {
    const g = goals.find(x => x.id === goalId);
    if (!g || pending.has('g:' + goalId)) return;
    if (!g.reached && !goalCanPay(g).ok) { renderGoals(); return; }
    const batch = db.batch();
    const ledgerRef = col('ledger').doc(`goal_${goalId}`);
    if (!g.reached) {
      const amount = Math.min(GOAL_MAX, Math.round(g.reward * (settings.coinsEarned || 1)));
      batch.update(col('goals').doc(goalId), { reached: true, reachedOn: todayStr() });
      batch.set(ledgerRef, { amount, reason: 'Goal: ' + g.name, kind: 'goal', date: todayStr(), dayNum: dayNum(todayStr()), sourceId: goalId, at: Date.now() });
    } else {
      batch.update(col('goals').doc(goalId), { reached: false, reachedOn: null });
      batch.delete(ledgerRef);
    }
    pending.add('g:' + goalId);
    renderGoals();
    try { await batch.commit(); }
    catch (err) { showError(err, 'Could not update that goal.'); }
    finally { pending.delete('g:' + goalId); renderGoals(); }
  }

  async function saveGoalForm() {
    const name = ($('trkGoalName').value || '').trim();
    const reward = Number($('trkGoalReward').value);
    const dueDate = $('trkGoalDue').value || null;
    const errEl = $('trkGoalError');
    if (!name) { errEl.textContent = 'Give your goal a name.'; return; }
    if (!(reward >= GOAL_MIN && reward <= GOAL_MAX)) { errEl.textContent = `Reward must be ${GOAL_MIN} to ${GOAL_MAX} coins.`; return; }
    try {
      if (editingGoalId) {
        const g = goals.find(x => x.id === editingGoalId);
        // A reached goal's reward is already in the ledger, so its reward can't change.
        const upd = { name, dueDate };
        if (g && !g.reached) upd.reward = reward;
        await col('goals').doc(editingGoalId).update(upd);
      } else {
        if (goalsAddedThisMonth() >= MAX_GOALS_PER_MONTH) { errEl.textContent = `You've added ${MAX_GOALS_PER_MONTH} goals this month. The next one opens on the 1st.`; return; }
        await col('goals').doc(newId('g')).set({ name, reward, dueDate, reached: false, reachedOn: null, steps: [], order: Date.now(), createdAt: Date.now(), createdOn: todayStr() });
      }
      addingGoal = false; editingGoalId = null;
      renderGoals();
    } catch (err) { showError(err, 'Could not save that goal.'); }
  }

  async function deleteGoal(goalId) {
    const g = goals.find(x => x.id === goalId);
    if (!g || g.reached) return; // a reached goal must be undone first, so coins stay right
    try {
      // Linked to-dos stay on your list; they just lose their goal tag.
      for (const s of goalSteps(g)) if (s.task) await modifyTodo(s.task.date, s.task.taskId, it => { delete it.goalLink; });
      await col('goals').doc(goalId).delete();
    } catch (err) { showError(err, 'Could not delete that goal.'); }
  }

  // Ticking a step on the Goals page. A linked step ticks its to-do too.
  async function toggleStep(goalId, stepId) {
    const g = goals.find(x => x.id === goalId);
    if (!g || pending.has('s:' + stepId)) return;
    const steps = goalSteps(g).map(s => Object.assign({}, s));
    const s = steps.find(x => x.id === stepId);
    if (!s) return;
    s.done = !s.done;
    s.doneOn = s.done ? todayStr() : null;
    pending.add('s:' + stepId);
    renderGoals();
    try {
      if (s.task) {
        const item = await modifyTodo(s.task.date, s.task.taskId, it => setTodoDone(it, s.done));
        if (item && item.habitLink) await setHabitTick(item.habitLink.habitId, s.task.date, s.done, 'todo');
        else if (item) await taskLedgerWrite(s.task.date, s.task.taskId, item.text, s.done);
        else s.task = null; // the to-do was deleted meanwhile
        tasksForDate.date = null;
      }
      await saveSteps(goalId, steps);
    } catch (err) { showError(err, 'Could not update that step.'); }
    finally { pending.delete('s:' + stepId); renderGoals(); }
  }

  async function addStep(goalId) {
    const g = goals.find(x => x.id === goalId);
    const text = ($('trkStepText').value || '').trim();
    const date = $('trkStepDate').value || null;
    if (!g) return;
    if (!text) { $('trkStepError').textContent = 'Write what the step is.'; return; }
    const step = { id: newId('s'), text, done: false, doneOn: null, task: null };
    try {
      if (date) {
        const taskId = newId('t');
        await addTodo(date, { id: taskId, text, done: false, goalLink: { goalId, stepId: step.id } });
        step.task = { date, taskId };
      }
      await saveSteps(goalId, goalSteps(g).concat([step]));
      addingStepFor = null;
      renderGoals();
    } catch (err) { showError(err, 'Could not add that step.'); }
  }

  async function deleteStep(goalId, stepId) {
    const g = goals.find(x => x.id === goalId);
    if (!g) return;
    const s = goalSteps(g).find(x => x.id === stepId);
    try {
      if (s && s.task) await modifyTodo(s.task.date, s.task.taskId, it => { delete it.goalLink; });
      await saveSteps(goalId, goalSteps(g).filter(x => x.id !== stepId));
    } catch (err) { showError(err, 'Could not remove that step.'); }
  }

  // ---------- Linking a to-do (in the timetable) to a goal's step ----------
  // Called when a to-do is ticked in the timetable: keeps its step in step.
  async function syncStepFromTodo(item) {
    if (!item.goalLink) return;
    const g = goals.find(x => x.id === item.goalLink.goalId);
    if (!g) return;
    const steps = goalSteps(g).map(s => Object.assign({}, s));
    const s = steps.find(x => x.id === item.goalLink.stepId);
    if (!s || s.done === !!item.done) return;
    s.done = !!item.done; s.doneOn = s.done ? todayStr() : null;
    await saveSteps(g.id, steps);
  }

  let linkPanel = null; // { idx, goalId, stepId }
  function openLinkPanel(idx) {
    const item = checklist[idx];
    if (!item) return;
    habitPanel = null;
    const open = goals.filter(g => !g.reached);
    linkPanel = {
      idx,
      goalId: item.goalLink ? item.goalLink.goalId : (open[0] ? open[0].id : ''),
      stepId: item.goalLink ? item.goalLink.stepId : 'new', error: ''
    };
    renderChecklist();
  }
  function linkPanelHtml() {
    const item = checklist[linkPanel.idx];
    const open = goals.filter(g => !g.reached || (item.goalLink && item.goalLink.goalId === g.id));
    if (!open.length) {
      return `<div class="repeat-panel goal-panel"><span>You have no goals in progress yet. Add one on the Tracker's Goals page first.</span>
        <div class="rp-actions"><button type="button" class="secondary" data-gl="cancel">Close</button></div></div>`;
    }
    const g = open.find(x => x.id === linkPanel.goalId) || open[0];
    linkPanel.goalId = g.id;
    const free = goalSteps(g).filter(s => !s.task || (s.task.taskId === item.id));
    const goalOpts = open.map(x => `<option value="${esc(x.id)}" ${x.id === g.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    const stepOpts = `<option value="new" ${linkPanel.stepId === 'new' ? 'selected' : ''}>Make this a new step</option>` +
      free.map(s => `<option value="${esc(s.id)}" ${s.id === linkPanel.stepId ? 'selected' : ''}>${esc(s.text)}${s.done ? ' (done)' : ''}</option>`).join('');
    return `
      <div class="repeat-panel goal-panel">
        <div class="rp-row"><label>Goal <select class="gl-goal">${goalOpts}</select></label></div>
        <div class="rp-row"><label>Step <select class="gl-step">${stepOpts}</select></label></div>
        <p class="rp-hint">Ticking this to-do will tick the step, and ticking the step will tick this to-do. Coins are only paid once.</p>
        <p class="rp-error">${esc(linkPanel.error)}</p>
        <div class="rp-actions">
          ${item.goalLink ? '<button type="button" class="secondary" data-gl="unlink">Unlink</button>' : ''}
          <button type="button" class="secondary" data-gl="cancel">Cancel</button>
          <button type="button" class="stamp" data-gl="save">Link</button>
        </div>
      </div>`;
  }
  async function saveLink() {
    const item = checklist[linkPanel.idx];
    const g = goals.find(x => x.id === linkPanel.goalId);
    if (!item || !g) { linkPanel = null; renderChecklist(); return; }
    const date = currentDateStr();
    if (!item.id) item.id = newId('t');
    // Unlink from an earlier goal or step first.
    if (item.goalLink && (item.goalLink.goalId !== g.id || item.goalLink.stepId !== linkPanel.stepId)) await unlinkTodo(item, false);
    const steps = goalSteps(g).map(s => Object.assign({}, s));
    let step;
    if (linkPanel.stepId === 'new') {
      step = { id: newId('s'), text: item.text, done: !!item.done, doneOn: item.done ? date : null, task: { date, taskId: item.id } };
      steps.push(step);
    } else {
      step = steps.find(s => s.id === linkPanel.stepId);
      if (!step) { linkPanel.error = 'That step no longer exists.'; renderChecklist(); return; }
      step.task = { date, taskId: item.id };
      if (step.done && !item.done) {   // the step was already done: tick the to-do to match
        setTodoDone(item, true);
        await taskLedgerWrite(date, item.id, item.text, true);
      }
      step.done = !!item.done; step.doneOn = step.done ? (step.doneOn || date) : null;
    }
    item.goalLink = { goalId: g.id, stepId: step.id };
    linkPanel = null;
    renderChecklist();
    scheduleAutoSave();
    try { await saveSteps(g.id, steps); statusMsg.textContent = `Linked to "${g.name}".`; }
    catch (err) { showError(err, 'Could not link that to-do.'); }
  }
  async function unlinkTodo(item, rerender) {
    const link = item.goalLink;
    delete item.goalLink;
    const g = link && goals.find(x => x.id === link.goalId);
    if (g) {
      const steps = goalSteps(g).map(s => s.id === link.stepId ? Object.assign({}, s, { task: null }) : s);
      try { await saveSteps(g.id, steps); } catch (err) { showError(err, 'Could not unlink that to-do.'); }
    }
    if (rerender !== false) { linkPanel = null; renderChecklist(); scheduleAutoSave(); }
  }
  // Called at the end of renderChecklist(): the goal tag on each to-do, and the open panel.
  function afterChecklistRender() {
    if (typeof checkList === 'undefined') return;
    checkList.querySelectorAll('.check-item').forEach(li => {
      const item = checklist[Number(li.dataset.idx)];
      if (!item || li.classList.contains('editing')) return;
      const text = li.querySelector('.check-text');
      if (!text) return;
      if (item.habitLink) {
        const h = habits.find(x => x.id === item.habitLink.habitId);
        if (h) text.insertAdjacentHTML('afterend', `<span class="goal-flag habit-flag" title="Linked to a habit">${esc(h.icon)} ${esc(h.name)}</span>`);
      }
      if (item.goalLink) {
        const g = goals.find(x => x.id === item.goalLink.goalId);
        if (g) text.insertAdjacentHTML('afterend', `<span class="goal-flag" title="Step of a goal">🎯 ${esc(g.name)}</span>`);
      }
    });
    if (habitPanel) {
      const li = checkList.querySelector(`.check-item[data-idx="${habitPanel.idx}"]`);
      if (li) li.insertAdjacentHTML('beforeend', habitPanelHtml()); else habitPanel = null;
    }
    if (linkPanel) {
      const li = checkList.querySelector(`.check-item[data-idx="${linkPanel.idx}"]`);
      if (li) li.insertAdjacentHTML('beforeend', linkPanelHtml()); else linkPanel = null;
    }
  }
  // ---------- Linking a to-do to a habit (so it pays once, with the habit's coins) ----------
  let habitPanel = null; // { idx, habitId, error }
  function guessHabit(text) {
    const words = String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3);
    const vis = habits.filter(h => !h.hidden && ticksNeeded(h) === 1);
    return vis.find(h => words.some(w => `${h.name} ${h.activity || ''}`.toLowerCase().includes(w))) || vis[0] || null;
  }
  function openHabitPanel(idx) {
    const item = checklist[idx];
    if (!item) return;
    linkPanel = null;
    const guess = item.habitLink ? { id: item.habitLink.habitId } : guessHabit(item.text);
    habitPanel = { idx, habitId: guess ? guess.id : '', error: '' };
    renderChecklist();
  }
  function habitPanelHtml() {
    const item = checklist[habitPanel.idx];
    const vis = habits.filter(h => !h.hidden && ticksNeeded(h) === 1);
    if (!vis.length) {
      return `<div class="repeat-panel goal-panel"><span>No habit to link to yet. Habits you do 2 or 3 times a day can't be linked to a to-do.</span>
        <div class="rp-actions"><button type="button" class="secondary" data-hl="cancel">Close</button></div></div>`;
    }
    const opts = vis.map(h => `<option value="${esc(h.id)}" ${h.id === habitPanel.habitId ? 'selected' : ''}>${esc(h.icon)} ${esc(h.name)}</option>`).join('');
    return `
      <div class="repeat-panel goal-panel">
        <div class="rp-row"><label>Habit <select class="hl-habit">${opts}</select></label></div>
        <p class="rp-hint">Ticking this to-do ticks the habit for this day, and ticking the habit ticks this to-do. You get the habit's coins once, not the to-do's ${TASK_COINS} as well.</p>
        <p class="rp-error">${esc(habitPanel.error)}</p>
        <div class="rp-actions">
          ${item && item.habitLink ? '<button type="button" class="secondary" data-hl="unlink">Unlink</button>' : ''}
          <button type="button" class="secondary" data-hl="cancel">Cancel</button>
          <button type="button" class="stamp" data-hl="save">Link</button>
        </div>
      </div>`;
  }
  async function saveHabitLink() {
    const item = checklist[habitPanel.idx];
    const h = habits.find(x => x.id === habitPanel.habitId);
    if (!item || !h) { habitPanel = null; renderChecklist(); return; }
    const date = currentDateStr();
    if (!item.id) item.id = newId('t');
    item.habitLink = { habitId: h.id };
    habitPanel = null;
    try {
      await col('ledger').doc(`task_${date}_${item.id}`).delete();   // the to-do's own 5 coins never add to the habit's
      if (!h.linked) await col('habits').doc(h.id).update({ linked: true });
      if (item.repeatId && window.TaskRepeats) await TaskRepeats.setHabitLink(item.repeatId, item.habitLink);
      if (isDone(h.id, date) && !item.done) { item.done = true; await syncStepFromTodo(item); }   // the habit was already done
      else if (item.done && !isDone(h.id, date)) await setHabitTick(h.id, date, true, 'todo');
      tasksForDate.date = null;
      statusMsg.textContent = `Linked to the "${h.name}" habit.`;
    } catch (err) { showError(err, 'Could not link that to-do.'); }
    renderChecklist();
    scheduleAutoSave();
  }
  async function unlinkHabit(item) {
    const link = item.habitLink;
    delete item.habitLink;
    habitPanel = null;
    try { if (link && item.repeatId && window.TaskRepeats) await TaskRepeats.setHabitLink(item.repeatId, null); }
    catch (err) { showError(err, 'Could not unlink that to-do.'); }
    tasksForDate.date = null;
    renderChecklist();
    scheduleAutoSave();
  }

  function onChecklistClick(e) {
    const openBtn = e.target.closest('.goal-link-btn');
    if (openBtn) { e.stopPropagation(); openLinkPanel(Number(openBtn.dataset.idx)); return; }
    const habitBtn = e.target.closest('.habit-link-btn');
    if (habitBtn) { e.stopPropagation(); openHabitPanel(Number(habitBtn.dataset.idx)); return; }
    const hb = e.target.closest('[data-hl]');
    if (hb) {
      e.stopPropagation();
      if (hb.dataset.hl === 'cancel') { habitPanel = null; renderChecklist(); }
      else if (hb.dataset.hl === 'save') saveHabitLink();
      else if (hb.dataset.hl === 'unlink') { const it = checklist[habitPanel.idx]; if (it) unlinkHabit(it); }
      return;
    }
    const b = e.target.closest('[data-gl]');
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.gl === 'cancel') { linkPanel = null; renderChecklist(); }
    else if (b.dataset.gl === 'save') saveLink();
    else if (b.dataset.gl === 'unlink') { const it = checklist[linkPanel.idx]; if (it) unlinkTodo(it); }
  }
  function onChecklistChange(e) {
    if (habitPanel && e.target.classList.contains('hl-habit')) { habitPanel.habitId = e.target.value; return; }
    if (!linkPanel) return;
    if (e.target.classList.contains('gl-goal')) { linkPanel.goalId = e.target.value; linkPanel.stepId = 'new'; renderChecklist(); }
    else if (e.target.classList.contains('gl-step')) { linkPanel.stepId = e.target.value; }
  }
  function wireChecklist() {
    if (typeof checkList === 'undefined' || checkList.dataset.goalsWired) return;
    checkList.dataset.goalsWired = '1';
    checkList.addEventListener('click', onChecklistClick, true);
    checkList.addEventListener('change', onChecklistChange);
  }
  wireChecklist();

  async function saveHabitEdits() {
    const errEl = $('trkHabitError');
    const list = editingHabits;
    if (list.some(h => !h.name.trim())) { errEl.textContent = 'Every habit needs an activity name.'; return; }
    if (list.some(h => h.durNum !== '' && !(Number(h.durNum) >= 0))) { errEl.textContent = 'How long should be a number, or left empty.'; return; }
    const batch = db.batch();
    list.forEach((h, i) => {
      const data = {
        name: h.name.trim(), icon: (h.icon || '⭐').trim(), room: h.room || 'living',
        activity: h.activity || h.name.trim().toLowerCase(), coins: h.coins || HABIT_COINS,
        order: i, hidden: !!h.hidden, createdAt: h.createdAt || Date.now()
      };
      if (h.createdOn) data.createdOn = h.createdOn; // new habits earn from the next day
      const f = FREQS.find(x => x.id === h.freqId) || FREQS[0];
      data.freq = { kind: f.kind, n: f.n };
      const mins = Number(h.durNum) * (h.durUnit === 'hours' ? 60 : 1);
      data.minutes = h.durNum !== '' && mins > 0 ? Math.round(mins) : null;
      data.theme = h.theme || suggestTheme(h.name, h.icon);
      data.themeManual = !!h.themeManual;
      batch.set(col('habits').doc(h.id), data, { merge: true });
    });
    deletedHabitIds.forEach(id => batch.delete(col('habits').doc(id)));
    try {
      await batch.commit();
      editingHabits = null; deletedHabitIds = []; confirmDel = null; iconPickFor = null;
      renderHabits();
    } catch (err) { showError(err, 'Could not save your habit changes.'); }
  }

  // ---------- Tasks page: reads the to-do list for the day shown ----------
  // One tap on a to-do's box. A counted to-do ("Workout x2") only ticks (and pays) on its last tap.
  function tapTodo(it) {
    const was = !!it.done;
    if (it.need > 1) {
      if (!it.done) { it.got = (it.got || 0) + 1; if (it.got >= it.need) it.done = true; }
      else { it.done = false; it.got = it.need - 1; }
    } else it.done = !it.done;
    if (!it.id) it.id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    return was !== !!it.done;
  }
  async function tickTaskFromTab(i) {
    const date = viewDate;
    const shown = tasksForDate.items[i];
    if (!shown || tasksForDate.date !== date) return;
    const key = 't:' + (shown.id || i);
    if (pending.has(key)) return;
    pending.add(key);
    try {
      const onScreen = typeof currentDateStr === 'function' && currentDateStr() === date && typeof checklist !== 'undefined';
      let item;
      if (onScreen) {
        // Find it in the list the timetable is showing right now (the list can be replaced after a save).
        item = (shown.id ? checklist.find(x => x.id === shown.id) : null) || (checklist[shown.__i] && checklist[shown.__i].text === shown.text ? checklist[shown.__i] : null);
        if (!item) return;
        const changed = tapTodo(item);
        renderChecklist();
        await saveDay();
        if (changed) await onTaskToggle(date, item);
      } else {
        const r = await dbGet('day:' + date);
        const data = (r && r.value) ? JSON.parse(r.value) : null;
        if (!data) return;
        data.checklist = data.checklist || [];
        if (window.TaskRepeats) TaskRepeats.apply(date, data.checklist);
        item = (shown.id ? data.checklist.find(x => x.id === shown.id) : null) || data.checklist[shown.__i];
        if (!item) return;
        const changed = tapTodo(item);
        await dbSet('day:' + date, JSON.stringify(data));
        if (changed) await onTaskToggle(date, item);
      }
    } catch (err) { showError(err, 'Could not tick that to-do.'); }
    finally { pending.delete(key); tasksForDate.date = null; renderTasks(); }
  }
  async function loadTasksFor(dateStr) {
    let items = null;
    // The day on screen in the timetable is already in memory.
    if (typeof currentDateStr === 'function' && currentDateStr() === dateStr && typeof checklist !== 'undefined') {
      items = checklist.slice();
    } else {
      try {
        const r = await dbGet('day:' + dateStr);
        items = (r && r.value) ? (JSON.parse(r.value).checklist || []) : [];
      } catch (err) { items = []; }
      if (window.TaskRepeats) TaskRepeats.apply(dateStr, items);
    }
    items.forEach((it, n) => { if (it && typeof it === 'object') Object.defineProperty(it, '__i', { value: n, enumerable: false, configurable: true }); });
    tasksForDate = { date: dateStr, items: items.filter(it => it.status !== 'rescheduled') };
    renderTasks();
  }

  // ---------- Building the page ----------
  function build() {
    if (built) return;
    built = true;
    const root = $('trackerSection');
    root.innerHTML = `
      <div class="trk">
        <section class="trk-balance" aria-label="Coin balance">
          <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20" fill="#E8C46A" stroke="#B48A2C" stroke-width="2"/><circle cx="22" cy="22" r="13" fill="none" stroke="#B48A2C" stroke-width="2"/><path d="M22 15v14M18 18h6a3 3 0 0 1 0 6h-4a3 3 0 0 0 0 6h6" fill="none" stroke="#7A5A14" stroke-width="2" stroke-linecap="round"/></svg>
          <div class="trk-balance-main">
            <span class="trk-eyebrow">Coin balance</span>
            <span class="trk-balance-num" id="trkBalance">0</span>
          </div>
          <div class="trk-balance-today">
            <span>Today</span>
            <b id="trkToday">+0</b>
          </div>
        </section>
        <p class="trk-alert" id="trkAlert" style="display:none;"></p>
        <div class="trk-pills" role="tablist" aria-label="Tracker sections">
          <button type="button" role="tab" data-act="page" data-page="0">Habits</button>
          <button type="button" role="tab" data-act="page" data-page="1">Tasks</button>
          <button type="button" role="tab" data-act="page" data-page="2">Goals</button>
          <button type="button" role="tab" data-act="page" data-page="3">Fitness</button>
          <button type="button" role="tab" data-act="page" data-page="4">Summary</button>
          <button type="button" role="tab" data-act="page" data-page="5">Ledger</button>
          <button type="button" role="tab" data-act="page" data-page="6">Finance</button>
          <button type="button" class="trk-foldbtn" data-act="fold" aria-label="Fold the tab row">&#9652; Fold</button>
        </div>
        <button type="button" class="trk-slim" id="trkSlim" data-act="unfold" aria-label="Show all tabs" style="display:none;"><span id="trkSlimName">Habits</span><span>&#9662; All tabs</span></button>
        <div class="trk-pages" id="trkPages">
          <section class="trk-page" aria-label="Habits" id="trkHabitsPage"></section>
          <section class="trk-page" aria-label="Tasks" id="trkTasksPage"></section>
          <section class="trk-page" aria-label="Goals" id="trkGoalsPage"></section>
          <section class="trk-page trk-page-wide" aria-label="Fitness" id="trkFitnessPage"></section>
          <section class="trk-page trk-page-wide" aria-label="Summary" id="trkSummaryPage"></section>
          <section class="trk-page" aria-label="Coin ledger" id="trkLedgerPage"></section>
          <section class="trk-page trk-page-wide" aria-label="Finance" id="trkFinancePage"></section>
        </div>
        <div class="trk-dots" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span><span></span></div>
      </div>`;
    if (window.Finance) Finance.init($('trkFinancePage'), () => col('finance'));
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onInput);
    const pages = $('trkPages');
    pages.addEventListener('scroll', () => {
      const w = pages.clientWidth;
      if (!w) return;
      const i = Math.round(pages.scrollLeft / w);
      if (i !== page) { page = i; renderPills(); }
    }, { passive: true });
    renderPills();
    renderAll();
  }

  function renderAll() { renderBalance(); renderAlert(); renderHabits(); renderTasks(); renderGoals(); renderLedger(); renderSummary(); renderFitness(); }

  function renderAlert() {
    const el = $('trkAlert'); if (!el) return;
    el.textContent = alertMsg;
    el.style.display = alertMsg ? 'block' : 'none';
  }

  const PAGE_NAMES = ['Habits', 'Tasks', 'Goals', 'Fitness', 'Summary', 'Ledger', 'Finance'];
  // The tab row can fold into one slim bar. It is remembered on this device only.
  function tabsFolded() { try { return localStorage.getItem('trkTabsFolded') === '1'; } catch (e) { return false; } }
  function setTabsFolded(on) { try { localStorage.setItem('trkTabsFolded', on ? '1' : '0'); } catch (e) { /* private mode */ } renderPills(); }
  function renderPills() {
    document.querySelectorAll('#trackerSection .trk-pills button[role="tab"]').forEach((b, i) => {
      b.setAttribute('aria-selected', i === page ? 'true' : 'false');
    });
    document.querySelectorAll('#trackerSection .trk-dots span').forEach((s, i) => s.classList.toggle('on', i === page));
    const folded = tabsFolded();
    const bar = $('trkSlim'), pills = document.querySelector('#trackerSection .trk-pills');
    if (bar && pills) {
      bar.style.display = folded ? 'flex' : 'none';
      pills.style.display = folded ? 'none' : '';
      const nm = $('trkSlimName'); if (nm) nm.textContent = PAGE_NAMES[page] || '';
    }
    if (page === 6 && window.Finance) Finance.open();   // read the Finance data only when you open that tab
  }

  function renderBalance() {
    const b = $('trkBalance'); if (!b) return;
    b.textContent = balance().toLocaleString('en-GB');
    $('trkToday').textContent = '+' + earnedOn(todayStr());
  }

  function renderHabits() {
    const el = $('trkHabitsPage'); if (!el) return;
    if (editingHabits) { el.innerHTML = habitEditHtml(); return; }
    const today = todayStr();
    const minDate = addDays(today, -DAYS_BACK);
    const frozen = isFrozen(viewDate);
    const rows = habits.filter(h => !h.hidden).map(h => {
      const f = freqOf(h), need = ticksNeeded(h);
      const cur = ticksOn(h.id, viewDate);
      const on = isDone(h.id, viewDate);
      const streak = shownStreak(h.id, viewDate);
      const bonusPct = Math.round(streakBonusFor(on ? streak : streak + 1) * 100);
      const paid = habitPaidOn(h.id, viewDate);
      const pay = habitPay(h, viewDate);
      const noCoinsText = (pay.why || '').startsWith('a new habit') ? 'from tomorrow' : 'no coins';
      // ticked: what it paid (or "no coins" if the limits stopped it); not yet: what it would pay
      const coinsLabel = cur > 0 ? (paid != null ? '+' + paid : (pay.ok ? '+' + habitCoins(h, viewDate, cur - 1) : noCoinsText))
                                 : (pay.ok ? String(habitDayTotal(h, viewDate)) : noCoinsText);
      const streakText = streak > 0 ? `🔥 ${streakLabel(h, streak)}${bonusPct ? ` · +${bonusPct}% coins` : ''}` : 'No streak yet';
      const weekDone = f.kind === 'perWeek' ? datesIn(weekStartOf(viewDate), addDays(weekStartOf(viewDate), 6)).filter(d => ticksOn(h.id, d) > 0).length : 0;
      let gap = '';
      if (need > 1 && cur > 0 && cur < need && viewDate === todayStr()) {
        const e = logEntry(h.id, viewDate), last = e && Array.isArray(e.ats) ? e.ats[cur - 1] : 0;
        if (last && Date.now() - last < MIN_GAP_MS) gap = `next from ${timeText(last + MIN_GAP_MS)}`;
      }
      const meta = [durationText(h), f.kind === 'daily' ? 'every day' : f.label.toLowerCase(),
        f.kind === 'perWeek' ? `${weekDone} of ${f.n} this week` : '', need > 1 ? `${cur} of ${need} today` : '', gap, streakText].filter(Boolean).join(' · ');
      const busy = pending.has('h:' + h.id);
      const tooEarly = !!(h.createdOn && viewDate < h.createdOn);
      const theme = habitTheme(h);
      let boxes;
      if (need === 1) {
        boxes = `<button type="button" class="trk-tick${on ? ' on' : ''}" data-act="tick" data-id="${esc(h.id)}" data-k="0" aria-pressed="${on}" aria-label="${on ? 'Untick' : 'Tick'} ${esc(h.name)}" ${busy || tooEarly ? 'disabled' : ''}>
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>`;
      } else {
        boxes = '<span class="trk-ticks">' + Array.from({ length: need }, (_, k) => `<button type="button" class="trk-tick mini${k < cur ? ' on' : ''}" data-act="tick" data-id="${esc(h.id)}" data-k="${k}" aria-pressed="${k < cur}" aria-label="Tick ${k + 1} of ${need} for ${esc(h.name)}" ${busy || tooEarly ? 'disabled' : ''}>
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>`).join('') + '</span>';
      }
      return `
        <li class="trk-habit">
          <span class="trk-habit-icon" aria-hidden="true">${esc(h.icon)}</span>
          <div class="trk-habit-text"><span class="trk-habit-name">${esc(h.name)} <span class="trk-theme t-${theme}">${esc(themeName(theme))}</span></span><span class="trk-sub">${esc(meta)}</span></div>
          <span class="trk-coins${cur > 0 ? ' on' : ''}" ${pay.ok ? '' : `title="${esc(pay.why)}"`}>${coinsLabel}</span>
          ${boxes}
        </li>`;
    }).join('');
    el.innerHTML = `
      <div class="trk-head"><h2>Habits</h2><button type="button" class="trk-btn-outline" data-act="edit-habits">Edit</button></div>
      <div class="trk-daynav">
        <button type="button" data-act="day" data-step="-1" aria-label="Previous day" ${viewDate <= minDate ? 'disabled' : ''}>&#8249;</button>
        <button type="button" class="trk-daypick" data-act="pickday" aria-expanded="${pickOpen}" title="Pick a day">${esc(prettyDay(viewDate))} &#9662;</button>
        <button type="button" data-act="day" data-step="1" aria-label="Next day" ${viewDate >= today ? 'disabled' : ''}>&#8250;</button>
      </div>
      ${pickOpen ? dayPickerHtml(minDate, today) : ''}
      ${frozen ? '<p class="trk-note">This day is blocked out, so streaks are frozen. Ticks still count.</p>' : ''}
      <ul class="trk-list">${rows || '<li class="trk-empty">Loading your habits…</li>'}</ul>`;
  }
  // Small pop-up calendar under the date: tap a day to tick habits for it.
  // Only today and the last DAYS_BACK days can be picked (the catch-up rule).
  let pickOpen = false, pickMonth = null; // pickMonth = 'YYYY-MM'
  function dayPickerHtml(minDate, today) {
    const ym = pickMonth || viewDate.slice(0, 7);
    const [y, m] = ym.split('-').map(Number);
    const first = new Date(y, m - 1, 1), daysIn = new Date(y, m, 0).getDate();
    const lead = (first.getDay() + 6) % 7;
    const monthName = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    let cells = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(d => `<span class="trk-pick-dow">${d}</span>`).join('');
    for (let i = 0; i < lead; i++) cells += '<span></span>';
    const vis = habits.filter(h => !h.hidden);
    for (let d = 1; d <= daysIn; d++) {
      const ds = `${y}-${pad(m)}-${pad(d)}`;
      const ok = ds <= today && ds >= minDate;
      const n = vis.filter(h => isDone(h.id, ds)).length;
      const cls = ['trk-pick-day', ds === viewDate ? 'sel' : '', ds === today ? 'today' : '', n ? 'has' : ''].join(' ').trim();
      const tip = `${shortDay(ds)}${n ? `: ${n} habit${n === 1 ? '' : 's'} ticked` : ''}${ok ? '' : ' (too far back to change)'}`;
      cells += `<button type="button" class="${cls}" data-act="pickgo" data-date="${ds}" ${ok ? '' : 'disabled'} title="${esc(tip)}">${d}</button>`;
    }
    const prevYm = toStr(new Date(y, m - 2, 1)).slice(0, 7), nextYm = toStr(new Date(y, m, 1)).slice(0, 7);
    return `<div class="trk-pick" role="dialog" aria-label="Pick a day">
      <div class="trk-pick-head">
        <button type="button" data-act="pickmonth" data-ym="${prevYm}" aria-label="Previous month" ${prevYm < minDate.slice(0, 7) ? 'disabled' : ''}>&#8249;</button>
        <b>${esc(monthName)}</b>
        <button type="button" data-act="pickmonth" data-ym="${nextYm}" aria-label="Next month" ${nextYm > today.slice(0, 7) ? 'disabled' : ''}>&#8250;</button>
      </div>
      <div class="trk-pick-grid">${cells}</div>
      <p class="trk-note">Dot = habits ticked that day. You can catch up on the last ${DAYS_BACK} days.</p>
    </div>`;
  }

  function ledgerAmount(id) { const e = ledger.find(x => x.id === id); return e ? e.amount : null; }

  // A working copy of a habit for the Edit form (duration shown as a number plus min/hours).
  function editCopy(h) {
    const c = Object.assign({}, h);
    const m = Number(h.minutes);
    if (m > 0) { c.durUnit = (m >= 60 && m % 60 === 0) ? 'hours' : 'min'; c.durNum = String(c.durUnit === 'hours' ? m / 60 : m); }
    else { c.durUnit = 'min'; c.durNum = ''; }
    c.freqId = freqOf(h).id;
    c.theme = habitTheme(h);
    return c;
  }
  function iconPanelHtml(i) {
    const groups = THEMES.map(t => `<div class="trk-icon-group"><span class="trk-sub">${esc(t.name)}</span><div class="trk-icon-row">${(ICON_CHOICES[t.id] || []).map(e => `<button type="button" class="trk-icon-opt" data-act="iconset" data-i="${i}" data-e="${esc(e)}" aria-label="Use ${esc(e)}">${esc(e)}</button>`).join('')}</div></div>`).join('');
    return `<div class="trk-icon-panel">${groups}<p class="trk-sub">Or type or paste any emoji in the icon box. On a phone use the emoji keyboard; on Windows press the Windows key and full stop; on a Mac press Ctrl + Cmd + Space.</p></div>`;
  }
  function habitEditHtml() {
    const freqOpts = (sel) => FREQS.map(f => `<option value="${f.id}" ${f.id === sel ? 'selected' : ''}>${esc(f.label)}</option>`).join('');
    const themeOpts = (sel) => THEMES.map(t => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`).join('');
    const rows = editingHabits.map((h, i) => `
      <li class="trk-edit-row${h.hidden ? ' hidden-habit' : ''}" data-row="${i}">
        <div class="trk-edit-top">
          <input class="trk-edit-icon" data-field="icon" data-i="${i}" value="${esc(h.icon)}" aria-label="Icon for ${esc(h.name)}" maxlength="8">
          <button type="button" class="trk-pickicon" data-act="iconpanel" data-i="${i}" aria-expanded="${iconPickFor === i}">Pick an icon</button>
          <input class="trk-edit-name" data-field="name" data-i="${i}" value="${esc(h.name)}" placeholder="Activity, e.g. Walk" aria-label="Activity name">
        </div>
        ${iconPickFor === i ? iconPanelHtml(i) : ''}
        <div class="trk-edit-grid">
          <label>How long <span class="trk-sub">(optional)</span>
            <span class="trk-edit-dur"><input type="number" min="0" max="999" inputmode="numeric" data-field="durNum" data-i="${i}" value="${esc(h.durNum)}" placeholder="at least" aria-label="How long, at least">
            <select data-field="durUnit" data-i="${i}" aria-label="Minutes or hours"><option value="min" ${h.durUnit === 'min' ? 'selected' : ''}>min</option><option value="hours" ${h.durUnit === 'hours' ? 'selected' : ''}>hours</option></select></span></label>
          <label>How often
            <select data-field="freqId" data-i="${i}">${freqOpts(h.freqId)}</select></label>
          <label>Theme <span class="trk-sub" id="trkThemeHint${i}">${h.themeManual ? '' : '(suggested)'}</span>
            <select data-field="theme" data-i="${i}">${themeOpts(h.theme)}</select></label>
        </div>
        <div class="trk-edit-actions">
          <button type="button" data-act="hmove" data-i="${i}" data-step="-1" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>&#8593;</button>
          <button type="button" data-act="hmove" data-i="${i}" data-step="1" aria-label="Move down" ${i === editingHabits.length - 1 ? 'disabled' : ''}>&#8595;</button>
          <button type="button" data-act="hhide" data-i="${i}">${h.hidden ? 'Show' : 'Hide'}</button>
          <button type="button" class="trk-del" data-act="hdel" data-i="${i}">Delete</button>
        </div>
        ${confirmDel === i ? `<div class="trk-confirm" role="alertdialog" aria-label="Delete this habit?">
          <b>Are you sure you want to delete "${esc(h.name || 'this habit')}"?</b>
          <span class="trk-sub">The coins it already earned stay in your ledger. Its ticks and streak are removed from the Habits page and Summary.</span>
          <span class="trk-confirm-btns"><button type="button" class="trk-btn-ghost" data-act="hdelno">Keep it</button><button type="button" class="trk-del-yes" data-act="hdelyes" data-i="${i}">Yes, delete</button></span>
        </div>` : ''}
      </li>`).join('');
    return `
      <div class="trk-head"><h2>Edit habits</h2></div>
      <p class="trk-note">Hiding a habit keeps its history and coins. The theme is suggested from the name and icon, and you can change it. A habit you do 2 or 3 times a day counts for the day once every tick is done, and its coins are shared across the ticks. Only your first ${MAX_PAYING_HABITS} visible habits earn coins, and a new habit earns from the next day.</p>
      <ul class="trk-list">${rows}</ul>
      <button type="button" class="trk-btn-outline trk-wide" data-act="hadd">+ Add habit</button>
      <p class="trk-error" id="trkHabitError"></p>
      <div class="trk-actions">
        <button type="button" class="trk-btn-ghost" data-act="hcancel">Cancel</button>
        <button type="button" class="trk-btn" data-act="hsave">Save habits</button>
      </div>`;
  }

  function renderTasks() {
    const el = $('trkTasksPage'); if (!el) return;
    if (tasksForDate.date !== viewDate) { tasksForDate = { date: viewDate, items: [] }; loadTasksFor(viewDate); }
    const items = tasksForDate.items;
    const rows = items.map((it, i) => {
      const paid = it.id ? ledgerAmount(`task_${viewDate}_${it.id}`) : null;
      let tag = 'not yet';
      if (it.done && it.habitLink) { const a = habitPaidOn(it.habitLink.habitId, viewDate); tag = a != null ? '+' + a + ' · habit' : 'habit ticked'; }
      else if (it.done) tag = paid != null ? '+' + paid : (taskPay(viewDate, it.id).ok ? '+' + TASK_COINS : 'no coins');
      const counted = it.need > 1;
      const partial = counted && !it.done && it.got > 0;
      const badge = counted ? ` <span class="count-badge">${it.done ? it.need : (it.got || 0)}/${it.need}</span>` : '';
      const box = it.done ? '<svg width="14" height="14" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>' : (partial ? it.got : '');
      return `
        <li class="trk-task${it.done || partial ? ' done' : ''}">
          <button type="button" class="trk-box${it.done ? ' on' : ''}${partial ? ' part' : ''}" data-act="ttick" data-i="${i}" aria-pressed="${!!it.done}" aria-label="${it.done ? 'Untick' : 'Tick'} ${esc(it.text)}" ${pending.has('t:' + (it.id || i)) ? 'disabled' : ''}>${box}</button>
          <span class="trk-task-text">${esc(it.text)}${badge}${it.repeatId ? ' <span aria-label="repeating">🔁</span>' : ''}</span>
          <span class="trk-coins${it.done ? ' on' : ''}">${tag}</span>
        </li>`;
    }).join('');
    el.innerHTML = `
      <div class="trk-head"><h2>Tasks</h2><span class="trk-sub">${esc(prettyDay(viewDate))}</span></div>
      <p class="trk-note">Tick them here or in the timetable. Ticking on either side ticks both, and coins are paid once: ${TASK_COINS} each (today or the last ${DAYS_BACK} days, up to ${MAX_PAID_TODOS_PER_DAY} a day). A to-do linked to a habit pays the habit's coins instead.</p>
      <ul class="trk-list">${rows || '<li class="trk-empty">No to-dos on this day.</li>'}</ul>`;
  }

  function renderGoals() {
    const el = $('trkGoalsPage'); if (!el) return;
    const today = todayStr();
    const month = today.slice(0, 7);
    const inProgress = goals.filter(g => !g.reached).length;
    const reachedMonth = goals.filter(g => g.reached && (g.reachedOn || '').slice(0, 7) === month).length;
    const reachedAll = goals.filter(g => g.reached).length;
    // Unreached goals first (soonest finish date first), then reached ones.
    const sorted = goals.slice().sort((a, b) => (a.reached - b.reached) || ((a.dueDate || '9999') < (b.dueDate || '9999') ? -1 : 1));
    const cards = sorted.map(g => {
      const steps = goalSteps(g);
      const pct = goalPercent(g);
      const doneCount = steps.filter(s => s.done).length;
      const due = dueLabel(g);
      const can = goalCanPay(g);
      const ready = !g.reached && can.ok;
      const busy = pending.has('g:' + g.id);
      const stepRows = steps.map(s => `
          <li class="trk-step${s.done ? ' done' : ''}">
            <button type="button" class="trk-step-box${s.done ? ' on' : ''}" data-act="step" data-goal="${esc(g.id)}" data-step="${esc(s.id)}" aria-pressed="${!!s.done}" aria-label="${s.done ? 'Untick' : 'Tick'} step ${esc(s.text)}" ${pending.has('s:' + s.id) ? 'disabled' : ''}>
              <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
            <span class="trk-step-text">${esc(s.text)}</span>
            ${s.task ? `<span class="trk-step-tag">to-do · ${esc(shortDay(s.task.date))}</span>` : ''}
            ${g.reached ? '' : `<button type="button" class="trk-x" data-act="sdel" data-goal="${esc(g.id)}" data-step="${esc(s.id)}" aria-label="Remove step ${esc(s.text)}">&times;</button>`}
          </li>`).join('');
      const stepForm = addingStepFor === g.id ? `
          <div class="trk-step-form">
            <label for="trkStepText">Step</label>
            <input id="trkStepText" type="text" placeholder="e.g. Run 3 km">
            <label for="trkStepDate">Also put it on my to-do list on (optional)</label>
            <input id="trkStepDate" type="date">
            <p class="trk-error" id="trkStepError"></p>
            <div class="trk-actions">
              <button type="button" class="trk-btn-ghost" data-act="scancel">Cancel</button>
              <button type="button" class="trk-btn" data-act="ssave" data-goal="${esc(g.id)}">Add step</button>
            </div>
          </div>` : '';
      return `
        <li class="trk-goal${g.reached ? ' reached' : ''}${ready ? ' ready' : ''}">
          <div class="trk-goal-top"><span class="trk-goal-name">${esc(g.name)}</span><span class="trk-goal-reward">${g.reward} coins</span></div>
          <div class="trk-goal-top trk-sub"><span>${g.dueDate ? 'By ' + esc(shortDay(g.dueDate)) : ''}</span><b class="${due.late ? 'trk-late' : ''}">${esc(due.text)}</b></div>
          <div class="trk-progress"><div class="trk-bar"><span style="width:${pct}%"></span></div><b>${pct}%</b></div>
          ${steps.length ? `<span class="trk-sub">${doneCount} of ${steps.length} steps done</span><ul class="trk-steps">${stepRows}</ul>` : '<span class="trk-sub">No steps yet. Break it into steps to see your progress.</span>'}
          ${ready ? '<p class="trk-ready">All steps done. Mark it reached to collect your coins.</p>' : ''}
          ${(!g.reached && !can.ok) ? `<p class="trk-note">To collect the coins: ${esc(can.why.charAt(0).toLowerCase() + can.why.slice(1))}</p>` : ''}
          ${stepForm}
          <div class="trk-goal-btns">
            ${g.reached ? '' : `<button type="button" class="trk-btn-ghost" data-act="gdel" data-id="${esc(g.id)}" aria-label="Delete goal ${esc(g.name)}">Delete</button>`}
            <button type="button" class="trk-btn-ghost" data-act="gedit" data-id="${esc(g.id)}">Edit</button>
            ${g.reached || addingStepFor === g.id ? '' : `<button type="button" class="trk-btn-outline" data-act="sadd" data-goal="${esc(g.id)}">+ Add step</button>`}
            <button type="button" class="${g.reached ? 'trk-btn-gold' : 'trk-btn'}" data-act="goal" data-id="${esc(g.id)}" ${(busy || (!g.reached && !can.ok)) ? 'disabled' : ''}>${g.reached ? 'Undo' : 'Mark reached'}</button>
          </div>
        </li>`;
    }).join('');
    const eg = editingGoalId ? goals.find(x => x.id === editingGoalId) : null;
    const rewardOpts = [50, 100, 150, 200].map(v => `<option ${v === (eg ? eg.reward : 100) ? 'selected' : ''}>${v}</option>`).join('');
    const form = (addingGoal || eg) ? `
      <div class="trk-goal-form">
        <label for="trkGoalName">Goal</label>
        <input id="trkGoalName" type="text" placeholder="e.g. Run 5 km without stopping" value="${eg ? esc(eg.name) : ''}">
        <div class="trk-form-row">
          <div><label for="trkGoalDue">Finish by</label><input id="trkGoalDue" type="date" value="${eg && eg.dueDate ? esc(eg.dueDate) : ''}"></div>
          <div><label for="trkGoalReward">Reward (coins)</label><select id="trkGoalReward" ${eg && eg.reached ? 'disabled' : ''}>${rewardOpts}</select></div>
        </div>
        <p class="trk-error" id="trkGoalError"></p>
        <div class="trk-actions">
          <button type="button" class="trk-btn-ghost" data-act="gcancel">Cancel</button>
          <button type="button" class="trk-btn" data-act="gsave">${eg ? 'Save goal' : 'Add goal'}</button>
        </div>
      </div>` : '';
    const focused = document.activeElement && el.contains(document.activeElement) ? document.activeElement.id : null;
    el.innerHTML = `
      <div class="trk-head"><h2>Goals</h2>${(addingGoal || eg) ? '' : `<button type="button" class="trk-btn-outline" data-act="gadd" ${goalsAddedThisMonth() >= MAX_GOALS_PER_MONTH ? 'disabled title="10 goals added this month"' : ''}>+ Add goal</button>`}</div>
      <div class="trk-counts">
        <span><b>${inProgress}</b>in progress</span>
        <span class="gold"><b>${reachedMonth}</b>reached this month</span>
        <span><b>${reachedAll}</b>reached in total</span>
      </div>
      <p class="trk-note">${goalsAddedThisMonth()} of ${MAX_GOALS_PER_MONTH} new goals used this month.</p>
      ${form}
      <ul class="trk-list">${cards || (form ? '' : '<li class="trk-empty">No goals yet. Add one with a finish date and a reward of 50 to 200 coins.</li>')}</ul>`;
    if (focused && $(focused)) $(focused).focus();
    else if ((addingGoal || eg) && $('trkGoalName')) $('trkGoalName').focus();
    else if (addingStepFor && $('trkStepText')) $('trkStepText').focus();
  }

  // ---------- Summary page (week or month) ----------
  // Reads only what is already loaded (habit ticks, ledger, goals): no extra Firestore reads.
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

  function renderSummary() {
    const el = $('trkSummaryPage'); if (!el) return;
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
    const barLabels = allDays.map((d, i) => {
      const [y, m, dd] = d.split('-').map(Number);
      const txt = short ? ['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(y, m - 1, dd).getDay()] : ((dd === 1 || dd % 7 === 0) ? dd : '');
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

  // ---------- Fitness page ----------
  // Garmin fills this in from January. Until then only "days you exercised" is real
  // (from the Move habit); the rest shows what will appear. No extra Firestore reads.
  function renderFitness() {
    const el = $('trkFitnessPage'); if (!el) return;
    const today = todayStr();
    const range = periodRange('week', 0);
    const days = datesIn(range.start, range.end).filter(d => d <= today);
    const moveDays = days.filter(d => isDone('move', d)).length;
    const last30 = datesIn(addDays(today, -29), today).filter(d => isDone('move', d)).length;
    const wait = (title, sub, what) => `<section class="trk-card trk-fit-card"><div class="trk-head"><h3>${title}</h3><span class="trk-sub">${sub}</span></div>
        <div class="trk-fit-empty"><b>--</b><span>${what}</span></div></section>`;
    el.innerHTML = `
      <div class="trk-head"><h2>Fitness</h2><span class="trk-pill-gold">Garmin · January</span></div>
      <p class="trk-note">Your watch links up in January, then these fill in by themselves every hour. The game only sees your habit ticks, never these details.</p>
      <div class="trk-fit-grid">
        <section class="trk-card"><div class="trk-head"><h3>Days you exercised</h3><span class="trk-sub">from your Move ticks</span></div>
          <div class="trk-fit-row"><div><b>${moveDays} of ${days.length}</b><span>this week</span></div><div><b>${last30}</b><span>last 30 days</span></div><div><b>${shownStreak('move', today)}</b><span>day streak</span></div></div></section>
        ${wait('Top 5 exercises', 'last 30 days', 'Running, yoga, strength and so on, with how often and how far')}
        ${wait('Steps', 'a day on average', 'Daily steps against your goal, Monday to Sunday')}
        ${wait('Sleep', 'a night on average', 'Hours slept each night this week')}
        ${wait('Resting heart rate', 'weekly average', 'Trend over the last 8 weeks')}
        ${wait('Weight', 'weekly average', 'Trend over the last 8 weeks, from a Garmin scale or Garmin Connect')}
      </div>`;
  }

  function renderLedger() {
    const el = $('trkLedgerPage'); if (!el) return;
    const rows = ledger.slice(0, ledgerShown).map(e => `
      <li class="trk-ledger-row">
        <span class="trk-ledger-when">${esc(shortDay(e.date || todayStr()))}</span>
        <span class="trk-ledger-reason">${esc(e.reason)}</span>
        <span class="trk-ledger-amt${e.amount < 0 ? ' minus' : ''}">${e.amount > 0 ? '+' : ''}${e.amount}</span>
      </li>`).join('');
    el.innerHTML = `
      <div class="trk-head"><h2>Coin ledger</h2><span class="trk-sub">${ledger.length} entries</span></div>
      <ul class="trk-list">${rows || '<li class="trk-empty">Tick a habit to earn your first coins.</li>'}</ul>
      ${ledger.length > ledgerShown ? '<button type="button" class="trk-btn-ghost trk-wide" data-act="more">Show older entries</button>' : ''}`;
  }

  // ---------- Events ----------
  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'page') goToPage(Number(b.dataset.page));
    else if (act === 'fold') setTabsFolded(true);
    else if (act === 'unfold') setTabsFolded(false);
    else if (act === 'tick') tapHabit(b.dataset.id, Number(b.dataset.k || 0));
    else if (act === 'day') {
      const next = addDays(viewDate, Number(b.dataset.step));
      if (next > todayStr() || next < addDays(todayStr(), -DAYS_BACK)) return;
      viewDate = next; renderHabits(); renderTasks();
    }
    else if (act === 'pickday') { pickOpen = !pickOpen; pickMonth = null; renderHabits(); }
    else if (act === 'pickmonth') { pickMonth = b.dataset.ym; renderHabits(); }
    else if (act === 'pickgo') { viewDate = b.dataset.date; pickOpen = false; pickMonth = null; renderHabits(); renderTasks(); }
    else if (act === 'edit-habits') { editingHabits = habits.map(editCopy); deletedHabitIds = []; confirmDel = null; iconPickFor = null; renderHabits(); }
    else if (act === 'hcancel') { editingHabits = null; deletedHabitIds = []; confirmDel = null; iconPickFor = null; renderHabits(); }
    else if (act === 'iconpanel') { const i = Number(b.dataset.i); iconPickFor = iconPickFor === i ? null : i; renderHabits(); }
    else if (act === 'iconset') {
      const i = Number(b.dataset.i), h = editingHabits[i];
      h.icon = b.dataset.e;
      if (!h.themeManual) h.theme = suggestTheme(h.name, h.icon);
      iconPickFor = null; renderHabits();
    }
    else if (act === 'hdel') { confirmDel = Number(b.dataset.i); renderHabits(); }
    else if (act === 'hdelno') { confirmDel = null; renderHabits(); }
    else if (act === 'hdelyes') {
      const i = Number(b.dataset.i), h = editingHabits[i];
      if (h && habits.some(x => x.id === h.id)) deletedHabitIds.push(h.id);
      editingHabits.splice(i, 1); confirmDel = null; iconPickFor = null; renderHabits();
    }
    else if (act === 'hsave') saveHabitEdits();
    else if (act === 'ttick') tickTaskFromTab(Number(b.dataset.i));
    else if (act === 'hadd') {
      editingHabits.push(editCopy({ id: 'h' + Date.now().toString(36), name: '', icon: '⭐', room: 'living', activity: '', coins: HABIT_COINS, hidden: false, createdOn: todayStr() }));
      renderHabits();
    }
    else if (act === 'hmove') {
      const i = Number(b.dataset.i), j = i + Number(b.dataset.step);
      if (j < 0 || j >= editingHabits.length) return;
      const [m] = editingHabits.splice(i, 1); editingHabits.splice(j, 0, m); renderHabits();
    }
    else if (act === 'hhide') { const h = editingHabits[Number(b.dataset.i)]; h.hidden = !h.hidden; renderHabits(); }
    else if (act === 'goal') toggleGoal(b.dataset.id);
    else if (act === 'gadd') { addingGoal = true; editingGoalId = null; renderGoals(); }
    else if (act === 'gedit') { editingGoalId = b.dataset.id; addingGoal = false; renderGoals(); }
    else if (act === 'gcancel') { addingGoal = false; editingGoalId = null; renderGoals(); }
    else if (act === 'gsave') saveGoalForm();
    else if (act === 'step') toggleStep(b.dataset.goal, b.dataset.step);
    else if (act === 'sadd') { addingStepFor = b.dataset.goal; renderGoals(); }
    else if (act === 'scancel') { addingStepFor = null; renderGoals(); }
    else if (act === 'ssave') addStep(b.dataset.goal);
    else if (act === 'sdel') deleteStep(b.dataset.goal, b.dataset.step);
    else if (act === 'smode') { sumMode = b.dataset.mode; sumOffset = 0; spickOpen = false; spickStart = null; renderSummary(); }
    else if (act === 'spick') { spickOpen = !spickOpen; spickStart = null; spickMonth = null; renderSummary(); }
    else if (act === 'spickmonth') { spickMonth = b.dataset.ym; renderSummary(); }
    else if (act === 'spickgo') {
      const d = b.dataset.date;
      if (!spickStart) { spickStart = d; renderSummary(); return; }
      const a = spickStart < d ? spickStart : d, z = spickStart < d ? d : spickStart;
      sumCustom = { start: a, end: z }; sumMode = 'custom'; sumOffset = 0;
      spickOpen = false; spickStart = null; spickMonth = null; renderSummary();
    }
    else if (act === 'sstep') { sumOffset = Math.min(0, sumOffset + Number(b.dataset.step)); renderSummary(); }
    else if (act === 'gdel') deleteGoal(b.dataset.id);
    else if (act === 'more') { ledgerShown += LEDGER_PAGE; renderLedger(); }
  }
  function onInput(e) {
    const t = e.target;
    if (!editingHabits || t.dataset.i == null || !t.dataset.field) return;
    const i = Number(t.dataset.i), h = editingHabits[i], field = t.dataset.field;
    h[field] = t.value;
    if (field === 'theme') { h.themeManual = true; const hint = $('trkThemeHint' + i); if (hint) hint.textContent = ''; }
    // While you type the name or pick an icon, the theme follows along until you choose one yourself.
    if ((field === 'name' || field === 'icon') && !h.themeManual) {
      h.theme = suggestTheme(h.name, h.icon);
      const row = t.closest('.trk-edit-row'), sel = row && row.querySelector('select[data-field="theme"]');
      if (sel) sel.value = h.theme;
    }
  }
  function goToPage(i) {
    page = i; renderPills();
    const pages = $('trkPages');
    pages.scrollTo({ left: i * pages.clientWidth, behavior: 'smooth' });
  }

  // ---------- Timetable | Tracker switch ----------
  let lastTimetableView = 'day';
  let inTracker = false;
  // The pink date stamp normally shows the timetable day you have open.
  // On the Tracker it shows today instead, and the timetable-only lines are hidden.
  function stampToday() {
    const [y, m, d] = todayStr().split('-');
    const tab = $('dateTab'); if (tab) tab.textContent = `${d}/${m}/${y}`;
  }
  if (typeof updateDateDisplay === 'function') {
    const origUpdateDateDisplay = updateDateDisplay;
    updateDateDisplay = function () {
      const r = origUpdateDateDisplay.apply(this, arguments);
      if (inTracker) stampToday();
      return r;
    };
  }
  // If the app was left open overnight, move the timetable on to the new day
  // when you come back to it (only if it was still showing the old "today").
  let openedOn = todayStr();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const t = todayStr();
    if (t === openedOn) return;
    const was = openedOn; openedOn = t;
    const cal = $('calendarDate');
    if (cal && cal.value === was) {
      const btn = $('miniCalToday'); if (btn) btn.click();
      if (typeof weekViewAnchorDate !== 'undefined' && typeof renderWeekView === 'function') {
        weekViewAnchorDate = new Date(t + 'T00:00:00');
        if (!inTracker && $('weekViewSection').style.display !== 'none') renderWeekView();
      }
    }
    if (inTracker) { viewDate = t; stampToday(); renderAll(); }
  });
  function showView(which) {
    const day = $('dayViewSection'), week = $('weekViewSection'), trk = $('trackerSection');
    document.querySelectorAll('#viewSwitch button').forEach(b => b.setAttribute('aria-selected', b.dataset.view === which ? 'true' : 'false'));
    inTracker = which === 'tracker';
    $('sheetRoot').classList.toggle('in-tracker', inTracker);
    if (inTracker) stampToday(); else if (typeof updateDateDisplay === 'function') updateDateDisplay();
    if (which === 'tracker') {
      lastTimetableView = week.style.display !== 'none' ? 'week' : 'day';
      day.style.display = 'none'; week.style.display = 'none';
      trk.style.display = 'block';
      $('mainTitle').textContent = 'Habit Tracker';
      viewDate = viewDate > todayStr() ? todayStr() : viewDate;
      tasksForDate.date = null; // re-read to-dos, they may have changed in the timetable
      renderAll();
    } else {
      trk.style.display = 'none';
      setView(lastTimetableView);
      if (lastTimetableView === 'week' && typeof renderWeekView === 'function') renderWeekView();
    }
  }
  document.addEventListener('DOMContentLoaded', wireSwitch);
  if (document.readyState !== 'loading') wireSwitch();
  function wireSwitch() {
    const sw = $('viewSwitch');
    if (!sw || sw.dataset.wired) return;
    sw.dataset.wired = '1';
    sw.addEventListener('click', (e) => { const b = e.target.closest('button[data-view]'); if (b) showView(b.dataset.view); });
  }

  // Public bits index.html calls, plus the pure rules for testing.
  window.Tracker = {
    start, stop, onTaskToggle, onTaskRemoved, showView, afterChecklistRender,
    _test: {
      setLogs: (l) => { logs = l; }, setSettings: (s) => { settings = Object.assign(settings, s); },
      streakEndingOn, shownStreak, habitCoins, addDays, goalPercent, dueLabel, periodRange,
      setGoals: (g) => { goals = g; }
    }
  };
})();
