/* ============================================================
   COLLAPSIBLE CALENDAR + TO DO  (js/collapse.js)
   - "Calendar": the month calendar stays hidden. Tap the word
     "Calendar" and it pops open; it closes again when you pick a
     day, press Today, tap anywhere else, or press Esc.
   - "To Do": tap the heading to fold / unfold the list. Your last
     choice is remembered on this device (localStorage), per device.
   Loads AFTER js/timetable.js. Changes no data, no Firestore use.
   ============================================================ */
(function () {
  'use strict';
  const cal = document.getElementById('miniCalendar');
  const field = cal && cal.closest('.mini-cal-field');
  const label = field && field.querySelector('label');
  const section = document.querySelector('.checklist-section');
  const head = section && section.querySelector('h2');
  if (!cal || !field || !label) return;

  /* ---------- Calendar pop-up ---------- */
  cal.classList.add('is-pop');
  label.classList.add('collapse-head');
  label.setAttribute('role', 'button');
  label.setAttribute('tabindex', '0');
  label.setAttribute('aria-expanded', 'false');
  function setCal(open) {
    cal.classList.toggle('open', open);
    label.setAttribute('aria-expanded', open ? 'true' : 'false');
    label.classList.toggle('is-open', open);
  }
  label.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); setCal(!cal.classList.contains('open')); });
  label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCal(!cal.classList.contains('open')); } });
  cal.addEventListener('click', e => e.stopPropagation());              // clicks inside don't count as "outside"
  document.addEventListener('click', () => setCal(false));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setCal(false); });
  // picking a day or pressing Today opens that day, so close the pop-up (month arrows keep it open)
  const grid = document.getElementById('miniCalGrid'), today = document.getElementById('miniCalToday');
  if (grid) grid.addEventListener('click', e => { if (e.target.closest('.mini-cal-day')) setCal(false); });
  if (today) today.addEventListener('click', () => setCal(false));

  // The to-do list used to be stretched to match the calendar's height; the calendar is a pop-up now, so don't.
  if (typeof syncChecklistHeight === 'function') {
    window.syncChecklistHeight = syncChecklistHeight = function () { if (section) section.style.height = 'auto'; };
    syncChecklistHeight();
  }

  /* ---------- To Do fold ---------- */
  if (!section || !head) return;
  const KEY = 'ttTodoOpen';
  head.classList.add('collapse-head');
  head.setAttribute('role', 'button');
  head.setAttribute('tabindex', '0');
  function setTodo(open, remember) {
    section.classList.toggle('is-folded', !open);
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (remember) { try { localStorage.setItem(KEY, open ? '1' : '0'); } catch (e) {} }
  }
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  setTodo(saved === '1', false);                  // first time on a device: folded
  const flip = () => setTodo(section.classList.contains('is-folded'), true);
  head.addEventListener('click', flip);
  head.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
})();
