import test from 'node:test';
import assert from 'node:assert/strict';
import { merge } from '../docs/backup.js';

const prefix = 'test:';
const stat = 'rookie:5:easy';
const playKey = `play:${stat}:1`;
const gameKey = `game:${stat}`;
const record = (elapsed, marks = '0'.repeat(25), solved = false, hints = []) =>
  ({ marks, elapsed, solved, hints, hintCount: hints.length });
const full = (progress, index = 1) =>
  ({ ...progress, marks: [...progress.marks].map(Number), puzzle: { mode: 'rookie', n: 5 }, level: 'easy', index });
const backup = (...entries) => Object.fromEntries(entries.map(([key, value]) => [key, JSON.stringify(value)]));
const saved = (key) => JSON.parse(localStorage.getItem(prefix + key));

function withStorage(entries, fn) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const map = new Map(entries.map(([key, value]) => [prefix + key, JSON.stringify(value)]));
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() { return map.size; },
      key: (i) => [...map.keys()][i],
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    },
  });
  try { fn(); }
  finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
}

function assertReopensWith(progress) {
  // openGame uses the full-game cache for the same index, then saveGame immediately
  // writes its compact progress back. Assert every field that saveGame writes.
  const game = saved(gameKey);
  const { marks, elapsed, solved, hints, hintCount } = game;
  assert.deepEqual({ marks: marks.join(''), elapsed, solved, hints, hintCount }, progress);
  assert.deepEqual(saved(playKey), progress);
  assert.equal(game.index, 1);
  assert.deepEqual(game.puzzle, { mode: 'rookie', n: 5 });
}

test('restore preserves further unfinished progress when reopening the same puzzle', () => {
  const local = record(1000);
  const incoming = record(9000, '1' + '0'.repeat(24), false, [4]);
  withStorage([[playKey, local], [gameKey, full(local)]], () => {
    merge(prefix, backup([playKey, incoming], [gameKey, full(incoming)]));
    assertReopensWith(incoming);
  });
});

test('restoring a shorter unfinished save keeps the local full-game progress', () => {
  const local = record(9000, '1' + '0'.repeat(24));
  const incoming = record(1000);
  withStorage([[playKey, local], [gameKey, full(local)]], () => {
    merge(prefix, backup([playKey, incoming], [gameKey, full(incoming)]));
    assertReopensWith(local);
  });
});

test('incoming solved record wins over unfinished current game without a matching full game', () => {
  const local = record(9000);
  const incoming = record(1000, '2' + '0'.repeat(24), true);
  withStorage([[playKey, local], [gameKey, full(local)]], () => {
    merge(prefix, backup([playKey, incoming]));
    assertReopensWith(incoming);
    assert.equal(saved('stats')[stat].solved, 1);
  });
});

test('the faster solved record remains the current game on reopen', () => {
  const local = record(9000, '2' + '0'.repeat(24), true);
  const incoming = record(1000, '2' + '0'.repeat(24), true);
  withStorage([[playKey, local], [gameKey, full(local)]], () => {
    merge(prefix, backup([playKey, incoming], [gameKey, full(incoming)]));
    assertReopensWith(incoming);
  });
});

test('a backup for another puzzle index does not replace current puzzle', () => {
  const local = record(1000);
  const incoming = record(9000, '1' + '0'.repeat(24));
  withStorage([[playKey, local], [gameKey, full(local)]], () => {
    merge(prefix, backup([`play:${stat}:2`, incoming], [gameKey, full(incoming, 2)]));
    assertReopensWith(local);
    assert.deepEqual(saved(`play:${stat}:2`), incoming);
  });
});
