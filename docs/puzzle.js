// The rules, pure and deterministic, no DOM. A puzzle is plain JSON:
// { mode, n, seed, regions: number[] (region index per cell, row-major), solution: number[] (star cells) }.
//
// Every mode is "exactly one star per unit" plus a pairwise attack rule:
// - units are rows, columns and regions (Spin Class splits each unit by spin, so it needs
//   one spin-up star and one spin-down star per row, column and region);
// - the attack rule is the mode's chess piece (rows and columns already cover the rook).

export const MODES = {
  rookie: {
    name: 'Rookie', piece: 'Rook', sizes: [5, 6], defaultSize: 5, levels: ['Easy'],
    rules: ['One star in every row, column and region.', 'That\'s it. Stars may touch.'],
  },
  classic: {
    name: 'Classic', piece: 'King', sizes: [6, 7, 8, 9], defaultSize: 7, levels: ['Easy', 'Medium', 'Hard'],
    rules: ['One star in every row, column and region.', 'Stars can\'t touch, not even at the corners.'],
  },
  knight: {
    name: 'Knight Shift', piece: 'Knight', sizes: [6, 7, 8], defaultSize: 7, levels: ['Easy', 'Medium', 'Hard'],
    rules: ['One star in every row, column and region.', 'No two stars a knight\'s move apart (an L: two one way, one across). Touching is fine.'],
  },
  queen: {
    name: 'Royal Pain', piece: 'Queen', sizes: [8, 9], defaultSize: 8, levels: ['Medium', 'Hard'],
    rules: ['One star in every row, column and region.', 'No two stars on the same diagonal, however far apart.'],
  },
  spin: {
    name: 'Spin Class', piece: 'Fermion', sizes: [8, 10], defaultSize: 8, spin: true, levels: ['Easy', 'Medium', 'Hard'],
    rules: [
      'Squares alternate spin up and spin down.',
      'Every row, column and region gets one up star and one down star.',
      'Two stars with the same spin can\'t touch. Opposite spins can.',
    ],
  },
  elbow: {
    name: 'Elbow Room', piece: 'King + Knight', sizes: [7, 8, 9, 10], defaultSize: 8, levels: ['Easy', 'Medium', 'Hard'],
    rules: ['One star in every row, column and region.', 'Stars can\'t touch, not even at the corners, and can\'t be a knight\'s move apart either.'],
  },
  pawns: {
    name: 'Pawn Shop', piece: 'Pawns', sizes: [6, 7, 8], defaultSize: 7, levels: ['Easy', 'Medium', 'Hard'], ranks: true,
    rules: [
      'One star in every row, column and region.',
      'Pawns attack one square diagonally forward: white (plain rows) up, black (shaded rows) down.',
    ],
  },
};
export const MODE_ORDER = ['classic', 'knight', 'queen', 'elbow', 'spin', 'pawns', 'rookie'];

// ---------- RNG (mulberry32), seeded so puzzles are reproducible ----------
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashSeed(...parts) {
  let h = 2166136261;
  for (const ch of parts.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}
function shuffle(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------- Geometry ----------
export const pawnOf = (n, cell) => (Math.floor(cell / n) % 2 === 0 ? 'white' : 'black');
export const spinOf = (n, cell) => ((Math.floor(cell / n) + (cell % n)) % 2 === 0 ? 'up' : 'down');

export function attacks(mode, n, a, b) {
  const dr = Math.abs(Math.floor(a / n) - Math.floor(b / n));
  const dc = Math.abs((a % n) - (b % n));
  if (a === b) return false;
  switch (mode) {
    case 'classic': return dr <= 1 && dc <= 1;
    case 'knight': return (dr === 1 && dc === 2) || (dr === 2 && dc === 1);
    case 'elbow': return (dr <= 1 && dc <= 1) || (dr === 1 && dc === 2) || (dr === 2 && dc === 1);
    case 'queen': return dr === dc;
    case 'spin': return dr === 1 && dc === 1; // diagonal neighbours always share a spin
    case 'pawns': {
      // Even rows hold white pawns (attack up), odd rows black (attack down). Diagonal
      // neighbours clash unless the upper one is white, since then both face away.
      if (dr !== 1 || dc !== 1) return false;
      return Math.min(Math.floor(a / n), Math.floor(b / n)) % 2 === 1;
    }
    default: return false;
  }
}

// Units each need exactly one star. With regions = null, only rows and columns (for planting).
function buildModel(mode, n, regions) {
  const spin = !!MODES[mode].spin;
  const keyToUnit = new Map();
  const unitCells = [];
  const unitKeys = [];
  const unitsOf = [];
  const add = (key, cell) => {
    let u = keyToUnit.get(key);
    if (u === undefined) { u = unitCells.length; keyToUnit.set(key, u); unitCells.push([]); unitKeys.push(key); }
    unitCells[u].push(cell);
    return u;
  };
  for (let cell = 0; cell < n * n; cell++) {
    const r = Math.floor(cell / n), c = cell % n;
    const s = spin ? (r + c) % 2 : 0;
    const us = [add(`r${r}s${s}`, cell), add(`c${c}s${s}`, cell)];
    if (regions) us.push(add(`g${regions[cell]}s${s}`, cell));
    unitsOf.push(us);
  }
  const att = [];
  for (let a = 0; a < n * n; a++) {
    att.push([]);
    for (let b = 0; b < n * n; b++) if (attacks(mode, n, a, b)) att[a].push(b);
  }
  return { n, cells: n * n, unitCells, unitsOf, att, unitKeys };
}

// Depth-first search over the most constrained unit. Calls onSolution(stars) and stops
// once `cap` solutions are found. Returns the number found (at most cap).
function search(model, { cap = 2, rand = null, onSolution = null, budget = Infinity } = {}) {
  const { cells, unitCells, unitsOf, att } = model;
  const U = unitCells.length;
  const alive = new Uint8Array(cells).fill(1);
  const cnt = Int32Array.from(unitCells, (a) => a.length);
  const done = new Uint8Array(U);
  const stack = [];
  const chosen = [];
  let found = 0;
  let nodes = 0;
  const kill = (x) => {
    if (!alive[x]) return;
    alive[x] = 0;
    stack.push(x);
    for (const u of unitsOf[x]) cnt[u]--;
  };
  const undo = (mark) => {
    while (stack.length > mark) {
      const x = stack.pop();
      alive[x] = 1;
      for (const u of unitsOf[x]) cnt[u]++;
    }
  };
  const rec = () => {
    if (++nodes > budget) throw new Error('budget');
    let best = -1, bc = Infinity;
    for (let u = 0; u < U; u++) {
      if (!done[u] && cnt[u] < bc) { bc = cnt[u]; best = u; if (bc === 0) return false; }
    }
    if (best < 0) {
      found++;
      if (onSolution) onSolution(chosen.slice());
      return found >= cap;
    }
    const cand = unitCells[best].filter((x) => alive[x]);
    if (rand) shuffle(cand, rand);
    const outer = stack.length;
    for (const c of cand) {
      if (!alive[c]) continue;
      const mark = stack.length;
      chosen.push(c);
      for (const u of unitsOf[c]) done[u] = 1;
      for (const u of unitsOf[c]) for (const x of unitCells[u]) kill(x);
      for (const x of att[c]) kill(x);
      if (rec()) return true;
      undo(mark);
      for (const u of unitsOf[c]) done[u] = 0;
      chosen.pop();
      kill(c); // later siblings can't use it either
    }
    undo(outer);
    return false;
  };
  rec();
  return found;
}

export function countSolutions(p, cap = 2) {
  return search(buildModel(p.mode, p.n, p.regions), { cap });
}
export function solutions(p, cap = 2) {
  const out = [];
  search(buildModel(p.mode, p.n, p.regions), { cap, onSolution: (s) => out.push(s.sort((a, b) => a - b)) });
  return out;
}


// ---------- Deduction solver ----------
// Solves the way a person would, and reports the hardest step it needed:
// 1 last spot: a row, column or region has one square left.
// 2 shadow: every square left in some unit rules out the same square.
// 3 squeeze: two units fit inside two others, so those take their stars from them.
// 4 big squeeze: the same with three or four units.
// 5 what-if: a star on a square would leave some unit with no room.
// Boards it can't finish need guessing, and the generator throws them away.
export const DIFFICULTY = [null, 'Easy', 'Easy', 'Medium', 'Medium', 'Hard'];

function logicModel(p) {
  const m = buildModel(p.mode, p.n, p.regions);
  const excl = [];
  for (let c = 0; c < m.cells; c++) {
    const set = new Set(m.att[c]);
    for (const u of m.unitsOf[c]) for (const x of m.unitCells[u]) set.add(x);
    set.delete(c);
    excl.push([...set]);
  }
  // Families partition the squares of one spin: rows, columns, regions (index into unitsOf).
  const spinOfUnit = m.unitKeys.map((k) => k.slice(k.indexOf('s')));
  const kindOfUnit = m.unitKeys.map((k) => ({ r: 0, c: 1, g: 2 })[k[0]]);
  return { ...m, excl, spinOfUnit, kindOfUnit };
}

const REGION_NAMES = ['coral', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'tan', 'grey', 'orange'];
const cap = (t) => t[0].toUpperCase() + t.slice(1);
const listOf = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
// Several units of one kind: "rows 2 and 3", "the pink and blue regions".
function groupLabel(L, mode, units) {
  if (units.length === 1) return unitLabel(L, mode, units[0]);
  const keys = units.map((u) => L.unitKeys[u]);
  const idx = keys.map((k) => parseInt(k.slice(1), 10)).sort((a, b) => a - b);
  const kind = keys[0][0];
  const base = kind === 'r' ? `rows ${listOf(idx.map((i) => i + 1))}`
    : kind === 'c' ? `columns ${listOf(idx.map((i) => i + 1))}`
      : `the ${listOf(idx.map((i) => REGION_NAMES[i % 10]))} regions`;
  return MODES[mode].spin ? `${base} (spin ${keys[0].endsWith('s0') ? 'up' : 'down'})` : base;
}
function unitLabel(L, mode, u) {
  const key = L.unitKeys[u];
  const idx = parseInt(key.slice(1), 10);
  const base = key[0] === 'r' ? `row ${idx + 1}` : key[0] === 'c' ? `column ${idx + 1}` : `the ${REGION_NAMES[idx % 10]} region`;
  return MODES[mode].spin ? `${base} (spin ${key.endsWith('s0') ? 'up' : 'down'})` : base;
}

const newState = (L) => ({ alive: new Uint8Array(L.cells).fill(1), done: new Uint8Array(L.unitCells.length), stars: [] });
const cloneState = (st) => ({ alive: st.alive.slice(), done: st.done.slice(), stars: st.stars.slice() });
const cands = (L, st, u) => L.unitCells[u].filter((x) => st.alive[x]);

function placeStar(L, st, c) {
  st.stars.push(c);
  st.alive[c] = 0;
  for (const u of L.unitsOf[c]) st.done[u] = 1;
  for (const x of L.excl[c]) st.alive[x] = 0;
}
function brokenUnit(L, st) {
  for (let u = 0; u < L.unitCells.length; u++) if (!st.done[u] && !L.unitCells[u].some((x) => st.alive[x])) return u;
  return -1;
}
function applyMove(L, st, move) {
  if (move.place != null) placeStar(L, st, move.place);
  for (const x of move.eliminate || []) st.alive[x] = 0;
}

// Each finder returns a move: { level, text, focus: cells that explain it, place?: cell, eliminate?: cells }.
function findSingle(L, st, mode) {
  for (let u = 0; u < L.unitCells.length; u++) {
    if (st.done[u]) continue;
    const c = cands(L, st, u);
    if (c.length === 1) {
      return { level: 1, place: c[0], focus: L.unitCells[u], text: `${cap(unitLabel(L, mode, u))} has one square left, so its star goes there.` };
    }
  }
  return null;
}
function findShadow(L, st, mode) {
  const hits = new Uint8Array(L.cells);
  for (let u = 0; u < L.unitCells.length; u++) {
    if (st.done[u]) continue;
    const c = cands(L, st, u);
    if (!c.length) continue;
    hits.fill(0);
    for (const a of c) for (const x of L.excl[a]) hits[x]++;
    const out = [];
    for (let x = 0; x < L.cells; x++) if (hits[x] === c.length && st.alive[x]) out.push(x);
    if (out.length) {
      const these = out.length === 1 ? 'the red square' : 'the red squares';
      return { level: 2, eliminate: out, focus: c, text: `Wherever the star in ${unitLabel(L, mode, u)} goes, it rules out ${these}.` };
    }
  }
  return null;
}
function* subsets(list, k, start = 0, acc = []) {
  if (acc.length === k) { yield acc; return; }
  for (let i = start; i <= list.length - (k - acc.length); i++) {
    acc.push(list[i]);
    yield* subsets(list, k, i + 1, acc);
    acc.pop();
  }
}
function findSqueeze(L, st, mode, sizes) {
  const U = L.unitCells.length;
  for (const k of sizes) {
    for (let f = 0; f < 3; f++) {
      for (let g = 0; g < 3; g++) {
        if (f === g) continue;
        const bySpin = new Map();
        for (let u = 0; u < U; u++) {
          if (st.done[u] || L.kindOfUnit[u] !== f) continue;
          const sp = L.spinOfUnit[u];
          if (!bySpin.has(sp)) bySpin.set(sp, []);
          bySpin.get(sp).push(u);
        }
        for (const units of bySpin.values()) {
          if (units.length <= k) continue;
          for (const S of subsets(units, k)) {
            const inS = new Set();
            const touched = new Set();
            for (const u of S) for (const x of cands(L, st, u)) { inS.add(x); touched.add(L.unitsOf[x][g]); }
            if (touched.size !== k) continue;
            const out = [];
            for (const t of touched) for (const x of L.unitCells[t]) if (st.alive[x] && !inS.has(x)) out.push(x);
            if (!out.length) continue;
            const sNames = groupLabel(L, mode, S);
            const tNames = groupLabel(L, mode, [...touched]);
            return {
              level: k === 2 ? 3 : 4,
              eliminate: out,
              focus: [...inS],
              text: `${cap(sNames)} only have room inside ${tNames}. Their ${k} stars fill those ${k}, so the red squares are out.`,
            };
          }
        }
      }
    }
  }
  return null;
}
// Runs the simple steps after a trial star. Returns the unit left with no room, or -1.
function settle(L, st, mode) {
  for (;;) {
    const b = brokenUnit(L, st);
    if (b >= 0) return b;
    if (st.done.every(Boolean)) return -1;
    const move = findSingle(L, st, mode) || findShadow(L, st, mode) || findSqueeze(L, st, mode, [2]);
    if (!move) return -1;
    applyMove(L, st, move);
  }
}
function findWhatIf(L, st, mode) {
  for (let x = 0; x < L.cells; x++) {
    if (!st.alive[x]) continue;
    const t = cloneState(st);
    placeStar(L, t, x);
    const b = settle(L, t, mode);
    if (b >= 0) {
      return {
        level: 5,
        eliminate: [x],
        focus: L.unitCells[b],
        text: `Suppose a star went on the red square. Follow it through and ${unitLabel(L, mode, b)} ends up with no room (outlined). So that square is out.`,
      };
    }
  }
  return null;
}
function findMove(L, st, mode, maxLevel = 5) {
  return findSingle(L, st, mode)
    || findShadow(L, st, mode)
    || (maxLevel >= 3 && findSqueeze(L, st, mode, [2]))
    || (maxLevel >= 4 && findSqueeze(L, st, mode, [3, 4]))
    || (maxLevel >= 5 && findWhatIf(L, st, mode))
    || null;
}

export function rate(p, maxLevel = 5) {
  const L = logicModel(p);
  const st = newState(L);
  let level = 0;
  const steps = {};
  for (;;) {
    if (st.done.every(Boolean)) return { solved: true, level, steps, difficulty: DIFFICULTY[Math.max(1, level)] };
    if (brokenUnit(L, st) >= 0) return { solved: false, level, steps };
    const move = findMove(L, st, p.mode, maxLevel);
    if (!move) return { solved: false, level, steps };
    applyMove(L, st, move);
    level = Math.max(level, move.level);
    steps[move.level] = (steps[move.level] || 0) + 1;
  }
}

// The next deduction from a player's position. `stars` and `crosses` must agree with the
// answer (the app checks that first). Returns a move, or null if none is found.
export function nextDeduction(p, stars, crosses) {
  const L = logicModel(p);
  const st = newState(L);
  for (const s of stars) placeStar(L, st, s);
  for (const x of crosses) st.alive[x] = 0;
  if (st.done.every(Boolean)) return null;
  return findMove(L, st, p.mode);
}

// ---------- Generator ----------
const ORTHO = [[0, 1], [1, 0], [0, -1], [-1, 0]];
function neighbours(n, cell) {
  const r = Math.floor(cell / n), c = cell % n;
  const out = [];
  for (const [dr, dc] of ORTHO) {
    const rr = r + dr, cc = c + dc;
    if (rr >= 0 && rr < n && cc >= 0 && cc < n) out.push(rr * n + cc);
  }
  return out;
}

function plant(mode, n, rand) {
  let stars = null;
  search(buildModel(mode, n, null), { cap: 1, rand, onSolution: (s) => { stars = s; } });
  return stars;
}

// Grow one region from each seed star. Spin Class seeds on the up stars, and each region must
// also swallow exactly one down star.
function grow(mode, n, stars, rand) {
  const owner = new Int16Array(n * n).fill(-1);
  const spin = !!MODES[mode].spin;
  const seeds = spin ? stars.filter((s) => spinOf(n, s) === 'up') : stars;
  const downs = new Set(spin ? stars.filter((s) => spinOf(n, s) === 'down') : []);
  const hasDown = new Uint8Array(seeds.length);
  seeds.forEach((s, i) => { owner[s] = i; });
  const frontier = [];
  seeds.forEach((s, i) => { for (const x of neighbours(n, s)) frontier.push([i, x]); });
  let left = n * n - seeds.length;
  while (frontier.length) {
    const k = Math.floor(rand() * frontier.length);
    const [i, x] = frontier[k];
    frontier[k] = frontier[frontier.length - 1];
    frontier.pop();
    if (owner[x] !== -1) continue;
    if (downs.has(x)) {
      if (hasDown[i]) continue;
      hasDown[i] = 1;
    }
    owner[x] = i;
    left--;
    for (const y of neighbours(n, x)) if (owner[y] === -1) frontier.push([i, y]);
  }
  if (left > 0 || (spin && hasDown.some((h) => !h))) return null;
  return Array.from(owner);
}

function regionConnectedWithout(n, regions, region, removed) {
  const cells = [];
  for (let i = 0; i < regions.length; i++) if (regions[i] === region && i !== removed) cells.push(i);
  if (!cells.length) return false;
  const seen = new Set([cells[0]]);
  const todo = [cells[0]];
  while (todo.length) {
    const x = todo.pop();
    for (const y of neighbours(n, x)) {
      if (y !== removed && regions[y] === region && !seen.has(y)) { seen.add(y); todo.push(y); }
    }
  }
  return seen.size === cells.length;
}

// Reshape regions (keeping every planted star in its region) until only the planted answer is left.
function carve(mode, n, regions, stars, rand, maxSteps) {
  const starSet = new Set(stars);
  const p = { mode, n, regions };
  const CAP = 40;
  let count = countSolutions(p, CAP);
  for (let step = 0; step < maxSteps && count > 1; step++) {
    let c;
    // Half the time, target a cell used by some other answer.
    if (rand() < 0.5) {
      const alt = solutions(p, 2).find((s) => s.some((x) => !starSet.has(x)));
      const diff = alt ? alt.filter((x) => !starSet.has(x)) : [];
      c = diff.length ? diff[Math.floor(rand() * diff.length)] : Math.floor(rand() * n * n);
    } else {
      c = Math.floor(rand() * n * n);
    }
    if (starSet.has(c)) continue;
    const from = regions[c];
    const targets = [...new Set(neighbours(n, c).map((x) => regions[x]))].filter((g) => g !== from);
    if (!targets.length) continue;
    const to = targets[Math.floor(rand() * targets.length)];
    if (!regionConnectedWithout(n, regions, from, c)) continue;
    regions[c] = to;
    const next = countSolutions(p, CAP);
    if (next <= count) count = next;
    else regions[c] = from;
  }
  return count === 1;
}

export const LEVELS = ['Easy', 'Medium', 'Hard'];

// target: 'Easy' | 'Medium' | 'Hard' | undefined. Keeps generating until the rating matches,
// falling back to the closest board found if the target is rare for this mode and size.
export function generate(mode, n, seed, { target, maxAttempts = 400 } = {}) {
  const rand = rng(seed);
  const want = LEVELS.indexOf(target);
  let fallback = null;
  let fallbackGap = Infinity;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const stars = plant(mode, n, rand);
    if (!stars) throw new Error(`No ${mode} placement fits a ${n}×${n} board`);
    const regions = grow(mode, n, stars, rand);
    if (!regions) continue;
    if (!carve(mode, n, regions, stars, rand, 60 * n)) continue;
    const p = { mode, n, seed, regions, solution: stars.slice().sort((a, b) => a - b) };
    const r = rate(p);
    if (!r.solved) continue; // needs guessing
    p.level = r.level;
    p.difficulty = r.difficulty;
    if (want < 0) return p;
    const gap = Math.abs(LEVELS.indexOf(p.difficulty) - want);
    if (gap === 0) return p;
    if (gap < fallbackGap) { fallback = p; fallbackGap = gap; }
  }
  if (fallback) return fallback;
  throw new Error(`Could not generate a ${mode} ${n}×${n} puzzle`);
}

// ---------- Checking a player's board ----------
// stars: array of cells. Returns the set of cells in conflict, and whether the board is solved.
export function check(p, stars) {
  const { mode, n, regions } = p;
  const spin = !!MODES[mode].spin;
  const bad = new Set();
  const groups = new Map();
  for (const s of stars) {
    const r = Math.floor(s / n), c = s % n;
    const k = spin ? (r + c) % 2 : 0;
    for (const key of [`r${r}s${k}`, `c${c}s${k}`, `g${regions[s]}s${k}`]) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
  }
  for (const list of groups.values()) if (list.length > 1) list.forEach((s) => bad.add(s));
  const pairs = [];
  for (let i = 0; i < stars.length; i++) {
    for (let j = i + 1; j < stars.length; j++) {
      if (attacks(mode, n, stars[i], stars[j])) {
        bad.add(stars[i]); bad.add(stars[j]);
        pairs.push([stars[i], stars[j]]);
      }
    }
  }
  const need = spin ? 2 * n : n;
  const solved = bad.size === 0 && stars.length === need;
  return { bad, pairs, solved };
}

// Cells a placed star rules out under the current rules (for auto-cross and long-press previews).
export function excludedBy(p, star) {
  const { mode, n, regions } = p;
  const spin = !!MODES[mode].spin;
  const out = [];
  const sr = Math.floor(star / n), sc = star % n;
  for (let x = 0; x < n * n; x++) {
    if (x === star) continue;
    const r = Math.floor(x / n), c = x % n;
    const same = !spin || (r + c) % 2 === (sr + sc) % 2;
    if ((same && (r === sr || c === sc || regions[x] === regions[star])) || attacks(mode, n, star, x)) out.push(x);
  }
  return out;
}
