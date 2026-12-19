/*
  sg-calendar.js — Singapore public holidays and the Chinese (lunar) calendar
  for the timetable.

  1. Singapore public holidays: the official MOM dates are built in below,
     so they always show, even offline. Years not listed here fall back to
     the online holiday list the timetable already used (date.nager.at).
     To add a new year: copy the MOM press release dates into SG_HOLIDAYS.
     Sources: mom.gov.sg press releases "Public holidays for 2026" (16 Jun 2025)
     and "Public holidays for 2027" (18 Jun 2026).

  2. Chinese calendar: worked out by the browser itself (no internet needed).
     The day view shows the full lunar date, e.g. 十一月初一, and the week view
     shows the lunar day under each date (the month name on the 1st).
     Festivals are named in English, e.g. Mid-Autumn Festival.
*/
(function () {
  'use strict';

  const SG_HOLIDAYS = {
    '2026': {
      '2026-01-01': "New Year's Day",
      '2026-02-17': 'Chinese New Year',
      '2026-02-18': 'Chinese New Year (day 2)',
      '2026-03-21': 'Hari Raya Puasa',
      '2026-04-03': 'Good Friday',
      '2026-05-01': 'Labour Day',
      '2026-05-27': 'Hari Raya Haji',
      '2026-05-31': 'Vesak Day',
      '2026-06-01': 'Vesak Day holiday (Monday)',
      '2026-08-09': 'National Day',
      '2026-08-10': 'National Day holiday (Monday)',
      '2026-11-08': 'Deepavali',
      '2026-11-09': 'Deepavali holiday (Monday)',
      '2026-12-25': 'Christmas Day'
    },
    '2027': {
      '2027-01-01': "New Year's Day",
      '2027-02-06': 'Chinese New Year',
      '2027-02-07': 'Chinese New Year (day 2)',
      '2027-02-08': 'Chinese New Year holiday (Monday)',
      '2027-03-10': 'Hari Raya Puasa',
      '2027-03-26': 'Good Friday',
      '2027-05-01': 'Labour Day',
      '2027-05-17': 'Hari Raya Haji',
      '2027-05-20': 'Vesak Day',
      '2027-08-09': 'National Day',
      '2027-10-28': 'Deepavali',
      '2027-12-25': 'Christmas Day'
    }
  };

  // ---------- Public holidays: built-in SG dates first ----------
  if (typeof fetchHolidaysForYear === 'function') {
    const onlineHolidays = fetchHolidaysForYear;
    fetchHolidaysForYear = async function (year) {
      year = String(year);
      if (typeof appLocation !== 'undefined' && appLocation.code === 'SG' && SG_HOLIDAYS[year]) {
        holidaysByYear[year] = Object.assign({}, SG_HOLIDAYS[year]);
        return holidaysByYear[year];
      }
      return onlineHolidays(year);
    };
  }

  // ---------- Chinese calendar ----------
  const DAY_NAMES = ['初一','初二','初三','初四','初五','初六','初七','初八','初九','初十',
    '十一','十二','十三','十四','十五','十六','十七','十八','十九','二十',
    '廿一','廿二','廿三','廿四','廿五','廿六','廿七','廿八','廿九','三十'];
  const MONTH_NUM = { '正月': 1, '一月': 1, '二月': 2, '三月': 3, '四月': 4, '五月': 5, '六月': 6, '七月': 7, '八月': 8, '九月': 9, '十月': 10, '十一月': 11, '冬月': 11, '十二月': 12, '腊月': 12 };
  const FESTIVALS = {
    '1-1': 'Chinese New Year', '1-15': 'Chap Goh Mei (Lantern Festival)', '5-5': 'Dragon Boat Festival',
    '7-7': 'Qixi Festival', '7-15': 'Hungry Ghost Festival', '8-15': 'Mid-Autumn Festival', '9-9': 'Double Ninth Festival'
  };
  let fmt = null;
  try { fmt = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }); } catch (e) { fmt = null; }
  const cache = {};

  function parse(dateStr) { const [y, m, d] = dateStr.split('-').map(Number); return new Date(y, m - 1, d, 12); }
  function addDays(dateStr, n) {
    const d = parse(dateStr); d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  // Solar-term festivals (these follow the sun, not the moon). Standard formula for 2001 to 2099.
  function qingming(year) { const y = year % 100; return Math.floor(y * 0.2422 + 4.81) - Math.floor(y / 4); }
  function dongzhi(year) { const y = year % 100; return Math.floor(y * 0.2422 + 21.94) - Math.floor(y / 4); }

  // ---------- New moons (Meeus, "Astronomical Algorithms", ch. 49) ----------
  // The browser's Chinese calendar can be a day out when a new moon falls within
  // minutes of midnight in China (e.g. Chinese New Year 2027 and 2030). So the
  // day of the month is counted from new moons worked out here (accurate to
  // well under a minute), and the browser is only asked for the month's name.
  function newMoonJDE(k) {
    const T = k / 1236.85, rad = Math.PI / 180;
    let jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T * T - 0.000000150 * T * T * T + 0.00000000073 * T * T * T * T;
    const E = 1 - 0.002516 * T - 0.0000074 * T * T;
    const M = (2.5534 + 29.10535670 * k - 0.0000014 * T * T) * rad;
    const Mp = (201.5643 + 385.81693528 * k + 0.0107582 * T * T + 0.00001238 * T * T * T) * rad;
    const F = (160.7108 + 390.67050284 * k - 0.0016118 * T * T - 0.00000227 * T * T * T) * rad;
    const Om = (124.7746 - 1.56375588 * k + 0.0020672 * T * T + 0.00000215 * T * T * T) * rad;
    jde += -0.40720 * Math.sin(Mp) + 0.17241 * E * Math.sin(M) + 0.01608 * Math.sin(2 * Mp) + 0.01039 * Math.sin(2 * F)
      + 0.00739 * E * Math.sin(Mp - M) - 0.00514 * E * Math.sin(Mp + M) + 0.00208 * E * E * Math.sin(2 * M)
      - 0.00111 * Math.sin(Mp - 2 * F) - 0.00057 * Math.sin(Mp + 2 * F) + 0.00056 * E * Math.sin(2 * Mp + M)
      - 0.00042 * Math.sin(3 * Mp) + 0.00042 * E * Math.sin(M + 2 * F) + 0.00038 * E * Math.sin(M - 2 * F)
      - 0.00024 * E * Math.sin(2 * Mp - M) - 0.00017 * Math.sin(Om) - 0.00007 * Math.sin(Mp + 2 * M)
      + 0.00004 * Math.sin(2 * Mp - 2 * F) + 0.00004 * Math.sin(3 * M) + 0.00003 * Math.sin(Mp + M - 2 * F)
      + 0.00003 * Math.sin(2 * Mp + 2 * F) - 0.00003 * Math.sin(Mp + M + 2 * F) + 0.00003 * Math.sin(Mp - M + 2 * F)
      - 0.00002 * Math.sin(Mp - M - 2 * F) - 0.00002 * Math.sin(3 * Mp + M) + 0.00002 * Math.sin(4 * Mp);
    const A = [299.77 + 0.107408 * k - 0.009173 * T * T, 251.88 + 0.016321 * k, 251.83 + 26.651886 * k, 349.42 + 36.412478 * k,
      84.66 + 18.206239 * k, 141.74 + 53.303771 * k, 207.14 + 2.453732 * k, 154.84 + 7.306860 * k, 34.52 + 27.261239 * k,
      207.19 + 0.121824 * k, 291.34 + 1.844379 * k, 161.72 + 24.198154 * k, 239.56 + 25.513099 * k, 331.55 + 3.592518 * k];
    const C = [0.000325, 0.000165, 0.000164, 0.000126, 0.000110, 0.000062, 0.000060, 0.000056, 0.000047, 0.000042, 0.000040, 0.000037, 0.000035, 0.000023];
    A.forEach((a, i) => { jde += C[i] * Math.sin(a * rad); });
    return jde;
  }
  // The China-time (UTC+8) calendar date of the new moon on or before dateStr.
  const DELTA_T_DAYS = 70 / 86400; // Terrestrial Time minus UTC, about 70 s in the 2020s
  function jdeToChinaDateStr(jde) {
    const ms = (jde - DELTA_T_DAYS - 2440587.5) * 86400000 + 8 * 3600000;
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  function monthStartOnOrBefore(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    let k = Math.floor((y + (m - 1) / 12 + (d - 1) / 365 - 2000) * 12.3685) + 1;
    for (let i = 0; i < 4; i++, k--) {
      const s = jdeToChinaDateStr(newMoonJDE(k));
      if (s <= dateStr) return s;
    }
    return null;
  }

  function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }
  function monthNameAt(dateStr) {
    const raw = (fmt.formatToParts(parse(dateStr)).find(p => p.type === 'month') || {}).value || '';
    const leap = raw.startsWith('闰');
    const name = leap ? raw.slice(1) : raw;
    return { leap, name: name === '一月' ? '正月' : name };
  }
  function isMonthStart(dateStr) { return monthStartOnOrBefore(dateStr) === dateStr; }

  // { month: '十一月', day: '初一', leap: false, monthNum: 11, dayNum: 1, festival: '…' | null }
  function lunar(dateStr) {
    if (!fmt) return null;
    if (cache[dateStr]) return cache[dateStr];
    const start = monthStartOnOrBefore(dateStr);
    if (!start) return null;
    const dayNum = daysBetween(start, dateStr) + 1;
    const mn = monthNameAt(addDays(start, 14)); // ask the browser about mid-month, well away from any edge
    const monthNum = MONTH_NUM[mn.name] || 0;
    let festival = mn.leap ? null : (FESTIVALS[`${monthNum}-${dayNum}`] || null);
    if (!festival) {
      const next = addDays(dateStr, 1);
      if (isMonthStart(next)) {
        const nextMonth = monthNameAt(addDays(next, 14));
        if (nextMonth.name === '正月' && !nextMonth.leap) festival = "Chinese New Year's Eve";
      }
    }
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!festival && m === 4 && d === qingming(y)) festival = 'Qing Ming Festival';
    if (!festival && m === 12 && d === dongzhi(y)) festival = 'Winter Solstice (Dong Zhi)';
    const out = { month: (mn.leap ? '闰' : '') + mn.name, day: DAY_NAMES[dayNum - 1] || '', dayNum, monthNum, leap: mn.leap, festival };
    cache[dateStr] = out;
    return out;
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  // Day view: adds the lunar date (and any festival) to the line under the title.
  if (typeof updateDayWeatherHoliday === 'function') {
    const original = updateDayWeatherHoliday;
    updateDayWeatherHoliday = async function () {
      const dateStr = currentDateStr();
      await original();
      if (currentDateStr() !== dateStr) return;
      const l = lunar(dateStr);
      if (!l) return;
      const el = document.getElementById('dayWeatherHoliday');
      const bit = `<span class="lunar-flag" lang="zh">农历${esc(l.month)}${esc(l.day)}</span>` +
        (l.festival ? ` <span class="lunar-festival">${esc(l.festival)}</span>` : '');
      el.innerHTML = el.style.display === 'none' || !el.innerHTML ? bit : bit + ' &nbsp;&middot;&nbsp; ' + el.innerHTML;
      el.style.display = 'block';
    };
  }

  // Week view: the lunar day under each date (the month's name on the 1st), festivals highlighted.
  if (typeof renderWeekView === 'function') {
    const original = renderWeekView;
    renderWeekView = async function () {
      const result = await original.apply(this, arguments);
      document.querySelectorAll('.week-day-header[data-date]').forEach(h => {
        if (h.querySelector('.week-day-lunar')) return;
        const l = lunar(h.dataset.date);
        if (!l) return;
        const text = l.dayNum === 1 ? l.month : l.day;
        const span = document.createElement('span');
        span.className = 'week-day-lunar' + (l.festival ? ' is-festival' : '') + (l.dayNum === 1 || l.dayNum === 15 ? ' is-new-full' : '');
        span.lang = 'zh';
        span.textContent = text;
        span.title = `农历${l.month}${l.day}` + (l.festival ? ` · ${l.festival}` : '');
        const nameEl = h.querySelector('.week-day-name');
        // Sits right under the date number.
        const after = nameEl && nameEl.nextSibling;
        if (after && after.nextSibling) h.insertBefore(span, after.nextSibling); else h.appendChild(span);
        if (l.festival && !h.querySelector('.week-day-holiday')) {
          const f = document.createElement('span');
          f.className = 'week-day-holiday lunar-festival-chip';
          f.textContent = l.festival; f.title = l.festival;
          h.appendChild(f);
        }
      });
      return result;
    };
  }

  // Small calendar (day view): a tiny lunar day under each date, public holidays in pink-red.
  if (typeof renderMiniCalendar === 'function') {
    const origMini = renderMiniCalendar;
    const asked = {};
    renderMiniCalendar = function () {
      const result = origMini.apply(this, arguments);
      const cells = document.querySelectorAll('#miniCalGrid .mini-cal-day');
      if (!cells.length) return result;
      const year = cells[0].dataset.date.slice(0, 4);
      const hols = (typeof holidaysByYear !== 'undefined' && holidaysByYear[year]) || null;
      if (!hols && typeof fetchHolidaysForYear === 'function' && !asked[year]) {
        asked[year] = true;
        fetchHolidaysForYear(year).then(() => renderMiniCalendar()).catch(() => {});
      }
      cells.forEach(cell => {
        const d = cell.dataset.date;
        const tips = [];
        const hol = hols && hols[d];
        if (hol) { cell.classList.add('is-holiday'); tips.push(hol); }
        const l = lunar(d);
        if (l) {
          const span = document.createElement('span');
          span.className = 'mini-cal-lunar' + (l.festival ? ' is-festival' : '');
          span.textContent = l.dayNum === 1 ? l.month : l.day;
          span.setAttribute('aria-hidden', 'true');
          cell.appendChild(span);
          tips.unshift(`农历${l.month}${l.day}`);
          if (l.festival) tips.push(l.festival);
        }
        if (tips.length) cell.title = tips.join(' · ');
      });
      return result;
    };
  }

  window.SgCalendar = { lunar, SG_HOLIDAYS, _test: { qingming, dongzhi, monthStartOnOrBefore } };
})();
