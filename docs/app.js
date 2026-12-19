import { MODES, MODE_ORDER, LEVELS, generate, check, excludedBy, nextDeduction, hashSeed, spinOf, pawnOf } from './puzzle.js';
import { setupUpdates } from './sw-register.js';
import { startTour } from './tour.js';
import { collect, encode, decode, merge } from './backup.js';

const RELEASE = '1.6.0';
const KEY = `mutually-exclusive:${new URL('./', document.baseURI).pathname}:`;
const store = {
  get(k) { try { return localStorage.getItem(KEY + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(KEY + k, v); return true; } catch { return false; } },
  json(k, fallback) { try { return JSON.parse(this.get(k)) ?? fallback; } catch { return fallback; } },
};

const $ = (sel) => document.querySelector(sel);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const boardEl = $('#board');
const linesEl = $('#lines');
const overlay = $('#overlay');
const menuDialog = $('#menu-dialog');
const installDialog = $('#install-dialog');
const timerEl = $('#timer');

const EMPTY = 0, CROSS = 1, STAR = 2;
const SVG = {
  king: '<svg class="star king" viewBox="0 0 24 24"><path d="M11 1.5h2v2h2v2h-2v1.8c2 .3 3.5 1.7 3.5 3.6 0 1.6-.9 2.8-1.9 3.8L15.8 18H8.2l1.2-3.3c-1-1-1.9-2.2-1.9-3.8 0-1.9 1.5-3.3 3.5-3.6V5.5H9v-2h2zM6.6 19h10.8v2.4H6.6z"/></svg>',
  queen: '<svg class="star queen" viewBox="0 0 24 24"><path d="M12 2.6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM6.8 3.6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM17.2 3.6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM2.6 6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM21.4 6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM3 8.6l4 5.4.2-7.3 3 6.3L12 6l1.8 7 3-6.3.2 7.3 4-5.4L18.6 18H5.4zM5.4 19h13.2v2.4H5.4z"/></svg>',
  rook: '<svg class="star rook" viewBox="0 0 24 24"><path d="M5.5 2.5h3V5h2V2.5h3V5h2V2.5h3v5.2l-2.3 2V16l1.6 2H6.2l1.6-2V9.7L5.5 7.7zM5 19h14v2.4H5z"/></svg>',
  knight: '<svg class="star knight" viewBox="0 0 24 24"><path fill-rule="evenodd" d="M8.2 18c.3-2.8 2.4-4.6 2.8-7.2l-2.6 1.6-2.1 1c-1.2.4-2.4-.6-2-1.8l.6-1.6 3.4-4.6.3-3.1 2.1 2.2c4.4.2 7.6 3.6 7.6 8.8 0 1.7-.4 3.4-.9 4.7zM6.6 19h10.8v2.4H6.6zM9 6.6a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8z"/></svg>',
  up: '<svg class="star" viewBox="0 0 24 24"><path d="M12 2 21 13h-5.5v9h-7v-9H3z"/></svg>',
  down: '<svg class="star" viewBox="0 0 24 24"><path d="M12 22 3 11h5.5V2h7v9H21z"/></svg>',
  cross: '<svg class="cross" viewBox="0 0 10 10"><path d="M1 1l8 8M9 1 1 9"/></svg>',
  dot: '<svg class="dot" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5"/></svg>',
  white: '<svg class="star pawn white" viewBox="0 0 24 24"><path d="M12 2.8a3.4 3.4 0 0 0-2 6.2L8.6 10.6h6.8L14 9a3.4 3.4 0 0 0-2-6.2zM9.6 12h4.8l1.1 5.8h-7zM6.6 19h10.8v2.4H6.6z"/></svg>',
  black: '<svg class="star pawn" viewBox="0 0 24 24"><path d="M12 2.8a3.4 3.4 0 0 0-2 6.2L8.6 10.6h6.8L14 9a3.4 3.4 0 0 0-2-6.2zM9.6 12h4.8l1.1 5.8h-7zM6.6 19h10.8v2.4H6.6z"/></svg>',
};
// What each mode places (Spin Class and Pawns depend on the square).
const GLYPH = { classic: 'king', knight: 'knight', queen: 'queen', rookie: 'rook' };

// ---------- Saved state ----------
// A first visit starts on Rook, the gentlest mode, and gets the tour.
const firstRun = store.get('prefs') === null && store.get('toured') === null;
let prefs = { mode: firstRun ? 'rookie' : 'classic', sizes: {}, levels: {}, autoCross: false, ...store.json('prefs', {}) };
prefs.levels ||= {};
if (!MODES[prefs.mode]) prefs.mode = 'classic';
let stats = store.json('stats', {}); // `${mode}:${n}:${level}` -> { solved, best, next }
let game = null; // { puzzle, level, index, marks, elapsed, solved, hints (stars a hint placed), hintCount }
let history = [];

const sizeFor = (mode) => (MODES[mode].sizes.includes(prefs.sizes[mode]) ? prefs.sizes[mode] : MODES[mode].defaultSize);
const levelFor = (mode) => (MODES[mode].levels.includes(prefs.levels[mode]) ? prefs.levels[mode] : MODES[mode].levels[0]);
const statKey = (mode, n, level) => `${mode}:${n}:${level}`;
const savePrefs = () => store.set('prefs', JSON.stringify(prefs));
const saveStats = () => store.set('stats', JSON.stringify(stats));
// The current game is saved whole (puzzle included, so it reopens instantly). Every puzzle
// you've opened also keeps its own small progress record, so you can flip back to it.
const progressKey = (mode, n, level, index) => `play:${statKey(mode, n, level)}:${index}`;
let restoring = false; // after a restore, keep this page from overwriting what was merged in
function saveGame() {
  if (!game || restoring) return true;
  syncTimer();
  const { mode, n } = game.puzzle;
  const { marks, elapsed, solved, hints, hintCount } = game;
  store.set(progressKey(mode, n, game.level, game.index), JSON.stringify({ marks: marks.join(''), elapsed, solved, hints, hintCount }));
  return store.set(`game:${statKey(mode, n, game.level)}`, JSON.stringify(game));
}

// ---------- Puzzle factory: a module worker, with the main thread as fallback ----------
let worker = null;
let requestId = 0;
const pending = new Map();
const built = new Map(); // seed key -> Promise<puzzle>
function getWorker() {
  if (worker !== null) return worker;
  try {
    worker = new Worker('./worker.js', { type: 'module' });
    worker.addEventListener('message', (e) => {
      const job = pending.get(e.data.id);
      if (!job) return;
      pending.delete(e.data.id);
      if (e.data.error) job.reject(new Error(e.data.error));
      else job.resolve(e.data.puzzle);
    });
    worker.addEventListener('error', () => {
      worker = false;
      for (const job of pending.values()) job.local();
      pending.clear();
    });
  } catch {
    worker = false;
  }
  return worker;
}
function buildPuzzle(mode, n, level, index) {
  const key = `${mode}:${n}:${level}:${index}`;
  if (built.has(key)) return built.get(key);
  const seed = hashSeed('v2', mode, n, level, index);
  const local = () => generate(mode, n, seed, { target: level });
  const w = getWorker();
  const job = w
    ? new Promise((resolve, reject) => {
      const id = ++requestId;
      pending.set(id, { resolve, reject, local: () => { try { resolve(local()); } catch (err) { reject(err); } } });
      w.postMessage({ id, mode, n, seed, target: level });
    })
    : new Promise((resolve) => setTimeout(resolve, 0)).then(local);
  built.set(key, job);
  job.catch(() => built.delete(key));
  return job;
}
function prefetch(mode, n, level, index) {
  buildPuzzle(mode, n, level, index).catch(() => {});
}

// Puzzle #index, with whatever progress was saved for it.
async function loadGame(mode, n, level, index) {
  const puzzle = await buildPuzzle(mode, n, level, index);
  const g = { puzzle, level, index, marks: new Array(n * n).fill(EMPTY), elapsed: 0, solved: false, hints: [], hintCount: 0 };
  const saved = store.json(progressKey(mode, n, level, index), null);
  if (saved && saved.marks?.length === n * n) {
    g.marks = [...saved.marks].map(Number);
    g.elapsed = saved.elapsed || 0;
    g.solved = !!saved.solved;
    g.hints = saved.hints || [];
    g.hintCount = saved.hintCount ?? g.hints.length;
  }
  return g;
}

let opening = 0;
let viewIndex = 0; // the puzzle number being shown or built
// With no index, reopens the puzzle you were on, or the one after it if that's solved.
async function openGame(mode, n, level, { index } = {}) {
  stopTimer();
  saveGame();
  const token = ++opening;
  prefs.mode = mode;
  prefs.sizes[mode] = n;
  prefs.levels[mode] = level;
  savePrefs();
  const key = statKey(mode, n, level);
  const s = stats[key] ||= { solved: 0, best: 0, next: 1 };
  let g = store.json(`game:${key}`, null);
  if (g && (g.puzzle?.mode !== mode || g.puzzle?.n !== n || g.marks?.length !== n * n)) g = null;
  if (g && !store.get(progressKey(mode, n, level, g.index))) {
    // Saved before per-puzzle progress existed: record it now so flipping back finds it.
    game = g;
    saveGame();
    game = null;
  }
  if (index === undefined) {
    const cur = s.cur ?? (g ? g.index : s.next);
    const curSolved = g?.index === cur ? g.solved : store.json(progressKey(mode, n, level, cur), null)?.solved;
    index = curSolved ? cur + 1 : cur;
  }
  index = Math.max(1, index);
  viewIndex = index;
  s.cur = index;
  s.next = Math.max(s.next, index + 1);
  saveStats();
  if (g?.index !== index) g = null;
  if (!g) {
    // Lock the old board while the new one is built.
    game = null;
    boardEl.classList.add('stale');
    for (const id of ['#undo-button', '#clear-button', '#hint-button']) $(id).disabled = true;
    renderChrome({ mode, n, level });
    const slow = setTimeout(() => {
      if (token !== opening) return;
      overlay.innerHTML = '<div class="card"><h2>Shuffling…</h2><p>Making sure there\'s exactly one answer.</p></div>';
      overlay.hidden = false;
    }, 150);
    try {
      g = await loadGame(mode, n, level, index);
    } catch {
      clearTimeout(slow);
      if (token !== opening) return;
      overlay.innerHTML = '<div class="card"><h2>That didn\'t shuffle.</h2><p>Try another size or level.</p></div>';
      overlay.hidden = false;
      return;
    }
    clearTimeout(slow);
    if (token !== opening) return;
  }
  game = g;
  history = [];
  saveGame();
  overlay.hidden = true;
  boardEl.classList.remove('stale');
  boardEl.classList.toggle('won', game.solved);
  renderChrome();
  buildBoard();
  paint();
  startTimer();
  prefetch(mode, n, level, index + 1);
}
function flip(step) {
  const mode = prefs.mode, n = sizeFor(mode), level = levelFor(mode);
  if (viewIndex + step < 1) return;
  openGame(mode, n, level, { index: viewIndex + step });
}

// ---------- Timer ----------
let runningSince = 0;
function syncTimer() {
  if (runningSince && game) {
    const now = performance.now();
    game.elapsed += now - runningSince;
    runningSince = now;
  }
}
function startTimer() { if (game && !game.solved && !document.hidden && overlay.hidden) runningSince = performance.now(); }
function stopTimer() { syncTimer(); runningSince = 0; }
const fmt = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60));
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
};
function tick() {
  syncTimer();
  if (game) timerEl.textContent = fmt(game.elapsed);
}
setInterval(tick, 500);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { stopTimer(); saveGame(); } else startTimer();
});
window.addEventListener('pagehide', saveGame);

// ---------- Chrome: modes, sizes, rule ----------
function renderChrome(view = { mode: game.puzzle.mode, n: game.puzzle.n, level: game.level }) {
  const { mode, n, level } = view;
  const modesEl = $('#modes');
  modesEl.replaceChildren(...MODE_ORDER.map((m) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = MODES[m].name;
    b.setAttribute('aria-pressed', String(m === mode));
    b.addEventListener('click', () => { if (m !== prefs.mode) openGame(m, sizeFor(m), levelFor(m)); });
    return b;
  }));
  modesEl.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const sizesEl = $('#sizes');
  sizesEl.replaceChildren(...MODES[mode].sizes.map((size) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = `${size}×${size}`;
    b.setAttribute('aria-pressed', String(size === n));
    b.addEventListener('click', () => { if (size !== n) openGame(mode, size, level); });
    return b;
  }));
  const levelsEl = $('#levels');
  levelsEl.replaceChildren(...MODES[mode].levels.map((lv) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = lv;
    b.setAttribute('aria-pressed', String(lv === level));
    b.addEventListener('click', () => { if (lv !== level) openGame(mode, n, lv); });
    return b;
  }));
  activeHint = null;
  renderRule();
  const current = game && game.puzzle.mode === mode && game.puzzle.n === n && game.level === level;
  const idEl = $('#puzzle-id');
  idEl.textContent = `#${current ? game.index : viewIndex}`;
  idEl.classList.toggle('done', !!(current && game.solved));
  idEl.title = current && game.solved ? 'Solved' : '';
  $('#prev-button').disabled = (current ? game.index : viewIndex) <= 1;
  timerEl.textContent = fmt(current ? game.elapsed : 0);
}

// ---------- Board ----------
let cells = [];
function buildBoard() {
  const { n, regions, mode } = game.puzzle;
  boardEl.style.setProperty('--n', n);
  boardEl.setAttribute('aria-label', `${MODES[mode].name} puzzle, ${n} by ${n}`);
  linesEl.setAttribute('viewBox', `0 0 ${n} ${n}`);
  const wall = 'var(--wall)';
  const w = n >= 9 ? 2 : 2.5;
  cells = [];
  const frag = document.createDocumentFragment();
  for (let i = 0; i < n * n; i++) {
    const r = Math.floor(i / n), c = i % n;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'cell';
    el.dataset.i = i;
    el.tabIndex = i === 0 ? 0 : -1;
    el.style.setProperty('--rc', `var(--r${regions[i] % 10})`);
    const walls = [];
    if (r > 0 && regions[i - n] !== regions[i]) walls.push(`inset 0 ${w}px 0 ${wall}`);
    if (r < n - 1 && regions[i + n] !== regions[i]) walls.push(`inset 0 -${w}px 0 ${wall}`);
    if (c > 0 && regions[i - 1] !== regions[i]) walls.push(`inset ${w}px 0 0 ${wall}`);
    if (c < n - 1 && regions[i + 1] !== regions[i]) walls.push(`inset -${w}px 0 0 ${wall}`);
    if (walls.length) el.style.setProperty('--walls', walls.join(', '));
    if ((MODES[mode].spin && spinOf(n, i) === 'down') || (MODES[mode].ranks && pawnOf(n, i) === 'black')) el.classList.add('down');
    cells.push(el);
    frag.append(el);
  }
  boardEl.replaceChildren(frag);
}

function starsOf(marks) {
  const out = [];
  marks.forEach((m, i) => { if (m === STAR) out.push(i); });
  return out;
}

function paint(popCell = -1) {
  const p = game.puzzle;
  if (activeHint && activeHint.sig !== game.marks.join('')) { activeHint = null; renderRule(); }
  const focus = new Set(activeHint?.focus || []);
  const out = new Set(activeHint?.eliminate || []);
  const place = activeHint?.place ?? -1;
  const { n, mode } = p;
  const stars = starsOf(game.marks);
  const result = check(p, stars);
  const dotted = new Set();
  if (prefs.autoCross) for (const s of stars) for (const x of excludedBy(p, s)) dotted.add(x);
  const spin = !!MODES[mode].spin;
  const ranks = !!MODES[mode].ranks;
  const glyph = (i) => (spin ? spinOf(n, i) : ranks ? pawnOf(n, i) : GLYPH[mode]);
  for (let i = 0; i < n * n; i++) {
    const el = cells[i];
    const m = game.marks[i];
    const state = m === STAR ? 'star' : m === CROSS ? 'cross' : dotted.has(i) ? 'dot' : 'empty';
    if (el.dataset.state !== state) {
      el.dataset.state = state;
      el.innerHTML = state === 'star' ? SVG[glyph(i)] : state === 'cross' ? SVG.cross : state === 'dot' ? SVG.dot : '';
    }
    el.classList.toggle('bad', result.bad.has(i));
    el.classList.toggle('hinted', m === STAR && game.hints.includes(i));
    el.classList.toggle('pop', i === popCell);
    el.classList.toggle('focus', focus.has(i));
    el.classList.toggle('target-x', out.has(i));
    el.classList.toggle('target-star', i === place);
    const r = Math.floor(i / n) + 1, c = (i % n) + 1;
    const what = state === 'star' ? (spin ? `spin ${spinOf(n, i)} particle` : ranks ? `${pawnOf(n, i)} pawn` : MODES[mode].one) : state === 'cross' ? 'crossed out' : 'empty';
    el.setAttribute('aria-label', `Row ${r}, column ${c}, ${what}${result.bad.has(i) ? ', conflict' : ''}`);
  }
  // Attack lines make knight and long-diagonal clashes visible.
  linesEl.innerHTML = result.pairs.map(([a, b]) => {
    const x1 = (a % n) + 0.5, y1 = Math.floor(a / n) + 0.5, x2 = (b % n) + 0.5, y2 = Math.floor(b / n) + 0.5;
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  }).join('');
  const need = spin ? 2 * n : n;
  $('#count').innerHTML = `${cap(MODES[mode].many)} <b>${stars.length}/${need}</b>`;
  $('#undo-button').disabled = !history.length || game.solved;
  $('#clear-button').disabled = game.solved || game.marks.every((x) => x === EMPTY);
  const hintButton = $('#hint-button');
  hintButton.disabled = game.solved;
  hintButton.hidden = game.solved;
  $('#share-button').hidden = !game.solved;
  hintButton.textContent = activeHint ? 'Do it' : 'Hint';
  hintButton.classList.toggle('chip-go', !!activeHint);
  if (result.solved && !game.solved) win();
}

function commit(before) {
  if (before.some((m, i) => m !== game.marks[i])) {
    history.push(before);
    if (history.length > 300) history.shift();
    saveGame();
  }
}

function cycle(i) {
  if (!game || game.solved) return;
  const before = game.marks.slice();
  game.marks[i] = (game.marks[i] + 1) % 3;
  if (game.marks[i] !== STAR) game.hints = game.hints.filter((h) => h !== i);
  commit(before);
  paint(game.marks[i] === STAR ? i : -1);
}

// ---------- Input: tap cycles, drag paints crosses ----------
let drag = null;
const cellAt = (x, y) => {
  const el = document.elementFromPoint(x, y)?.closest?.('.cell');
  return el && boardEl.contains(el) ? Number(el.dataset.i) : -1;
};
const LONG_PRESS_MS = 420;
function showPreview(i) {
  cells[i].classList.add('preview-src');
  for (const x of excludedBy(game.puzzle, i)) cells[x].classList.add('preview');
}
function clearPreview() {
  for (const el of boardEl.querySelectorAll('.preview, .preview-src')) el.classList.remove('preview', 'preview-src');
}
boardEl.addEventListener('pointerdown', (e) => {
  if (!game || game.solved || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const i = cellAt(e.clientX, e.clientY);
  if (i < 0) return;
  e.preventDefault();
  boardEl.setPointerCapture(e.pointerId);
  drag = { id: e.pointerId, start: i, last: i, moved: false, paint: null, preview: false, before: game.marks.slice() };
  // Hold still to see which squares a star here would rule out.
  drag.timer = setTimeout(() => {
    if (!drag || drag.moved) return;
    drag.preview = true;
    showPreview(i);
  }, LONG_PRESS_MS);
});
boardEl.addEventListener('contextmenu', (e) => e.preventDefault());
boardEl.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id || drag.preview) return;
  const i = cellAt(e.clientX, e.clientY);
  if (i < 0 || i === drag.last) return;
  if (!drag.moved) {
    drag.moved = true;
    clearTimeout(drag.timer);
    const s = game.marks[drag.start];
    drag.paint = s === EMPTY ? CROSS : s === CROSS ? EMPTY : null;
    apply(drag.start);
  }
  apply(i);
  drag.last = i;
  function apply(j) {
    if (drag.paint === CROSS && game.marks[j] === EMPTY) game.marks[j] = CROSS;
    else if (drag.paint === EMPTY && game.marks[j] === CROSS) game.marks[j] = EMPTY;
  }
  paint();
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  clearTimeout(d.timer);
  if (d.preview) { clearPreview(); return; }
  if (e.type === 'pointercancel') { game.marks = d.before; paint(); return; }
  if (d.moved) { commit(d.before); paint(); } else cycle(d.start);
}
boardEl.addEventListener('pointerup', endDrag);
boardEl.addEventListener('pointercancel', endDrag);
boardEl.addEventListener('click', (e) => {
  // Keyboard activation (Enter/Space) arrives as a click with no pointer.
  if (e.detail === 0) {
    const i = Number(e.target.closest('.cell')?.dataset.i);
    if (Number.isInteger(i)) cycle(i);
  }
});
boardEl.addEventListener('keydown', (e) => {
  const i = Number(e.target.closest('.cell')?.dataset.i);
  if (!Number.isInteger(i)) return;
  const n = game.puzzle.n;
  const moves = { ArrowUp: -n, ArrowDown: n, ArrowLeft: -1, ArrowRight: 1 };
  if (!(e.key in moves)) return;
  e.preventDefault();
  let j = i + moves[e.key];
  if ((e.key === 'ArrowLeft' && i % n === 0) || (e.key === 'ArrowRight' && i % n === n - 1) || j < 0 || j >= n * n) j = i;
  cells[i].tabIndex = -1;
  cells[j].tabIndex = 0;
  cells[j].focus();
});
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !menuDialog.open) { e.preventDefault(); undo(); }
});

// ---------- Actions ----------
function undo() {
  if (!game || !history.length || game.solved) return;
  game.marks = history.pop();
  game.hints = game.hints.filter((h) => game.marks[h] === STAR);
  saveGame();
  paint();
}
$('#undo-button').addEventListener('click', undo);
$('#clear-button').addEventListener('click', () => {
  if (!game || game.solved) return;
  const before = game.marks.slice();
  game.marks.fill(EMPTY);
  game.hints = [];
  commit(before);
  paint();
});
// ---------- Hints: explain the next deduction, then offer to do it ----------
let activeHint = null; // { text, focus, place, eliminate, apply(), sig }
const where = (i) => `row ${Math.floor(i / game.puzzle.n) + 1}, column ${(i % game.puzzle.n) + 1}`;

function findHint() {
  const p = game.puzzle;
  const word = MODES[p.mode];
  const sol = new Set(p.solution);
  const stars = starsOf(game.marks);
  const crosses = [];
  game.marks.forEach((m, i) => { if (m === CROSS) crosses.push(i); });
  const wrongStars = stars.filter((s) => !sol.has(s));
  if (check(p, stars).bad.size) {
    return {
      text: `Some of your ${word.many} clash (shown in red). The hint takes away the ones that don't belong.`,
      focus: wrongStars, eliminate: wrongStars,
      apply: () => { for (const s of wrongStars) game.marks[s] = CROSS; },
    };
  }
  if (wrongStars.length) {
    const s = wrongStars[0];
    return {
      text: `The ${word.one} at ${where(s)} isn't part of the answer, so it's in the way of the right ones.`,
      focus: [s], eliminate: [s],
      apply: () => { game.marks[s] = CROSS; },
    };
  }
  const wrongCross = crosses.find((x) => sol.has(x));
  if (wrongCross !== undefined) {
    return {
      text: `The cross at ${where(wrongCross)} is covering a square the answer needs.`,
      focus: [wrongCross],
      apply: () => { game.marks[wrongCross] = EMPTY; },
    };
  }
  if (!prefs.autoCross) {
    for (const s of stars) {
      const more = excludedBy(p, s).filter((x) => game.marks[x] === EMPTY);
      if (more.length) {
        return {
          text: `Your ${word.one} at ${where(s)} already rules out the red square${more.length === 1 ? '' : 's'}.`,
          focus: [s], eliminate: more,
          apply: () => { for (const x of more) game.marks[x] = CROSS; },
        };
      }
    }
  }
  const move = nextDeduction(p, stars, crosses);
  if (move) {
    return {
      text: move.text,
      focus: move.focus, place: move.place, eliminate: move.eliminate,
      apply: () => {
        if (move.place != null) {
          game.marks[move.place] = STAR;
          game.hints.push(move.place);
          // Save a round trip: cross what the new star rules out (auto-cross shows dots instead).
          if (!prefs.autoCross) for (const x of excludedBy(p, move.place)) if (game.marks[x] === EMPTY) game.marks[x] = CROSS;
        }
        for (const x of move.eliminate || []) if (game.marks[x] === EMPTY) game.marks[x] = CROSS;
      },
    };
  }
  // Shouldn't happen: every board is solvable by deduction. Reveal a star instead.
  const missing = p.solution.filter((i) => game.marks[i] !== STAR);
  if (!missing.length) return null;
  const t = missing[0];
  return {
    text: `Here's a ${word.one} that belongs to the answer.`, focus: [], place: t,
    apply: () => { game.marks[t] = STAR; game.hints.push(t); },
  };
}

function renderRule() {
  const rule = $('#rule');
  if (activeHint) {
    rule.innerHTML = '';
    const b = document.createElement('b');
    b.textContent = 'Hint. ';
    rule.append(b, activeHint.text);
    rule.classList.add('hinting');
  } else {
    const info = MODES[prefs.mode];
    rule.innerHTML = `${info.piece ? `<b>${info.piece}.</b> ` : ''}${info.rules.join(' ')}`;
    rule.classList.remove('hinting');
  }
}
function clearHint() {
  if (!activeHint) return;
  activeHint = null;
  renderRule();
}
$('#hint-button').addEventListener('click', () => {
  if (!game || game.solved) return;
  if (activeHint) {
    // Second tap: do it.
    const before = game.marks.slice();
    const h = activeHint;
    activeHint = null;
    h.apply();
    commit(before);
    renderRule();
    paint(h.place ?? -1);
    return;
  }
  const h = findHint();
  if (!h) return;
  game.hintCount = (game.hintCount || 0) + 1;
  saveGame();
  activeHint = { ...h, sig: game.marks.join('') };
  renderRule();
  paint();
});

function win() {
  stopTimer();
  game.solved = true;
  const p = game.puzzle;
  const s = stats[statKey(p.mode, p.n, game.level)] ||= { solved: 0, best: 0, next: game.index + 1 };
  renderChrome();
  s.solved++;
  const used = game.hintCount ?? game.hints.length;
  const clean = used === 0;
  const record = clean && (!s.best || game.elapsed < s.best);
  if (record) s.best = game.elapsed;
  saveStats();
  saveGame();
  boardEl.classList.add('won');
  paint();
  const line = !clean ? `With ${used} hint${used === 1 ? '' : 's'}.` : record ? (s.solved > 1 ? 'New best.' : 'First one down.') : `Best ${fmt(s.best)}.`;
  setTimeout(() => {
    overlay.innerHTML = `<div class="card" role="dialog" aria-labelledby="win-title">
      <h2 id="win-title">Mutually exclusive.</h2>
      <p class="big">${fmt(game.elapsed)}</p>
      <p>${line} ${s.solved} solved at ${MODES[p.mode].name} ${p.n}×${p.n}, ${game.level.toLowerCase()}.</p>
      <div class="card-buttons">
        <button type="button" class="chip" id="share-win-button">Share</button>
        <button type="button" class="chip chip-go" id="next-button">Next puzzle</button>
      </div>
    </div>`;
    overlay.hidden = false;
    $('#share-win-button').addEventListener('click', (e) => sharePuzzle(e.currentTarget));
    $('#next-button').addEventListener('click', () => openGame(p.mode, p.n, game.level, { index: game.index + 1 }));
    $('#next-button').focus();
  }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 650);
}

// ---------- Sharing ----------
// Links name a puzzle by mode, size, level and number: ?p=king-7-medium-5.
const SLUG = { rookie: 'rook', classic: 'king', knight: 'knight', queen: 'queen', pawns: 'pawns', spin: 'spin' };
const appUrl = () => new URL('./', document.baseURI).href;
const puzzleUrl = (mode, n, level, index) => `${appUrl()}?p=${SLUG[mode]}-${n}-${level.toLowerCase()}-${index}`;
function linkedPuzzle() {
  const m = /^([a-z]+)-(\d+)-(easy|medium|hard)-(\d+)$/.exec(new URLSearchParams(location.search).get('p') || '');
  if (!m) return null;
  const mode = Object.keys(SLUG).find((k) => SLUG[k] === m[1]);
  const n = Number(m[2]), level = cap(m[3]), index = Number(m[4]);
  if (!mode || !MODES[mode].sizes.includes(n) || !MODES[mode].levels.includes(level) || index < 1) return null;
  return { mode, n, level, index };
}
// The link goes inside the text rather than in share()'s url field: many share targets
// (Copy, Messages on macOS) keep only the url when both are given, dropping the result.
async function share(text, url, button) {
  const all = `${text}\n${url}`;
  if (navigator.share) {
    try { await navigator.share({ text: all }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  let ok = false;
  try { await navigator.clipboard.writeText(all); ok = true; } catch {
    const area = Object.assign(document.createElement('textarea'), { value: all });
    document.body.append(area);
    area.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    area.remove();
  }
  if (button) {
    const label = button.textContent;
    button.textContent = ok ? 'Copied' : 'Couldn\'t copy';
    setTimeout(() => { button.textContent = label; }, 1600);
  }
}
function sharePuzzle(button) {
  if (!game?.solved) return;
  const { mode, n } = game.puzzle;
  const used = game.hintCount ?? game.hints.length;
  const how = used ? `with ${used} hint${used === 1 ? '' : 's'}` : 'with no hints';
  const text = `Mutually Exclusive: ${MODES[mode].name} ${n}×${n} ${game.level} #${game.index}\nSolved in ${fmt(game.elapsed)} ${how}. Your turn:`;
  share(text, puzzleUrl(mode, n, game.level, game.index), button);
}
// Solved counts come from stats (all time). Times come from per-puzzle saves, which only
// exist for puzzles played since release 1.3.1.
const TIME_BUCKETS = [[60e3, '<1m'], [180e3, '1–3m'], [600e3, '3–10m'], [Infinity, '10m+']];
function solvedTimes() {
  const times = [];
  const prefix = `${KEY}play:`;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(prefix)) continue;
      const g = JSON.parse(localStorage.getItem(k));
      if (g?.solved && g.elapsed > 0) times.push(g.elapsed);
    }
  } catch { /* storage unavailable */ }
  return times;
}
function statsText() {
  const perMode = [];
  let total = 0;
  for (const m of MODE_ORDER) {
    let count = 0;
    for (const key of Object.keys(stats)) if (key.startsWith(`${m}:`)) count += stats[key].solved || 0;
    if (count) perMode.push(`${MODES[m].name} ${count}`);
    total += count;
  }
  if (!total) return null;
  const lines = ['Mutually Exclusive', `${total} puzzle${total === 1 ? '' : 's'} solved`, perMode.join(' · ')];
  const times = solvedTimes();
  if (times.length) {
    const counts = TIME_BUCKETS.map(([max], i) => times.filter((t) => t < max && (i === 0 || t >= TIME_BUCKETS[i - 1][0])).length);
    const top = Math.max(...counts);
    const bars = counts.map((c) => (c ? '▁▂▃▄▅▆▇█'[Math.round((c / top) * 7)] : ' ')).join('');
    const sorted = times.slice().sort((a, b) => a - b);
    lines.push(`Times ${bars}  median ${fmt(sorted[Math.floor(sorted.length / 2)])}`);
    lines.push(TIME_BUCKETS.map(([, label], i) => `${label} ${counts[i]}`).join(' · '));
  }
  return lines.join('\n');
}

// ---------- Backup ----------
const backupStatus = (text) => { $('#backup-status').textContent = text; };
async function backupCode() {
  saveGame();
  saveStats();
  return encode(collect(KEY));
}
async function exportFile() {
  try {
    const code = await backupCode();
    const name = `mutually-exclusive-backup-${new Date().toISOString().slice(0, 10)}.txt`;
    const file = new File([code], name, { type: 'text/plain' });
    // Phones get the share sheet (Save to Files, AirDrop); computers get a download.
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); backupStatus('Backup ready.'); } catch (err) { if (err.name !== 'AbortError') throw err; }
      return;
    }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    backupStatus(`Saved ${name}.`);
  } catch {
    backupStatus('Couldn\'t make the file. Try Copy backup code instead.');
  }
}
async function exportCopy() {
  const code = await backupCode();
  try {
    await navigator.clipboard.writeText(code);
    backupStatus('Backup code copied. Paste it into the game on the other device.');
  } catch {
    // No clipboard access: show the code so it can be copied by hand.
    $('#import-paste').hidden = false;
    $('#import-code').value = code;
    $('#import-code').select();
    backupStatus('Copy the code above, then paste it into the game on the other device.');
  }
}
async function restore(code) {
  try {
    const data = await decode(code);
    restoring = true;
    stopTimer();
    const solved = merge(KEY, data);
    backupStatus(`Restored${solved ? ` ${solved} solved puzzle${solved === 1 ? '' : 's'}` : ''}. Reloading…`);
    setTimeout(() => location.reload(), 900);
  } catch (err) {
    restoring = false;
    backupStatus(err?.message?.startsWith('That') || err?.message?.startsWith('This') ? err.message : 'That backup couldn\'t be read.');
  }
}
$('#export-file-button').addEventListener('click', exportFile);
$('#export-copy-button').addEventListener('click', exportCopy);
$('#import-file-button').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) restore(await file.text());
});
$('#import-paste-button').addEventListener('click', () => {
  $('#import-paste').hidden = false;
  $('#import-code').value = '';
  $('#import-code').focus();
});
$('#import-go-button').addEventListener('click', () => restore($('#import-code').value));

// ---------- Menu ----------
function renderMenu() {
  backupStatus('');
  $('#import-paste').hidden = true;
  $('#mode-rules').innerHTML = MODE_ORDER.map((m) => {
    const info = MODES[m];
    return `<h4>${info.name}${info.piece ? ` <span class="fine">(${info.piece})</span>` : ''}</h4><ul>${info.rules.map((r) => `<li>${r}</li>`).join('')}</ul>`;
  }).join('');
  const rows = [];
  for (const m of MODE_ORDER) {
    for (const n of MODES[m].sizes) {
      for (const lv of LEVELS) {
        const s = stats[statKey(m, n, lv)];
        if (s?.solved) rows.push(`<tr><td>${MODES[m].name} ${n}×${n} ${lv}</td><td>${s.solved}</td><td>${s.best ? fmt(s.best) : '–'}</td></tr>`);
      }
    }
  }
  $('#share-stats-button').hidden = !rows.length;
  $('#stats-table').innerHTML = rows.length ? `<tr><th>Mode</th><th>Solved</th><th>Best</th></tr>${rows.join('')}` : '<tr><td class="fine">Nothing yet. Go place some stars.</td></tr>';
  $('#auto-cross').checked = !!prefs.autoCross;
  const theme = store.get('theme') || 'auto';
  for (const b of document.querySelectorAll('[data-theme-choice]')) b.setAttribute('aria-pressed', String(b.dataset.themeChoice === theme));
}
$('#menu-button').addEventListener('click', () => { renderMenu(); menuDialog.showModal(); });
$('#auto-cross').addEventListener('change', (e) => { prefs.autoCross = e.target.checked; savePrefs(); paint(); });
$('#prev-button').addEventListener('click', () => flip(-1));
$('#share-button').addEventListener('click', (e) => sharePuzzle(e.currentTarget));
$('#share-stats-button').addEventListener('click', (e) => { const text = statsText(); if (text) share(text, appUrl(), e.currentTarget); });
$('#next-puzzle-button').addEventListener('click', () => flip(1));
for (const b of document.querySelectorAll('[data-theme-choice]')) {
  b.addEventListener('click', () => {
    const t = b.dataset.themeChoice;
    store.set('theme', t);
    if (t === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.querySelector('meta[name="theme-color"]').content = dark ? '#131417' : '#ECEDF0';
    renderMenu();
  });
}
$('#release-id').textContent = RELEASE;

// ---------- Install: always visible in the browser, hidden once installed ----------
const standalone = matchMedia('(display-mode: standalone)');
const installButton = $('#install-button');
let installPrompt = null;
function updateInstallButton() { installButton.hidden = standalone.matches || navigator.standalone === true; }
updateInstallButton();
standalone.addEventListener('change', updateInstallButton);
window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installPrompt = event; });
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  installButton.hidden = true;
  if (installDialog.open) installDialog.close();
});
installButton.addEventListener('click', async () => {
  if (installPrompt) {
    const prompt = installPrompt;
    installPrompt = null;
    try { await prompt.prompt(); await prompt.userChoice; return; } catch { /* Fall back to instructions. */ }
  }
  installDialog.showModal();
});

// ---------- Start ----------
function tour() {
  if (menuDialog.open) menuDialog.close();
  stopTimer();
  startTour({ onEnd: () => { store.set('toured', '1'); startTimer(); } });
}
$('#tour-button').addEventListener('click', tour);
// A shared link opens that exact puzzle, then the address goes back to plain.
const linked = linkedPuzzle();
if (location.search) window.history.replaceState(null, '', location.pathname + location.hash);
const start = linked
  ? openGame(linked.mode, linked.n, linked.level, { index: linked.index })
  : openGame(prefs.mode, sizeFor(prefs.mode), levelFor(prefs.mode));
start.then(() => { if (firstRun && game) tour(); });
setupUpdates({ beforeReload: saveGame });
