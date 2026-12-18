// The rules, pure and deterministic, no DOM. A puzzle is plain JSON:
// { mode, n, seed, regions: number[] (region index per cell, row-major), solution: number[] (star cells) }.
//
// Every mode is "exactly one star per unit" plus a pairwise attack rule:
// - units are rows, columns and regions (Spin Class splits each unit by spin, so it needs
//   one spin-up star and one spin-down star per row, column and region);
// - the attack rule is the mode's chess piece (rows and columns already cover the rook).

export const MODES = {
  rookie: {
    name: 'Rookie', piece: 'Rook', sizes: [5, 6], defaultSize: 5,
    rules: ['One star in every row, column and region.', 'That\'s it. Stars may touch.'],
  },
  classic: {
    name: 'Classic', piece: 'King', sizes: [6, 7, 8, 9], defaultSize: 7,
    rules: ['One star in every row, column and region.', 'Stars can\'t touch, not even at the corners.'],
  },
  knight: {
    name: 'Knight Shift', piece: 'Knight', sizes: [6, 7, 8], defaultSize: 7,
    rules: ['One star in every row, column and region.', 'No two stars a knight\'s move apart (an L: two one way, one across). Touching is fine.'],
  },
  queen: {
    name: 'Royal Pain', piece: 'Queen', sizes: [8, 9, 10], defaultSize: 8,
    rules: ['One star in every row, column and region.', 'No two stars on the same diagonal, however far apart.'],
  },
  spin: {
    name: 'Spin Class', piece: 'Fermion', sizes: [8, 10], defaultSize: 8, spin: true,
    rules: [
      'Squares alternate spin up and spin down.',
      'Every row, column and region gets one up star and one down star.',
      'Two stars with the same spin can\'t touch. Opposite spins can.',
    ],
  },
};
export const MODE_ORDER = ['classic', 'knight', 'queen', 'spin', 'rookie'];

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
export const spinOf = (n, cell) => ((Math.floor(cell / n) + (cell % n)) % 2 === 0 ? 'up' : 'down');

export function attacks(mode, n, a, b) {
  const dr = Math.abs(Math.floor(a / n) - Math.floor(b / n));
  const dc = Math.abs((a % n) - (b % n));
  if (a === b) return false;
  switch (mode) {
    case 'classic': return dr <= 1 && dc <= 1;
    case 'knight': return (dr === 1 && dc === 2) || (dr === 2 && dc === 1);
    case 'queen': return dr === dc;
    case 'spin': return dr === 1 && dc === 1; // diagonal neighbours always share a spin
    default: return false;
  }
}

// Units each need exactly one star. With regions = null, only rows and columns (for planting).
function buildModel(mode, n, regions) {
  const spin = !!MODES[mode].spin;
  const keyToUnit = new Map();
  const unitCells = [];
  const unitsOf = [];
  const add = (key, cell) => {
    let u = keyToUnit.get(key);
    if (u === undefined) { u = unitCells.length; keyToUnit.set(key, u); unitCells.push([]); }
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
  return { n, cells: n * n, unitCells, unitsOf, att };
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

export function generate(mode, n, seed) {
  const rand = rng(seed);
  for (let attempt = 0; attempt < 200; attempt++) {
    const stars = plant(mode, n, rand);
    if (!stars) throw new Error(`No ${mode} placement fits a ${n}×${n} board`);
    const regions = grow(mode, n, stars, rand);
    if (!regions) continue;
    if (carve(mode, n, regions, stars, rand, 60 * n)) {
      return { mode, n, seed, regions, solution: stars.slice().sort((a, b) => a - b) };
    }
  }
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
