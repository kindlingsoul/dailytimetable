/* ============================================================
   TO DO: options hidden behind a pen icon  (js/todo-pen.js)
   A task shows only its tick box, title and habit chip. Double-tap (or
   double-click) a task to reveal a small pen; tap the pen to show or hide
   that task's Edit / Reschedule / Goal / Habit / Repeat / Remove buttons.
   Tap anywhere else, or double-tap the task again, to tuck it all away.
   No data, no Firestore. Loads AFTER js/timetable.js and js/tracker.js.
   ============================================================ */
(function () {
  'use strict';
  const list = document.getElementById('checkList');
  if (!list || typeof renderChecklist !== 'function') return;
  const open = new Set();                       // which tasks (by position) have their options showing
  const armed = new Set();                      // which tasks are showing their pen

  function decorate() {
    list.querySelectorAll('.check-item').forEach(li => {
      if (li.classList.contains('editing')) return;
      const actions = li.querySelector(':scope > .check-actions');
      if (!actions || li.querySelector(':scope > .todo-pen')) return;
      const idx = li.dataset.idx;
      const pen = document.createElement('button');
      pen.type = 'button';
      pen.className = 'todo-pen';
      pen.title = 'Options';
      pen.setAttribute('aria-label', 'Show or hide options for this task');
      pen.setAttribute('aria-expanded', open.has(idx) ? 'true' : 'false');
      pen.textContent = '\u270E';
      actions.parentNode.insertBefore(pen, actions);
      li.classList.toggle('shd-open', open.has(idx));
      li.classList.toggle('shd-armed', armed.has(idx));
    });
  }

  const _render = renderChecklist;
  window.renderChecklist = renderChecklist = function () {
    const r = _render.apply(this, arguments);
    decorate();
    return r;
  };

  list.addEventListener('click', e => {
    const pen = e.target.closest('.todo-pen');
    if (!pen) return;
    e.stopPropagation();
    const li = pen.closest('.check-item');
    const idx = li.dataset.idx;
    const now = !li.classList.contains('shd-open');
    li.classList.toggle('shd-open', now);
    pen.setAttribute('aria-expanded', now ? 'true' : 'false');
    if (now) open.add(idx); else open.delete(idx);
  });

  // double-tap / double-click a task -> show (or hide) its pen
  let last = { idx: null, t: 0 };
  function setArmed(li, on) {
    const idx = li.dataset.idx;
    li.classList.toggle('shd-armed', on);
    if (on) armed.add(idx); else { armed.delete(idx); open.delete(idx); li.classList.remove('shd-open'); const pen = li.querySelector(':scope > .todo-pen'); if (pen) pen.setAttribute('aria-expanded', 'false'); }
  }
  function clearAll(except) {
    list.querySelectorAll('.check-item.shd-armed, .check-item.shd-open').forEach(li => { if (li !== except) setArmed(li, false); });
  }
  list.addEventListener('click', e => {
    if (e.target.closest('.todo-pen, button, input, select, textarea, a, .check-drag-handle')) return;   // never on the tick box or buttons
    const li = e.target.closest('.check-item');
    if (!li || li.classList.contains('editing') || !li.querySelector(':scope > .check-actions')) return;
    const now = Date.now(), idx = li.dataset.idx;
    if (last.idx === idx && now - last.t < 380) {
      last = { idx: null, t: 0 };
      const on = !li.classList.contains('shd-armed');
      clearAll(li); setArmed(li, on);
    } else {
      last = { idx, t: now };
      clearAll(li);                                  // a single tap on another task tucks the others away
    }
  });
  document.addEventListener('click', e => { if (!e.target.closest('#checkList')) clearAll(null); });

  // a different day = a different list, so start with everything tucked away again
  if (typeof calendarDate !== 'undefined') calendarDate.addEventListener('change', () => open.clear());
  decorate();
})();
