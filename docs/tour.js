// First-run tour: dims the page, outlines one part of the real game at a time and explains
// it in a short card. No DOM of its own until it runs; removes itself when done.

const STEPS = [
  { target: '#board', title: 'One of each', text: 'Put one piece in every row, every column and every coloured region.' },
  { target: '#board', title: 'Tap to play', text: 'Tap a square once to cross it out, twice to place a piece. Drag to cross out several.' },
  { target: '#rule', title: 'Each piece has a rule', text: 'Every mode adds its own rule about where pieces can\'t go. It\'s always written here.' },
  { target: '#modes', title: 'Pick a piece', text: 'Rook is the gentlest start. Then try King, Knight, Queen, Pawns and Spin Class.' },
  { target: '#hint-button', title: 'Stuck?', text: 'Hint explains the next step. Tap Do it to make the move.' },
  { target: '.flip', title: 'Flip through', text: 'Go back to earlier puzzles or skip ahead. Solved ones get a green ✓.' },
];

let active = null;

export function startTour({ onEnd } = {}) {
  if (active) return;
  const layer = document.createElement('div');
  layer.className = 'tour';
  layer.innerHTML = `<div class="tour-spot"></div>
    <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <p class="tour-step"></p>
      <h2 id="tour-title"></h2>
      <p class="tour-text"></p>
      <div class="tour-buttons">
        <button type="button" class="chip tour-skip">Skip</button>
        <button type="button" class="chip chip-go tour-next">Next</button>
      </div>
    </div>`;
  document.body.append(layer);
  const spot = layer.querySelector('.tour-spot');
  const card = layer.querySelector('.tour-card');
  const next = layer.querySelector('.tour-next');
  let i = 0;

  const place = () => {
    const step = STEPS[i];
    const el = document.querySelector(step.target);
    const r = el?.getBoundingClientRect();
    const pad = 6;
    if (!r || !r.width) { spot.hidden = true; card.style.top = '30%'; return; }
    spot.hidden = false;
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + 2 * pad}px`, height: `${r.height + 2 * pad}px` });
    const h = card.offsetHeight;
    const vh = window.innerHeight;
    // Below the target if it fits, else above, else over its middle (the board on small screens).
    let top = r.bottom + pad + 10;
    if (top + h > vh - 8) top = r.top - pad - 10 - h;
    if (top < 8) top = Math.max(8, Math.min(vh - h - 8, r.top + r.height / 2 - h / 2));
    card.style.top = `${top}px`;
  };
  const show = () => {
    const step = STEPS[i];
    layer.querySelector('.tour-step').textContent = `${i + 1} of ${STEPS.length}`;
    layer.querySelector('#tour-title').textContent = step.title;
    layer.querySelector('.tour-text').textContent = step.text;
    next.textContent = i === STEPS.length - 1 ? 'Let\'s play' : 'Next';
    place();
    next.focus();
  };
  const end = () => {
    window.removeEventListener('resize', place);
    document.removeEventListener('keydown', onKey);
    layer.remove();
    active = null;
    onEnd?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') end(); };

  next.addEventListener('click', () => { if (++i >= STEPS.length) end(); else show(); });
  layer.querySelector('.tour-skip').addEventListener('click', end);
  window.addEventListener('resize', place);
  document.addEventListener('keydown', onKey);
  active = layer;
  show();
}
