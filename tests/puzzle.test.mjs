import test from 'node:test';
import assert from 'node:assert/strict';
import { MODES, LEVELS, generate, countSolutions, check, attacks, excludedBy, spinOf, rate, nextDeduction } from '../docs/puzzle.js';

function connected(n, regions, k) {
  const cells = regions.flatMap((g, i) => (g === k ? [i] : []));
  const seen = new Set([cells[0]]);
  const todo = [cells[0]];
  while (todo.length) {
    const x = todo.pop();
    const r = Math.floor(x / n), c = x % n;
    for (const [dr, dc] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
      const rr = r + dr, cc = c + dc, y = rr * n + cc;
      if (rr >= 0 && rr < n && cc >= 0 && cc < n && regions[y] === k && !seen.has(y)) { seen.add(y); todo.push(y); }
    }
  }
  return seen.size === cells.length;
}

for (const mode of Object.keys(MODES)) {
  for (const n of MODES[mode].sizes) {
    test(`${mode} ${n}x${n}: unique, valid, connected regions`, () => {
      for (const seed of [1, 2, 3]) {
        const p = generate(mode, n, seed);
        assert.equal(p.regions.length, n * n);
        assert.equal(new Set(p.regions).size, n, 'n regions');
        for (let k = 0; k < n; k++) assert.ok(connected(n, p.regions, k), `region ${k} connected`);
        assert.equal(countSolutions(p, 3), 1, 'exactly one answer');
        assert.ok(check(p, p.solution).solved, 'stored answer checks out');
        const r = rate(p);
        assert.ok(r.solved, 'solvable by deduction alone');
        assert.equal(r.difficulty, p.difficulty);
      }
    });
  }
}

test('generation is deterministic per seed', () => {
  assert.deepEqual(generate('classic', 7, 42), generate('classic', 7, 42));
});

test('attack rules', () => {
  const n = 8, at = (r, c) => r * n + c;
  assert.ok(attacks('classic', n, at(3, 3), at(4, 4)));
  assert.ok(!attacks('classic', n, at(3, 3), at(5, 4)));
  assert.ok(attacks('knight', n, at(3, 3), at(5, 4)));
  assert.ok(!attacks('knight', n, at(3, 3), at(4, 4)));
  assert.ok(attacks('queen', n, at(0, 0), at(7, 7)));
  assert.ok(attacks('elbow', n, at(3, 3), at(4, 4)));
  assert.ok(attacks('elbow', n, at(3, 3), at(5, 4)));
  assert.ok(!attacks('elbow', n, at(3, 3), at(4, 6)));
  assert.ok(!attacks('elbow', n, at(3, 3), at(5, 5)));
  assert.ok(!attacks('rookie', n, at(0, 0), at(1, 1)));
  assert.ok(attacks('spin', n, at(2, 2), at(3, 3)));
  assert.ok(!attacks('spin', n, at(2, 2), at(2, 3)));
});

test('check flags clashes and solved boards', () => {
  const p = generate('knight', 6, 5);
  const [a, ...rest] = p.solution;
  assert.ok(!check(p, rest).solved, 'missing a star');
  const r = Math.floor(a / 6), c = a % 6;
  const sameRow = r * 6 + ((c + 3) % 6);
  const res = check(p, [a, sameRow]);
  assert.ok(res.bad.has(a) && res.bad.has(sameRow));
});

test('spin: one up and one down per row, and opposite spins may share a row', () => {
  const p = generate('spin', 8, 9);
  assert.equal(p.solution.length, 16);
  for (let r = 0; r < 8; r++) {
    const row = p.solution.filter((s) => Math.floor(s / 8) === r).map((s) => spinOf(8, s)).sort();
    assert.deepEqual(row, ['down', 'up']);
  }
  const ex = excludedBy(p, 0);
  assert.ok(!ex.includes(1), 'opposite spin next door is fine');
  assert.ok(ex.includes(2) && ex.includes(9), 'same spin in row, and the diagonal neighbour');
});

test('difficulty targets are met where offered', () => {
  for (const [mode, n] of [['classic', 7], ['knight', 7], ['spin', 8]]) {
    for (const target of MODES[mode].levels) {
      assert.equal(generate(mode, n, 11, { target }).difficulty, target, `${mode} ${target}`);
    }
  }
  assert.deepEqual(LEVELS, ['Easy', 'Medium', 'Hard']);
});

test('pawns: diagonal neighbours clash unless the upper one is a white pawn', () => {
  const n = 7, at = (r, c) => r * n + c;
  assert.ok(!attacks('pawns', n, at(0, 0), at(1, 1)), 'white above black: both face away');
  assert.ok(attacks('pawns', n, at(1, 1), at(2, 2)), 'black above white: they face each other');
  assert.ok(!attacks('pawns', n, at(1, 1), at(3, 3)));
});

test('rate refuses a board that needs guessing', () => {
  // Two regions split the board into stripes: many answers, so no deduction finishes it.
  const n = 5;
  const p = { mode: 'rookie', n, regions: Array.from({ length: 25 }, (_, i) => Math.floor(i / 5)) };
  assert.ok(!rate(p).solved);
});

test('following hints alone solves every mode, and each hint explains itself', () => {
  for (const mode of Object.keys(MODES)) {
    const p = generate(mode, MODES[mode].defaultSize, 21, { target: MODES[mode].levels.at(-1) });
    const stars = [];
    const crosses = new Set();
    for (let guard = 0; guard < 500 && !check(p, stars).solved; guard++) {
      const move = nextDeduction(p, stars, [...crosses]);
      assert.ok(move, `${mode}: a hint is always available`);
      assert.ok(move.text.length > 10 && !move.text.includes('undefined'), move.text);
      if (move.place != null) {
        assert.ok(p.solution.includes(move.place), `${mode}: hinted star is right`);
        stars.push(move.place);
      }
      for (const x of move.eliminate || []) {
        assert.ok(!p.solution.includes(x), `${mode}: hinted cross is right`);
        crosses.add(x);
      }
    }
    assert.ok(check(p, stars).solved, `${mode}: solved by hints`);
  }
});
