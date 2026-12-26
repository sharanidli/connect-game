/* Connect: two puzzles a day, three clues to one answer.
 * Puzzles come from puzzles.js (built by tools/build_puzzles.py), each day encrypted with its
 * own key. The key comes from the Apps Script web app (?keys), which hands out keys only for
 * days that have started in India, so changing the device date reveals nothing. Every step
 * of play is logged as an anonymous event to a Google Sheet (see SETUP_TRACKING.md). */
(() => {
  'use strict';
  if (window.__connectHop) return;   // carry.js is fetching saved streaks from the old address

  const CONFIG = {
    // Google Apps Script web-app URL that appends events to the tracking sheet.
    // Empty: events are only kept in the page (window.__connectEvents) for testing.
    LOG_URL: 'https://script.google.com/macros/s/AKfycbz4IARH_FKu6qqVFurxrVTUqqNXzzt9u_VI-x8Qrr1I52M35N5Fx1L8mV9Grs17N3HC/exec',
    POINTS: [15, 10, 5],
    OPTION_POINTS: 2,
  };
  const DAY1 = '2026-11-13';                       // official Day 1; earlier dates get no number
  const EMOJI = { 1: '🟩', 2: '🟨', 3: '🟧', 4: '🟦', 0: '⬛' };
  const HOW = { 1: 'Clue 1', 2: 'Clue 2', 3: 'Clue 3', 4: 'Options', 0: 'Missed' };

  const params = new URLSearchParams(location.search);
  const PREVIEW = params.has('preview');           // editor preview: ?preview&d=2026-11-15&k=<day key>
  // Private archive link (?archive=CODE): lists past days; the web app checks the code.
  const ARCHIVE = /^[A-Za-z0-9]{4,40}$/.test(params.get('archive') || '') ? params.get('archive') : '';
  const FROM = (params.get('from') || params.get('utm_source') || '').slice(0, 40);

  // ---------- small helpers ----------
  const $ = (s) => document.querySelector(s);
  function el(tag, props = {}, kids = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const c of [].concat(kids)) if (c != null && c !== false) e.append(c);
    return e;
  }
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };
  function randomId(n) {
    const a = new Uint8Array(n);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.from(a, (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
  }
  function localDate(d = new Date()) {
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function prettyDate(iso, opts = { weekday: 'long', day: 'numeric', month: 'long' }) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', opts);
  }
  function addDays(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    return localDate(new Date(y, m - 1, d + n));
  }
  function dayNum(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const [a, b, c] = DAY1.split('-').map(Number);
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(a, b - 1, c)) / 864e5) + 1;
  }

  // ---------- day keys (see tools/build_puzzles.py) ----------
  function b64bytes(s) {
    const t = atob(s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, ''));
    return Uint8Array.from(t, (ch) => ch.charCodeAt(0));
  }
  async function decrypt(b64, keyBytes) {
    const data = b64bytes(b64);
    const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const out = new Uint8Array(data.length);
    for (let i = 0; i * 32 < data.length; i++) {
      const block = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`ctr:${i}`)));
      for (let j = 0; j < 32 && i * 32 + j < data.length; j++) out[i * 32 + j] = data[i * 32 + j] ^ block[j];
    }
    return JSON.parse(new TextDecoder().decode(out));
  }
  // The key for a date: from the editor's preview link, from this browser's cache, or from the
  // web app, which only returns keys for days that have started in India. null = not open yet.
  async function fetchKeys() {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const q = ARCHIVE ? `&archive=${encodeURIComponent(ARCHIVE)}` : '';
      const r = await fetch(`${CONFIG.LOG_URL}?keys=1${q}`, { signal: ctl.signal });
      const j = await r.json();
      if (j.dist) store.set('connect_dist', j.dist);   // how regular players score (numbers only)
      const cache = store.get('connect_keys', {}) || {};
      Object.assign(cache, j.keys || {});
      store.set('connect_keys', Object.fromEntries(Object.keys(cache).sort().slice(-90).map((d) => [d, cache[d]])));
      return j;
    } finally {
      clearTimeout(timer);
    }
  }
  // Since 2026-12-20 the site itself carries the day keys (keys.json, written around midnight India
  // time by a GitHub job, .github/keys.py), so a rush of players never waits on the web app.
  // Archive links and days not in keys.json yet still ask the web app.
  async function siteKey(date) {
    if (ARCHIVE || PREVIEW) return null;
    const past = date === OLDER;       // older days have their own key file, read only when one is opened
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const r = await fetch(`${past ? 'past_keys' : 'keys'}.json?d=${date}`, { signal: ctl.signal, cache: 'no-cache' });
      if (!r.ok) return null;
      const j = await r.json();
      if (j.dist) store.set('connect_dist', j.dist);
      const cache = store.get('connect_keys', {}) || {};
      Object.assign(cache, past ? {} : j.keys || {});
      store.set('connect_keys', Object.fromEntries(Object.keys(cache).sort().slice(-90).map((d) => [d, cache[d]])));
      return j.keys && j.keys[date] ? b64bytes(j.keys[date]) : null;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  async function dayKey(date) {
    if (PREVIEW && params.get('k')) return b64bytes(params.get('k'));
    const cache = store.get('connect_keys', {}) || {};
    if (cache[date]) return b64bytes(cache[date]);
    const k = await siteKey(date);
    if (k) return k;
    if (!CONFIG.LOG_URL) return null;
    const j = await fetchKeys();
    return j.keys && j.keys[date] ? b64bytes(j.keys[date]) : null;
  }

  // ---------- answer matching ----------
  function norm(s) {
    return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()
      .replace(/^(the|a|an) /, '').trim();
  }
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 3;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }
  // Sound-alike key for Indian spellings: shathabdhi = shatabdi, bethala = betala, fouji = fauji.
  // Kept identical to pkey() in content/calendar/build_calendar.py.
  const PKEY_SUBS = [['ph', 'f'], ['bh', 'b'], ['dh', 'd'], ['th', 't'], ['kh', 'k'], ['gh', 'g'], ['jh', 'j'],
    ['sh', 's'], ['ck', 'k'], ['w', 'v'], ['v', 'b'], ['q', 'k'], ['z', 'j'], ['y', 'i'], ['ee', 'i'], ['oo', 'u'],
    ['au', 'o'], ['ou', 'o']];
  function pkey(a) {
    let w = a;
    for (const [x, y] of PKEY_SUBS) w = w.split(x).join(y);
    return w.replace(/(.)\1+/g, '$1').replace(/h\b/g, '').replace(/([^aeiou ])a\b/g, '$1').replace(/ /g, '');
  }
  // Small words don't count: "tryst for destiny", "my experiments with the truth".
  const STOP = new Set(['the', 'a', 'an', 'of', 'with', 'in', 'for', 'and', 'to', 'on', 'at', 'by', 'aur', 'ki', 'ka', 'ke']);
  const skey = (a) => a.split(' ').filter((t) => !STOP.has(t)).join(' ');
  function matchesAny(guess, list, contain, fuzzy = true) {
    const g = norm(guess);
    if (!g) return false;
    for (const raw of list) {
      const a = norm(raw);
      if (!a) continue;
      if (g === a || g.replace(/ /g, '') === a.replace(/ /g, '')) return true;
      if (fuzzy && a.length >= 5 && lev(g, a) <= (a.length >= 9 ? 2 : 1)) return true;
      if (contain && a.length >= 6 && ` ${g} `.includes(` ${a} `)) return true;   // "kipling's jungle book"
      if (fuzzy) {
        const pa = pkey(a);
        if (pa.length >= 4 && pkey(g) === pa) return true;
        const sa = skey(a), sg = skey(g);
        if (sa.length >= 5 && (sg === sa || (sa.length >= 9 && lev(sg, sa) <= 2))) return true;
      }
    }
    return false;
  }
  // reject: wrong answers that contain or sit close to an accepted word ("howrah bridge" contains
  // "howrah"; "ins viraat" is within the spelling tolerance of "ins vikrant"). Matched exactly or by
  // containment, never by spelling tolerance, so a reject item can't block the right answer.
  const isRight = (guess, set) => !matchesAny(guess, set.reject || [], true, false)
    && matchesAny(guess, [set.answer, ...set.accept], true);
  // On the right track but too vague (the category, the city, the maker): one nudge per puzzle.
  // No containment here, so "mysore palace" is not a near miss for a garden near Mysore.
  const isNear = (guess, set) => matchesAny(guess, set.near || [], false);
  // Since 2026-12-20 a set may group its near items with a one-line hint saying how the guess is
  // close ("It's one particular kind of shell"). No group: the generic "be more specific".
  const nearHint = (guess, set) => ((set.near_hints || []).find((h) => matchesAny(guess, h.items || [], false)) || {}).hint || null;

  // ---------- the day's puzzles ----------
  const DAYS = window.CONNECT_DAYS || [];
  const today = localDate();
  // Older puzzles (2026-12-26). Sharing a result opens one older day right away, once a day. Every
  // five days in a row opens one too, and so does each friend who finishes a day from this
  // player's link: always the oldest not finished yet, from Day 1.
  // Ten friends open them all. Streaks are worked out from this browser's own history, and a day
  // once opened stays open.
  const OLDER_EVERY = 5;
  const FRIENDS_ALL = 10;
  const openedDays = () => { const o = store.get('connect_older', null); return o && Array.isArray(o.days) ? o.days : []; };
  const OLDER = !PREVIEW && !ARCHIVE && openedDays().includes(params.get('older')) ? params.get('older') : '';
  let target = today;
  if (PREVIEW && params.get('d')) target = params.get('d');
  else if (PREVIEW && params.get('day')) target = addDays(DAY1, (Math.round(+params.get('day')) || 1) - 1);
  else if (ARCHIVE && /^\d{4}-\d{2}-\d{2}$/.test(params.get('d') || '')) target = params.get('d');
  else if (OLDER) target = OLDER;
  const dayIdx = DAYS.findIndex((d) => d.date === target);
  const DAY = dayIdx >= 0 ? DAYS[dayIdx] : null;
  const DAY_N = DAY ? dayNum(DAY.date) : 0;
  const dayLabel = () => `${prettyDate(DAY.date)}${DAY_N >= 1 ? ` · Day ${DAY_N}` : ''}`;
  let SETS = [];                       // filled once the day's key arrives
  let MAX = 0;
  const REV = DAY ? DAY.rev || 1 : 1;  // bumped when a day's puzzles are replaced after it went live
  // A past day opened from the archive or as an older puzzle: its own saved progress, which never counts in the stats,
  // unless the player finished that day when it was live (then show that result).
  const PAST = !!((ARCHIVE || OLDER) && !PREVIEW && DAY && DAY.date !== today);
  const liveSaved = DAY ? store.get(`connect_day_${DAY.date}`, null) : null;
  const STATE_KEY = !DAY ? null
    : PAST && !(liveSaved && liveSaved.done && (liveSaved.rev || 1) === REV) ? `connect_day_archive_${DAY.date}`
      : `connect_day_${PREVIEW ? 'preview_' : ''}${DAY.date}`;
  if (PREVIEW && params.has('reset') && STATE_KEY) store.set(STATE_KEY, null);
  const archiveUrl = (date) => `${location.pathname}?archive=${encodeURIComponent(ARCHIVE)}${date ? `&d=${date}` : ''}`;
  const newState = () => ({ rev: REV, setIdx: 0, clue: 1, optionsShown: false, nudged: false, guesses: [], results: [], started: false, done: false });
  let state = (STATE_KEY && store.get(STATE_KEY, null)) || newState();
  if ((state.rev || 1) !== REV) state = newState();   // saved progress was on puzzles that have since been replaced
  const save = () => STATE_KEY && store.set(STATE_KEY, state);

  // ---------- player and session ----------
  const player = store.get('connect_player', null) || randomId(10);
  store.set('connect_player', player);
  const visitN = (store.get('connect_visits', 0) || 0) + 1;
  store.set('connect_visits', visitN);
  if (!store.get('connect_first_day', null)) store.set('connect_first_day', today);
  // The code of the friend whose link brought this player here, kept only if they are new.
  const BY = /^[a-z0-9]{8}$/.test(params.get('by') || '') ? params.get('by') : '';
  if (BY && !PREVIEW && BY !== store.get('connect_code', null) && !store.get('connect_by', null)
    && !DAYS.some((d) => (store.get(`connect_day_${d.date}`, null) || {}).done)) store.set('connect_by', BY);
  const session = randomId(8);
  const t0 = performance.now();
  let tClue = performance.now();       // when the current clue appeared
  let tSet = performance.now();        // when the current puzzle started (this page load)

  const ua = navigator.userAgent || '';
  const device = /iPad|Tablet/i.test(ua) ? 'tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'mobile' : 'desktop';
  const os = /iPhone|iPad|iPod/i.test(ua) ? 'iOS' : /Android/i.test(ua) ? 'Android' : /Windows/i.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'other';
  const browser = /FBAN|FBAV|Instagram|WhatsApp|Line\//i.test(ua) ? 'in-app' : /Edg\//.test(ua) ? 'Edge'
    : /SamsungBrowser/.test(ua) ? 'Samsung' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome'
    : /Safari/.test(ua) ? 'Safari' : 'other';
  let refHost = '';
  try { refHost = sessionStorage.getItem('connect_ref') || (document.referrer ? new URL(document.referrer).hostname : ''); } catch (e) { /* ignore */ }
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* ignore */ }

  window.__connectEvents = [];
  function log(event, data = {}) {
    const set = SETS[state.setIdx];
    const payload = {
      app: 'connect', v: 1, ts: new Date().toISOString(), player, session, visit_n: visitN, event,
      day: DAY ? DAY.date : '', day_n: DAY_N, rev: REV, preview: PREVIEW ? 1 : 0,
      set_no: set ? state.setIdx + 1 : '', set_id: set ? set.id : '',
      clue: set ? state.clue : '', ms_session: Math.round(performance.now() - t0),
      from: FROM, ref: refHost, tz, lang: navigator.language || '', device, os, browser,
      screen: `${screen.width}x${screen.height}`, ...(ARCHIVE || OLDER ? { archive: ARCHIVE || 'older' } : {}), ...data,
    };
    window.__connectEvents.push(payload);
    if (!CONFIG.LOG_URL) return;
    const body = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(CONFIG.LOG_URL, new Blob([body], { type: 'text/plain' }))) return;
    } catch (e) { /* fall through */ }
    try { fetch(CONFIG.LOG_URL, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain' }, body }); } catch (e) { /* ignore */ }
  }

  // ---------- screens ----------
  const app = $('#app');
  function screen_(...kids) { app.replaceChildren(...kids.filter((c) => c != null && c !== false)); window.scrollTo(0, 0); }

  function renderNoPuzzle() {
    const first = DAYS[0] && DAYS[0].date;
    const last = DAYS[DAYS.length - 1] && DAYS[DAYS.length - 1].date;
    const msg = first && today < first
      ? `The first puzzles go live on ${prettyDate(first)}. See you then!`
      : 'New puzzles are on their way. Check back soon!';
    screen_(el('div', { class: 'hero' }, [
      el('h1', { text: 'Three clues. One answer.' }),
      el('p', { class: 'tagline', text: msg }),
    ]));
    log('open', { status: first && today < first ? 'before_start' : 'after_end', last_day: last || '' });
  }

  function renderLocked() {
    screen_(el('div', { class: 'hero' }, [
      el('span', { class: 'date-chip', text: dayLabel() }),
      el('h1', { text: 'Three clues. One answer.' }),
      el('p', { class: 'tagline', text: 'These puzzles open at midnight India time. Check back soon!' }),
    ]));
    log('open', { status: 'locked' });
  }

  function renderKeyError() {
    screen_(el('div', { class: 'hero' }, [
      el('h1', { text: 'Three clues. One answer.' }),
      el('p', { class: 'tagline', text: "Couldn't load the puzzles. Check your connection and try again." }),
      el('button', { class: 'btn primary', text: 'Try again', onclick: () => location.reload() }),
    ]));
    log('open', { status: 'key_error' });
  }

  function renderLanding() {
    const going = state.started && !state.done;
    screen_(el('div', { class: 'hero' }, [
      el('span', { class: 'date-chip', text: dayLabel() }),
      el('h1', { text: 'Three clues. One answer.' }),
      el('p', { class: 'tagline', text: `${cap(['', 'one', 'two', 'three', 'four'][SETS.length] || String(SETS.length))} puzzles${PAST ? '' : ' today'}. In each one, three clues point to the same thing. Name it.` }),
    ]), el('ol', { class: 'rules' }, [
      el('li', { text: "Read clue 1 and type your guess. Spelling needn't be perfect." }),
      el('li', { text: 'Wrong guess? The next clue opens and you guess again.' }),
      el('li', { text: "Close but too vague? Once per puzzle you'll get a nudge to be more specific, with no points lost." }),
      el('li', {}, ['Fewer clues, more points: ', el('b', { text: '15' }), ', ', el('b', { text: '10' }), ' or ', el('b', { text: '5' }), '.']),
      el('li', {}, ['Still stuck after clue 3? Pick from four choices for ', el('b', { text: '2' }), ' points.']),
    ]), el('button', {
      class: 'btn primary block', text: going ? 'Carry on' : PAST ? 'Play these puzzles' : "Play today's puzzles",
      onclick: () => {
        if (!state.started) { state.started = true; save(); log('start'); }
        tSet = performance.now(); tClue = performance.now();
        renderSet();
      },
    }), PAST ? el('p', { class: 'center' }, backLink('link')) : olderNote());
  }
  const backLink = (cls) => (OLDER ? el('a', { class: cls, href: location.pathname, text: "Back to today's puzzles" })
    : el('a', { class: cls, href: archiveUrl(), text: 'Back to the archive' }));

  // ---------- older puzzles: earned by sharing, friends and streaks ----------
  const olderUrl = (date) => `${location.pathname}?older=${date}`;
  const isFinished = (d) => [`connect_day_${d.date}`, `connect_day_archive_${d.date}`].some((k) => {
    const s = store.get(k, null);
    return s && s.done && (s.rev || 1) === (d.rev || 1);
  });
  const friendCount = () => (store.get('connect_friends', null) || {}).n || 0;
  function streakCredits() {          // one for every five days in a row, over the whole history
    let n = 0, run = 0;
    for (const date of DAYS.map((d) => d.date).filter((d) => d <= today).sort()) {
      run = (store.get(`connect_day_${date}`, null) || {}).done ? run + 1 : 0;
      if (run && run % OLDER_EVERY === 0) n += 1;
    }
    return n;
  }
  const shareDays = () => { const s = store.get('connect_shares', null); return Array.isArray(s) ? s : []; };   // the days this player shared on
  const canShareOpen = () => !shareDays().includes(localDate());
  let redrawOlder = () => {};         // set by whichever older-puzzles card is on screen
  const olderLeft = () => DAYS.filter((d) => d.date >= DAY1 && d.date < today && !openedDays().includes(d.date) && !isFinished(d)).map((d) => d.date).sort();
  const olderWaiting = () => DAYS.filter((d) => openedDays().includes(d.date) && !isFinished(d)).map((d) => d.date).sort();
  function unlockOlder() {
    if (PREVIEW || ARCHIVE) return;
    const opened = openedDays();
    const byStreak = streakCredits(), friends = friendCount(), byShare = shareDays().length;
    const left = olderLeft();
    const fresh = friends >= FRIENDS_ALL ? left : left.slice(0, Math.max(0, byShare + byStreak + friends - opened.length));
    if (!fresh.length) return;
    store.set('connect_older', { days: opened.concat(fresh) });
    log('older_unlocked', { unlocked: fresh.join(' '), by_share: byShare, by_streak: byStreak, friends });
  }
  function openByShare() {            // the first share of the day opens one; returns that day, or ''
    if (PREVIEW || ARCHIVE || !canShareOpen() || !olderLeft().length) return '';
    const before = openedDays();
    store.set('connect_shares', shareDays().concat(localDate()));
    unlockOlder();
    return openedDays().find((d) => !before.includes(d)) || '';
  }
  // How many friends have finished a day from this player's link: asked only of players who have
  // shared, at most every half hour. Any trouble just leaves the last known number.
  async function refreshFriends() {
    const code = store.get('connect_code', null);
    const f = store.get('connect_friends', null) || { n: 0, at: 0 };
    if (!code || !CONFIG.LOG_URL || PREVIEW || Date.now() - f.at < 30 * 60000) return false;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const j = await (await fetch(`${CONFIG.LOG_URL}?friends=${code}`, { signal: ctl.signal })).json();
      if (!Number.isFinite(j.friends)) return false;
      store.set('connect_friends', { n: Math.max(f.n, j.friends), at: Date.now() });
      return j.friends > f.n;
    } catch (e) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  function olderNote() {              // start screen: one line, only when a day is waiting
    const w = PREVIEW || ARCHIVE ? [] : olderWaiting();
    return w.length ? el('p', { class: 'center older-note' }, [`Day ${dayNum(w[0])} is open for you. `, el('a', { href: olderUrl(w[0]), text: 'Play it' })]) : null;
  }
  const dots = (n, of) => el('span', { class: `dots${of > 5 ? ' many' : ''}`, 'aria-hidden': 'true' }, Array.from({ length: of }, (_, i) => el('i', { class: i < n ? 'on' : '' })));
  const started = (date) => (store.get(`connect_day_archive_${date}`, null) || {}).started;
  const olderRow = (date) => el('a', { class: 'arc-row', href: olderUrl(date) }, [
    el('span', { class: 'arc-day', text: `Day ${dayNum(date)}` }),
    el('span', { class: 'arc-date', text: prettyDate(date, { weekday: 'short', day: 'numeric', month: 'short' }) }),
    el('span', { class: 'arc-status', text: started(date) ? 'Carry on' : 'Play' }),
  ]);
  function friendsRow() {
    const friends = friendCount();
    return [
      el('b', { text: 'Get friends to play' }), dots(friends, FRIENDS_ALL),
      el('span', { class: 'muted small' }, [`Each friend opens one more older day, and ten open them all. ${friends ? `${friends} so far. ` : ''}A friend counts once they finish a day from your link. `,
        el('button', { class: 'inline-link', text: 'Share your link', onclick: () => share('#friends-box .share-note') })]),
      el('div', { class: 'share-note small' }),
    ];
  }
  function fillOlder(host, all = false) {
    const waiting = olderWaiting(), left = olderLeft();
    host.hidden = !waiting.length && !left.length;   // nothing older left to play
    if (host.hidden) return;
    const days = computeStats().streak % OLDER_EVERY, toGo = OLDER_EVERY - days;
    host.replaceChildren(...[
      el('h2', { class: 'stats-title', text: 'Older puzzles' }),
      waiting.length ? el('div', { class: 'arc-list' }, (all ? waiting : waiting.slice(0, 3)).map(olderRow)) : null,
      waiting.length > 3 && !all ? el('p', { class: 'center' }, el('button', { class: 'link small', text: `Show all ${waiting.length}`, onclick: () => fillOlder(host, true) })) : null,
      left.length ? el('div', { class: 'center share-open' }, canShareOpen()
        ? el('button', { class: 'btn primary', text: `Share to open ${waiting.length ? 'another' : `Day ${dayNum(left[0])}`}`, onclick: () => share('#older-card .share-note') })
        : el('p', { class: 'muted small', text: 'Share again tomorrow to open another.' })) : null,
      el('div', { class: 'share-note small center' }),
      left.length ? el('p', { class: 'muted small center', text: 'Two more ways to open one:' }) : null,
      left.length ? el('div', { class: 'earn', id: 'friends-box' }, friendsRow()) : null,
      left.length ? el('div', { class: 'earn' }, [
        el('b', { text: 'Play five days in a row' }), dots(days, OLDER_EVERY),
        el('span', { class: 'muted small', text: `Opens one older day. ${toGo} more day${toGo === 1 ? '' : 's'} to go.` }),
      ]) : null,
    ].filter(Boolean));
  }
  // Results page: stats and older puzzles side by side, so both show without scrolling. The rest
  // of the stats and the friends box follow below.
  function fillHalf(card, list, box) {
    const waiting = olderWaiting(), left = olderLeft();
    const days = computeStats().streak % OLDER_EVERY;
    const shareBtn = left.length && canShareOpen()
      ? el('button', { class: `day-chip${waiting.length ? ' line' : ''}`, text: `Share to open ${waiting.length ? 'another' : `Day ${dayNum(left[0])}`}`, onclick: () => share('#older-card .share-note') }) : null;
    card.replaceChildren(...[
      el('h2', { text: 'Older puzzles' }),
      waiting.length ? el('div', { class: 'chip-row' }, [
        el('a', { class: 'day-chip', href: olderUrl(waiting[0]), text: `${started(waiting[0]) ? 'Continue' : 'Play'} Day ${dayNum(waiting[0])}` }),
        waiting.length > 1 ? el('button', { class: 'inline-link see-all', text: `See all ${waiting.length}`, onclick: () => { list.hidden = !list.hidden; } }) : null,
      ]) : null,
      shareBtn,
      el('div', { class: 'share-note small' }),
      left.length && !shareBtn ? el('div', { class: 'muted small', text: 'Share again tomorrow to open another.' }) : null,
      left.length ? el('div', { class: 'muted small or-streak', text: `Or play ${OLDER_EVERY} days in a row` }) : null,
      left.length ? dots(days, OLDER_EVERY) : null,
    ].filter(Boolean));
    list.replaceChildren(...waiting.map(olderRow));
    box.hidden = !left.length;
    box.replaceChildren(...friendsRow());
  }
  function statsAndOlder() {
    const all = statsView(), cut = all.findIndex((e) => e.classList.contains('stat-h'));
    if (PREVIEW || cut < 0 || (!olderWaiting().length && !olderLeft().length)) {
      return [el('div', { class: 'stats-card' }, [el('h2', { class: 'stats-title', text: 'Your stats' }), ...all])];
    }
    const s = computeStats();
    const row = (k, v) => el('div', { class: 'duo-row' }, [el('span', { class: 'muted small', text: k }), el('b', { text: String(v) })]);
    const card = el('div', { class: 'duo-card', id: 'older-card' });
    const list = el('div', { class: 'arc-list', id: 'older-list', hidden: true });
    const box = el('div', { class: 'earn', id: 'friends-box' });
    redrawOlder = () => fillHalf(card, list, box);
    redrawOlder();
    refreshFriends().then((more) => { if (more) { unlockOlder(); redrawOlder(); } });
    return [
      el('div', { class: 'duo' }, [
        el('div', { class: 'duo-card', id: 'stats-half' }, [
          el('h2', { text: 'Your stats' }), row('Streak', s.streak), row('Average', Math.round(s.avg * 10) / 10), row('Days played', s.played), row('Best streak', s.best),
        ]),
        card,
      ]),
      list,
      el('div', { class: 'stats-more' }, [...all.slice(1), box]),
    ];
  }
  function olderCard() {              // the full card, after an older day
    if (PREVIEW || ARCHIVE) return null;
    const host = el('div', { class: 'stats-card older-card', id: 'older-card' });
    redrawOlder = () => fillOlder(host);
    redrawOlder();
    refreshFriends().then((more) => { if (more) { unlockOlder(); redrawOlder(); } });
    return host;
  }

  // ---------- private archive: every past day, newest first ----------
  async function renderArchive() {
    screen_(el('div', { class: 'hero' }, [el('p', { class: 'tagline', text: 'Loading the archive...' })]));
    let j;
    try { j = await fetchKeys(); } catch (e) { renderKeyError(); return; }
    if (!j.archive) {
      screen_(el('div', { class: 'hero' }, [
        el('h1', { text: 'Connect archive' }),
        el('p', { class: 'tagline', text: "This archive link isn't active. Ask the person who sent it for a new one." }),
        el('a', { class: 'btn primary', href: location.pathname, text: "Play today's puzzles" }),
      ]));
      log('archive_open', { status: 'invalid' });
      return;
    }
    const open = DAYS.filter((d) => d.date >= DAY1 && j.keys[d.date]).sort((a, b) => (a.date < b.date ? 1 : -1));
    const rows = open.map((d) => {
      const live = store.get(`connect_day_${d.date}`, null), later = store.get(`connect_day_archive_${d.date}`, null);
      const fresh = (x) => x && (x.rev || 1) === (d.rev || 1);
      const isToday = d.date === today;
      const status = fresh(live) && live.done ? `${live.score}/${d.n * CONFIG.POINTS[0]}`
        : fresh(later) && later.done ? `${later.score}/${d.n * CONFIG.POINTS[0]}`
          : (fresh(live) && live.started) || (fresh(later) && later.started) ? 'Carry on' : 'Play';
      return el('a', { class: 'arc-row', href: isToday ? location.pathname : archiveUrl(d.date) }, [
        el('span', { class: 'arc-day', text: isToday ? 'Today' : `Day ${dayNum(d.date)}` }),
        el('span', { class: 'arc-date', text: prettyDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' }) }),
        el('span', { class: `arc-status${/\//.test(status) ? ' done' : ''}`, text: status }),
      ]);
    });
    screen_(el('div', { class: 'hero' }, [
      el('h1', { text: 'Connect archive' }),
      el('p', { class: 'tagline', text: 'Every day so far. Archive plays are kept apart from your daily stats and streak.' }),
    ]), el('div', { class: 'arc-list' }, rows));
    log('archive_open', { status: 'ok', days_listed: open.length });
  }

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  function shuffledOptions(set) {
    // Same order every time for a given puzzle, so a reload doesn't reshuffle.
    const all = [set.answer, ...set.options];
    let h = 0;
    for (const ch of set.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    for (let i = all.length - 1; i > 0; i--) { h = (h * 1103515245 + 12345) >>> 0; const j = h % (i + 1); [all[i], all[j]] = [all[j], all[i]]; }
    return all;
  }

  // An opened clue card. Earlier clues are compact; wrong guesses show under the clue they were made on.
  // Clue text with **...** shown in bold (the kind of thing the answer is); never as HTML.
  const rich = (s) => String(s).split(/\*\*(.+?)\*\*/).map((part, k) => (k % 2 ? el('strong', { text: part }) : part)).filter((x) => x !== '');

  function clueCard(text, i, cls, guesses) {
    const misses = guesses.filter((g) => g.clue === i + 1 && !g.right);
    return el('div', { class: `clue ${cls}` }, [
      el('div', { class: 'label', text: `Clue ${i + 1}` }),
      el('div', {}, rich(text)),
      ...misses.map((g) => (g.near
        ? el('div', { class: 'miss near', text: `\u2248 ${g.text} \u00b7 close` })
        : el('div', { class: 'miss', text: `\u2717 ${g.text}` }))),
    ]);
  }

  // Bring the given element fully into view (after a re-render, and again once a phone keyboard has closed).
  function keepInView(sel) {
    const go = () => { const t = $(sel); if (t) t.scrollIntoView({ block: 'nearest' }); };
    go(); setTimeout(go, 350);
  }

  function renderSet(feedback = '', tone = '') {
    const set = SETS[state.setIdx];
    const worth = state.optionsShown ? CONFIG.OPTION_POINTS : CONFIG.POINTS[state.clue - 1];
    // Opened clues first, then the answer box right under the newest clue, then the clues still to come.
    const opened = set.clues.slice(0, state.clue).map((text, i) => {
      const latest = i === state.clue - 1;
      return clueCard(text, i, latest ? (state.clue > 1 ? 'latest fresh' : 'latest') : 'older', state.guesses);
    });
    const upcoming = [];
    if (!state.optionsShown) {
      for (let i = state.clue; i < set.clues.length; i++) {
        upcoming.push(i === state.clue
          ? el('button', { class: 'clue locked next', type: 'button', onclick: () => nextClue('tapped_card') }, [
            el('div', { class: 'label', text: `Clue ${i + 1}` }),
            el('div', { class: 'hint', text: `Tap to open \u00b7 worth ${CONFIG.POINTS[i]}` }),
          ])
          : el('div', { class: 'clue locked' }, [el('div', { class: 'label', text: `Clue ${i + 1}` }), el('div', { text: `Opens after clue ${i}` })]));
      }
    }
    const kids = [
      el('div', { class: 'puzzle-head' }, [
        el('span', { class: 'muted', text: `Puzzle ${state.setIdx + 1} of ${SETS.length}` }),
        el('span', { class: 'pts', text: `Worth ${worth}` }),
      ]),
      el('p', { class: 'ask', text: 'What do the clues point to?' }),
      ...opened,
    ];
    if (state.optionsShown) {
      kids.push(el('p', { class: 'muted small', text: `Pick one for ${CONFIG.OPTION_POINTS} points.` }));
      kids.push(el('div', { class: 'options', id: 'options' }, shuffledOptions(set).map((o) => el('button', { class: 'option', text: o, onclick: () => pickOption(o) }))));
    } else {
      const input = el('input', { type: 'text', id: 'guess', placeholder: 'Type your answer here', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'Your answer' });
      const form = el('form', { class: 'guess', onsubmit: (e) => { e.preventDefault(); guess(input.value); } }, [
        input, el('button', { class: 'btn primary', type: 'submit', text: 'Guess' }),
      ]);
      kids.push(form);
      kids.push(el('div', { class: `feedback${tone ? ` ${tone}` : ''}`, id: 'feedback', role: 'status', text: feedback }));
      kids.push(...upcoming);
      if (state.clue === 3) {
        kids.push(el('button', { class: 'btn ghost block', text: `Show four options (worth ${CONFIG.OPTION_POINTS})`, onclick: () => showOptions('asked') }));
      }
    }
    kids.push(el('div', { class: 'center' }, el('button', { class: 'link', text: 'Give up and see the answer', onclick: giveUp })));
    screen_(...kids);
    if (state.optionsShown) keepInView('#options');
    else if (state.clue > 1) keepInView('#feedback');
    const inp = $('#guess');
    if (inp && device === 'desktop') inp.focus();
  }

  function guess(text) {
    const set = SETS[state.setIdx];
    if (!text.trim()) { $('#guess').focus(); return; }
    const right = isRight(text, set);
    const near = !right && !state.nudged && isNear(text, set);
    state.guesses.push({ clue: state.clue, text: text.slice(0, 80), right, ...(near ? { near: true } : {}) });
    if (near) state.nudged = true;
    save();
    log('guess', { guess: text.slice(0, 80), correct: right ? 1 : 0, ...(near ? { near: 1 } : {}), ms_clue: Math.round(performance.now() - tClue) });
    if (right) return finishSet(state.clue, CONFIG.POINTS[state.clue - 1]);
    if (near) {   // same clue, same points, one more try
      renderSet(nearHint(text, set) || 'Close! Can you be more specific?', 'near');
      const inp = $('#guess'); if (inp) inp.focus();
      return;
    }
    if (state.clue < 3) {
      nextClue('wrong_guess', `Not quite. Here's clue ${state.clue + 1}. Guess again.`);
    } else {
      showOptions('wrong_guess');
    }
  }

  function nextClue(reason, feedback = '') {
    const msPrev = Math.round(performance.now() - tClue);
    state.clue += 1; save();
    tClue = performance.now();
    log('clue', { reason, ms_prev_clue: msPrev });
    renderSet(feedback);
    const f = $('#feedback'); if (f && feedback) { f.classList.add('shake'); }
  }

  function showOptions(reason) {
    state.optionsShown = true; save();
    log('options_shown', { reason, ms_clue: Math.round(performance.now() - tClue) });
    tClue = performance.now();
    renderSet();
  }

  function pickOption(choice) {
    const set = SETS[state.setIdx];
    const right = choice === set.answer;
    log('option_pick', { choice, correct: right ? 1 : 0, ms_clue: Math.round(performance.now() - tClue) });
    finishSet(right ? 4 : 0, right ? CONFIG.OPTION_POINTS : 0);
  }

  function giveUp() {
    log('give_up', { ms_clue: Math.round(performance.now() - tClue) });
    finishSet(0, 0);
  }

  function finishSet(result, points) {
    const set = SETS[state.setIdx];
    const guesses = state.guesses;
    const msSet = Math.round(performance.now() - tSet);
    state.results.push({ id: set.id, result, points, guesses: state.guesses, ms: msSet });
    log('set_done', { result: HOW[result], points, guesses_n: state.guesses.length, ms_set: msSet });
    const setNo = state.setIdx + 1;
    state.setIdx += 1; state.clue = 1; state.optionsShown = false; state.guesses = []; state.nudged = false;
    const last = state.setIdx >= SETS.length;
    if (last) {
      state.done = true;
      state.score = state.results.reduce((s, r) => s + r.points, 0);
    }
    save();
    if (last) {
      const st = computeStats();
      log('day_done', { score: state.score, ms_day: state.results.reduce((s, r) => s + r.ms, 0), streak: st.streak, days_played: st.played, band: compareBand(st) || '',
        ...(!PAST && !PREVIEW && st.played <= 5 && store.get('connect_by', null) ? { by: store.get('connect_by', null) } : {}) });
      unlockOlder();
    }
    const verdict = result === 0 ? 'Not this time' : result === 4 ? `With the options · +${points}` : `Got it on clue ${result} · +${points}`;
    screen_(
      el('div', { class: 'puzzle-head' }, [el('span', { class: 'muted', text: `Puzzle ${setNo} of ${SETS.length}` }), el('span')]),
      ...set.clues.map((text, i) => clueCard(text, i, 'older', guesses)),
      el('div', { class: `reveal r${result}` }, [
        el('div', { class: 'verdict', text: verdict }),
        el('div', { class: 'answer', text: set.answer }),
        el('div', { class: 'why', text: set.explanation }),
      ]),
      el('button', {
        class: 'btn primary block', id: 'next-btn', text: last ? 'See your score' : 'Next puzzle',
        onclick: () => { if (last) renderResults(); else { tSet = performance.now(); tClue = performance.now(); renderSet(); } },
      }),
    );
    keepInView('#next-btn');
  }

  function shareText() {
    const tiles = state.results.map((r) => EMOJI[r.result]).join(' ');
    // Each player's link carries their own random code, so friends who play from it can be counted.
    let code = store.get('connect_code', null);
    if (!code) { code = randomId(8); store.set('connect_code', code); }
    const url = `${location.origin}${location.pathname}?from=share&by=${code}`;
    return `Connect · ${prettyDate(DAY.date, { day: 'numeric', month: 'short' })}\n${tiles}  ${state.score}/${MAX}\n${url}`;
  }

  // where: the note beside the button that was tapped. Closing the share menu without choosing
  // anything does not count as sharing; copying the message does.
  async function share(where) {
    const text = shareText();
    let method = 'none';
    if (navigator.share && device !== 'desktop') {
      try { await navigator.share({ text }); method = 'native'; } catch (e) { if (e && e.name === 'AbortError') method = 'cancelled'; }
    }
    if (method === 'none' && navigator.clipboard) {
      try { await navigator.clipboard.writeText(text); method = 'clipboard'; } catch (e) { /* not allowed here */ }
    }
    if (method === 'none') method = window.prompt('Copy your result:', text) === null ? 'cancelled' : 'prompt';
    log('share', { method, code: store.get('connect_code', null) || '' });
    if (method === 'cancelled') return;
    const day = openByShare();
    if (day) redrawOlder();
    const note = $(where);
    if (note) note.textContent = [method === 'clipboard' ? 'Copied. Paste it anywhere.' : '', day && where !== '#older-card .share-note' ? `Day ${dayNum(day)} is open for you.` : ''].filter(Boolean).join(' ');
  }

  function renderResults(revisit = false) {
    const review = el('div', { class: 'review', id: 'review', hidden: true });
    function showReview(i) {
      const r = state.results[i];
      const set = SETS[i];
      review.hidden = false;
      review.replaceChildren(
        el('b', { text: `Puzzle ${i + 1}: ${set.answer}` }),
        el('ol', {}, set.clues.map((c) => el('li', {}, rich(c)))),
        el('div', { class: 'small', text: set.explanation }),
        r.guesses.length ? el('div', { class: 'small muted', text: `Your guesses: ${r.guesses.map((g) => g.text).join(', ')}` }) : null,
      );
      log('review', { set_no: i + 1, set_id: set.id });
    }
    const next = DAYS[dayIdx + 1];
    const countdown = el('div', { class: 'countdown center' });
    function tick() {
      if (!next || PREVIEW || PAST) { countdown.textContent = next || PAST ? '' : 'New puzzles are on their way. Check back soon!'; return; }
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const mins = Math.max(0, Math.round((midnight - now) / 60000));
      countdown.textContent = `New puzzles in ${Math.floor(mins / 60)}h ${mins % 60}m`;
    }
    tick(); setInterval(tick, 30000);
    screen_(el('div', { class: 'center' }, [
      el('span', { class: 'date-chip', text: dayLabel() }),
      el('div', { class: 'score', text: `${state.score}/${MAX}` }),
      el('div', { class: 'tiles' }, state.results.map((r, i) => el('button', { class: `tile t${r.result}`, onclick: () => showReview(i) }, [
        el('div', { class: 'n', text: `Puzzle ${i + 1}` }), el('div', { class: 'how', text: HOW[r.result] }),
      ]))),
      el('p', { class: 'muted small', text: 'Tap a puzzle to see its clues again.' }),
      el('button', { class: 'btn primary', text: 'Share your result', onclick: () => share('#share-note') }),
      el('div', { class: 'share-note', id: 'share-note' }),
      review,
      el('p', { class: 'center' }, el('button', { class: 'link small', text: 'Spotted a mistake? Tell us', onclick: () => openFeedback('results') })),
      countdown,
      PAST ? el('p', { class: 'center' }, backLink('btn ghost')) : null,
      PAST ? el('p', { class: 'muted small center', text: `${OLDER ? 'Older puzzles' : 'Archive plays'} are kept apart from your daily stats and streak.` }) : null,
      ...(PAST ? [olderCard()] : statsAndOlder()),
    ]));
    if (revisit) log('results_view');
  }

  // ---------- stats (kept on this device only) ----------
  // Built from the finished days saved in this browser. Preview plays have their own keys, so they
  // only count in preview mode, where "today" is the day being previewed.
  const STAT_ROWS = [[1, 'Clue 1'], [2, 'Clue 2'], [3, 'Clue 3'], [4, 'Four choices'], [0, 'Missed']];
  function computeStats() {
    const prefix = PREVIEW ? 'connect_day_preview_' : 'connect_day_';
    const ref = PREVIEW && DAY ? DAY.date : today;
    const rec = DAYS.map((d) => d.date).filter((d) => d <= ref).sort().map((date) => {
      const s = store.get(prefix + date, null);
      return s && s.done ? { date, score: s.score || 0, results: s.results || [] } : { date, score: null, results: [] };
    });
    const played = rec.filter((r) => r.score !== null);
    let i = rec.length - 1;
    if (i >= 0 && rec[i].date === ref && rec[i].score === null) i -= 1;   // today is still open
    let streak = 0;
    while (i >= 0 && rec[i].score !== null) { streak += 1; i -= 1; }
    let best = 0, run = 0;
    for (const r of rec) { run = r.score !== null ? run + 1 : 0; best = Math.max(best, run); }
    const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 0: 0 };
    for (const r of played) for (const x of r.results) if (x.result in dist) dist[x.result] += 1;
    const avg = played.length ? played.reduce((a, r) => a + r.score, 0) / played.length : null;
    const first = rec.findIndex((r) => r.score !== null);
    const top = played.length ? Math.max(...played.map((r) => r.score)) : null;
    return { played: played.length, avg, streak, best, top, dist, recent: first < 0 ? [] : rec.slice(Math.max(first, rec.length - 7)) };
  }

  // Where this player's average stands among regular players (5+ finished days), from the
  // numbers the web app sends with the day keys. Only players at or above the median get a
  // band (top 1, 5, 10, 25 per cent or top half); below it they see their best day instead.
  function compareBand(s) {
    const d = store.get('connect_dist', null);
    if (!d || !d.cut || s.avg == null || s.played < (d.min_days || 5)) return null;
    for (const b of [1, 5, 10, 25, 50]) if (d.cut[b] != null && s.avg >= d.cut[b] - 1e-9) return b;
    return null;
  }
  function compareLine(s, per) {
    const d = store.get('connect_dist', null);
    const need = (d && d.min_days) || 5;
    const r1 = (x) => String(Math.round(x * 10) / 10);
    if (!s.played) return null;
    if (s.played < need) {
      const k = need - s.played;
      return el('p', { class: 'compare muted small center', text: `Play ${k} more day${k === 1 ? '' : 's'} to see how you compare with regular players.` });
    }
    const b = compareBand(s);
    if (b) {
      return el('p', { class: 'compare center', text: b === 50 ? "You're a top-half player." : `You're a top ${b}% player.` });
    }
    return s.top == null ? null : el('p', { class: 'compare muted small center', text: `Your best day so far: ${s.top}/${per}.` });
  }

  function statsView() {
    const s = computeStats();
    const per = MAX || 30;
    const num = (v, label) => el('div', { class: 'stat' }, [el('div', { class: 'v', text: String(v) }), el('div', { class: 'k', text: label })]);
    const kids = [el('div', { class: 'stat-nums' }, [
      num(s.played, 'Days played'),
      num(s.avg == null ? '–' : String(Math.round(s.avg * 10) / 10), `Average out of ${per}`),
      num(s.streak, 'Streak'),
      num(s.best, 'Best streak'),
    ])];
    const cmp = compareLine(s, per);
    if (cmp) kids.push(cmp);
    if (!s.played) {
      kids.push(el('p', { class: 'muted small center', text: "Finish a day's puzzles to start your stats." }));
    } else {
      const top = Math.max(1, ...Object.values(s.dist));
      kids.push(el('div', { class: 'stat-h', text: 'How you solved them' }));
      kids.push(el('div', { class: 'dist' }, STAT_ROWS.map(([k, label]) => {
        const n = s.dist[k];
        return el('div', { class: 'dist-row' }, [
          el('span', { class: 'dist-k', text: label }),
          el('span', { class: 'dist-track' }, el('span', { class: `dist-bar t${k}${n ? '' : ' zero'}`, style: n ? `width:${Math.round((100 * n) / top)}%` : null, text: String(n) })),
        ]);
      })));
      kids.push(el('div', { class: 'stat-h', text: 'Recent days' }));
      kids.push(el('div', { class: 'recent' }, s.recent.map((r) => el('div', { class: 'rc' }, [
        el('span', { class: 'rc-v', text: r.score == null ? '–' : String(r.score) }),
        el('span', { class: 'rc-track' }, el('span', { class: 'rc-bar', style: `height:${r.score ? Math.max(6, Math.round((100 * r.score) / per)) : 0}%` })),
        el('span', { class: 'rc-d', text: prettyDate(r.date, { weekday: 'short' }) }),
      ]))));
    }
    kids.push(el('p', { class: 'muted small center note', text: 'Saved on this device, in this browser.' }));
    return kids;
  }

  // ---------- start ----------
  const help = $('#help');
  $('#help-btn').addEventListener('click', () => { help.showModal(); log('help'); });
  $('#help-close').addEventListener('click', () => help.close());
  const statsDlg = $('#stats');
  $('#stats-btn').addEventListener('click', () => {
    const s = computeStats();
    $('#stats-body').replaceChildren(...statsView());
    statsDlg.showModal();
    log('stats', { days_played: s.played, streak: s.streak });
  });
  $('#stats-close').addEventListener('click', () => statsDlg.close());

  // Report a problem: the message goes to the "Feedback" tab of the sheet (and the 8 pm email).
  const fbDlg = $('#feedback');
  function openFeedback(where) {
    const opts = SETS.map((s, i) => `Puzzle ${i + 1}`).concat(['Something else']);
    $('#fb-about').replaceChildren(...opts.map((t) => el('option', { value: t, text: t })));
    if (SETS.length && !state.done && state.setIdx < SETS.length) $('#fb-about').value = `Puzzle ${state.setIdx + 1}`;
    $('#fb-text').value = '';
    $('#fb-note').textContent = '';
    $('#fb-send').disabled = false;
    fbDlg.showModal();
    log('feedback_open', { where });
  }
  $('#feedback-btn').addEventListener('click', () => openFeedback('footer'));
  $('#fb-cancel').addEventListener('click', () => fbDlg.close());
  $('#fb-send').addEventListener('click', () => {
    const text = $('#fb-text').value.trim();
    if (!text) { $('#fb-note').textContent = 'Type a few words first.'; return; }
    log('feedback', { about: $('#fb-about').value, message: text.slice(0, 600) });
    $('#fb-send').disabled = true;
    $('#fb-note').textContent = 'Thank you! We read every message.';
    setTimeout(() => fbDlg.close(), 1600);
  });

  document.addEventListener('visibilitychange', () => {
    log(document.visibilityState === 'hidden' ? 'hidden' : 'visible', { stage: !DAY ? 'none' : state.done ? 'results' : state.started ? 'playing' : 'landing' });
  });

  if (ARCHIVE && !params.get('d')) { renderArchive(); return; }
  if (!DAY) { renderNoPuzzle(); return; }
  screen_(el('div', { class: 'hero' }, [el('p', { class: 'tagline', text: PAST ? 'Loading the puzzles...' : "Loading today's puzzles..." })]));
  (async () => {
    let key;
    try { key = await dayKey(DAY.date); } catch (e) { renderKeyError(); return; }
    if (!key) { if (OLDER) renderKeyError(); else renderLocked(); return; }
    try { SETS = await decrypt(DAY.data, key); } catch (e) { renderKeyError(); return; }
    MAX = SETS.length * CONFIG.POINTS[0];
    log('open', { status: state.done ? 'done' : state.started ? 'in_progress' : 'new', visits: visitN });
    unlockOlder();
    if (state.done) renderResults(true);
    else renderLanding();
  })();
})();
