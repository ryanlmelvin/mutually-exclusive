// Builds puzzles off the main thread so big or hard boards never freeze the page.
import { generate } from './puzzle.js';

self.addEventListener('message', (event) => {
  const { id, mode, n, seed, target } = event.data;
  try {
    self.postMessage({ id, puzzle: generate(mode, n, seed, { target }) });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) });
  }
});
