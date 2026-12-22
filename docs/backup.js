// Backup and restore: everything the game keeps in localStorage under its prefix, packed
// into one text code (gzip + base64 when the browser can, plain base64 JSON otherwise).
// Restoring merges with what's already on the device, so nothing solved is ever lost.

const TAG_GZIP = 'MXB1z.';
const TAG_PLAIN = 'MXB1.';

const toBase64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export function collect(prefix) {
  const data = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(prefix)) data[k.slice(prefix.length)] = localStorage.getItem(k);
  }
  return data;
}

export async function encode(data) {
  const json = new TextEncoder().encode(JSON.stringify({ v: 1, at: new Date().toISOString(), data }));
  if (typeof CompressionStream === 'function') {
    try { return TAG_GZIP + toBase64(await pipe(json, new CompressionStream('gzip'))); } catch { /* fall through */ }
  }
  return TAG_PLAIN + toBase64(json);
}

export async function decode(code) {
  const text = String(code).replace(/\s+/g, '');
  let bytes;
  if (text.startsWith(TAG_GZIP)) {
    if (typeof DecompressionStream !== 'function') throw new Error('This browser can\'t read compressed backups.');
    bytes = await pipe(fromBase64(text.slice(TAG_GZIP.length)), new DecompressionStream('gzip'));
  } else if (text.startsWith(TAG_PLAIN)) {
    bytes = fromBase64(text.slice(TAG_PLAIN.length));
  } else {
    throw new Error('That isn\'t a Mutually Exclusive backup.');
  }
  const parsed = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || parsed.v !== 1 || typeof parsed.data !== 'object') throw new Error('That backup is damaged.');
  return parsed.data;
}

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// Pick the better of two saves of the same puzzle: solved beats unsolved, a faster solve
// beats a slower one, and otherwise the one played longer.
function betterPlay(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.solved !== b.solved) return a.solved ? a : b;
  if (a.solved) return (b.elapsed || Infinity) < (a.elapsed || Infinity) ? b : a;
  return (b.elapsed || 0) > (a.elapsed || 0) ? b : a;
}

function mergeStats(local, incoming) {
  const out = { ...local };
  for (const [key, s] of Object.entries(incoming || {})) {
    const l = out[key];
    if (!l) { out[key] = s; continue; }
    const bests = [l.best, s.best].filter((x) => x > 0);
    out[key] = {
      ...l,
      solved: Math.max(l.solved || 0, s.solved || 0),
      best: bests.length ? Math.min(...bests) : 0,
      next: Math.max(l.next || 1, s.next || 1),
      cur: l.cur ?? s.cur,
    };
  }
  return out;
}

// Returns how many solved puzzles the backup held.
export function merge(prefix, incoming) {
  let solved = 0;
  for (const [key, value] of Object.entries(incoming)) {
    if (typeof value !== 'string') continue;
    const full = prefix + key;
    const current = localStorage.getItem(full);
    let next = current;
    if (key.startsWith('play:')) {
      const pick = betterPlay(parse(current), parse(value));
      if (parse(value)?.solved) solved++;
      next = pick ? JSON.stringify(pick) : current;
    } else if (key === 'stats') {
      next = JSON.stringify(mergeStats(parse(current) || {}, parse(value) || {}));
    } else if (key.startsWith('game:')) {
      // The game on screen for a mode: keep this device's unless it has none or the
      // backup's copy is solved progress this device lacks.
      const a = parse(current), b = parse(value);
      if (!a || (b?.solved && !a.solved && a.index === b.index)) next = value;
    } else if (current === null) {
      next = value; // prefs, theme, toured: only fill in what's missing
    }
    if (next !== current && next !== null) localStorage.setItem(full, next);
  }
  // Puzzles solved on both devices add up: a count is never below the solved records.
  const stats = parse(localStorage.getItem(`${prefix}stats`)) || {};
  const solvedRecords = {};
  for (const [k, v] of Object.entries(collect(prefix))) {
    if (!k.startsWith('play:') || !parse(v)?.solved) continue;
    const key = k.slice(5, k.lastIndexOf(':'));
    solvedRecords[key] = (solvedRecords[key] || 0) + 1;
  }
  for (const [key, count] of Object.entries(solvedRecords)) {
    stats[key] ||= { solved: 0, best: 0, next: 1 };
    stats[key].solved = Math.max(stats[key].solved || 0, count);
  }
  localStorage.setItem(`${prefix}stats`, JSON.stringify(stats));
  // Reconcile the current full-game cache with the merged per-puzzle record before
  // reopening. Otherwise openGame can prefer an older full game and save over the
  // winning progress. Keep its puzzle and index so old saves without stats.cur
  // still reopen the same puzzle.
  for (const k of Object.keys(collect(prefix))) {
    if (!k.startsWith('game:')) continue;
    const g = parse(localStorage.getItem(prefix + k));
    const play = parse(localStorage.getItem(`${prefix}play:${k.slice(5)}:${g?.index}`));
    if (g && play && typeof play.marks === 'string' && play.marks.length === g.marks?.length
        && betterPlay(play, g) === play) {
      const updated = {
        ...g,
        marks: [...play.marks].map(Number),
        elapsed: play.elapsed || 0,
        solved: !!play.solved,
        hints: play.hints || [],
        hintCount: play.hintCount ?? (play.hints || []).length,
      };
      localStorage.setItem(prefix + k, JSON.stringify(updated));
    }
  }
  return solved;
}
