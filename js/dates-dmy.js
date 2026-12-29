/*
  dates-dmy.js - every date box in the app reads dd/mm/yyyy.

  The browser draws <input type="date"> in the phone's or PC's own language (for you that
  is mm/dd/yyyy). This file leaves each date box exactly where it is and only puts
  dd/mm/yyyy text on top of it (the real box underneath still opens the calendar picker and
  still holds yyyy-mm-dd, so no other file needs to change).

  It looks at the page every moment, so boxes that appear later (forms that open, pages that
  redraw) are covered too. To undo it: remove the two lines in index.html that load
  css/dates.css and js/dates-dmy.js.
*/
(function () {
  'use strict';
  const dmy = (v) => (v && /^\d{4}-\d\d-\d\d$/.test(v)) ? v.slice(8, 10) + '/' + v.slice(5, 7) + '/' + v.slice(0, 4) : '';

  function wrap(inp) {
    if (inp.dataset.dmy || inp.offsetParent === null) return;   // already done, or not on screen yet
    const par = inp.parentNode;
    if (!par || par.classList.contains('dmy-wrap')) return;
    const cs = getComputedStyle(inp);
    const w = document.createElement('span');
    w.className = 'dmy-wrap';
    // the wrapper takes the box's place: same size, margin and flex behaviour
    const full = par.clientWidth && inp.offsetWidth >= par.clientWidth * 0.93;
    w.style.display = (cs.display === 'block' || full) ? 'block' : 'inline-block';
    w.style.width = full ? '100%' : (inp.offsetWidth ? inp.offsetWidth + 'px' : 'auto');
    w.style.margin = cs.margin;
    w.style.flex = cs.flex;
    w.style.alignSelf = cs.alignSelf;
    w.style.gridColumn = cs.gridColumn;
    w.style.verticalAlign = cs.verticalAlign;
    const t = document.createElement('span');
    t.className = 'dmy-txt';
    t.style.font = cs.font;
    t.style.color = cs.color;
    t.style.left = (parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth) + 1) + 'px';
    par.insertBefore(w, inp);
    w.appendChild(inp);
    w.appendChild(t);
    inp.dataset.dmy = '1';
    inp._dmyTxt = t;
    paint(inp);
  }
  function paint(inp) {
    const t = inp._dmyTxt; if (!t) return;
    const v = dmy(inp.value);
    const text = v || 'dd/mm/yyyy';
    if (t.textContent !== text) t.textContent = text;
    t.style.opacity = v ? '1' : '0.55';
  }
  function scan() {
    document.querySelectorAll('input[type=date]').forEach((i) => { if (i.dataset.dmy) paint(i); else wrap(i); });
  }
  // open the calendar picker on a tap, and do not let typing in the hidden mm/dd/yyyy order happen
  document.addEventListener('click', (e) => {
    const i = e.target;
    if (i && i.tagName === 'INPUT' && i.type === 'date' && i.dataset.dmy && i.showPicker && !i.disabled && !i.readOnly) { try { i.showPicker(); } catch (err) { /* ignore */ } }
  }, true);
  document.addEventListener('keydown', (e) => {
    const i = e.target;
    if (i && i.tagName === 'INPUT' && i.type === 'date' && i.dataset.dmy && !['Tab', 'Escape', 'Enter', 'Shift'].includes(e.key) && !e.ctrlKey && !e.metaKey) e.preventDefault();
  }, true);
  document.addEventListener('input', (e) => { if (e.target && e.target._dmyTxt) paint(e.target); }, true);
  document.addEventListener('change', (e) => { if (e.target && e.target._dmyTxt) paint(e.target); }, true);

  let queued = false;
  const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; scan(); }); };
  function start() {
    new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
    setInterval(scan, 400);   // also catches boxes that were hidden, and dates set by other scripts
    scan();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
