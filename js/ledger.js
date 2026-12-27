/*
  ledger.js: the coin ledger page (ledger.html).
  Shows every coin earned or spent, newest first. Reads the list the Tracker saved on this
  device (localStorage 'trkLedgerCache'), so opening this page costs NO Firestore reads.
  Only if there is no saved list, or you tap "Refresh from the cloud", it reads users/{uid}/ledger once.
*/
(function () {
  'use strict';
  const PAGE = 30;
  let rows = [], shown = PAGE, uid = null;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  if (typeof FIREBASE_CONFIG === 'undefined') { $('lgNote').textContent = 'config.js is missing.'; return; }
  firebase.initializeApp(FIREBASE_CONFIG);
  const auth = firebase.auth(), db = firebase.firestore();

  function shortDay(ds) {
    if (!ds) return '';
    const [y, m, d] = ds.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  function render() {
    const total = rows.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    $('lgTotal').textContent = total.toLocaleString('en-GB');
    $('lgList').innerHTML = rows.slice(0, shown).map((e) => `
      <li class="ledger-row">
        <span class="ledger-when">${esc(shortDay(e.date))}</span>
        <span class="ledger-reason">${esc(e.reason)}</span>
        <span class="ledger-amt${e.amount < 0 ? ' minus' : ''}">${e.amount > 0 ? '+' : ''}${e.amount}</span>
      </li>`).join('') || '<li class="ledger-empty">Tick a habit to earn your first coins.</li>';
    $('lgMore').style.display = rows.length > shown ? 'block' : 'none';
  }
  function readCache() {
    try {
      const c = JSON.parse(localStorage.getItem('trkLedgerCache') || 'null');
      return c && c.uid === uid && Array.isArray(c.rows) ? c : null;
    } catch (e) { return null; }
  }
  async function fromCloud() {
    $('lgNote').textContent = 'Reading from the cloud...';
    const snap = await db.collection('users').doc(uid).collection('ledger').get();
    rows = snap.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => (b.at || 0) - (a.at || 0));
    try {
      localStorage.setItem('trkLedgerCache', JSON.stringify({ uid, savedAt: Date.now(), rows: rows.map((e) => ({ id: e.id, amount: e.amount, reason: e.reason, kind: e.kind, date: e.date, at: e.at })) }));
    } catch (e) { /* ignore */ }
    $('lgNote').textContent = `${rows.length} entries, just refreshed.`;
    render();
  }
  async function load() {
    const c = readCache();
    if (c) {
      rows = c.rows.slice().sort((a, b) => (b.at || 0) - (a.at || 0));
      $('lgNote').textContent = `${rows.length} entries, as of ${new Date(c.savedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}. The tracker keeps this up to date whenever you open it.`;
      render();
    } else {
      try { await fromCloud(); } catch (e) { $('lgNote').textContent = 'Could not load your coins. Try again in a moment.'; }
    }
    $('lgRefresh').style.display = 'block';
  }

  $('lgMore').addEventListener('click', () => { shown += PAGE; render(); });
  $('lgRefresh').addEventListener('click', () => { fromCloud().catch(() => { $('lgNote').textContent = 'Could not refresh. Try again in a moment.'; }); });
  auth.onAuthStateChanged((user) => {
    if (!user) { $('lgNote').innerHTML = 'Please <a href="index.html">sign in on the tracker</a> first, then come back here.'; return; }
    uid = user.uid;
    load();
  });
})();
