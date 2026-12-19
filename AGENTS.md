# AGENTS.md

Guidance for coding agents working in this repository.

Mutually Exclusive is an endless, generated logic-puzzle PWA in the star-battle family.
Every mode is "exactly one star per row, column and region" plus a spacing rule set by a
chess piece or a physics joke. Every generated board has exactly one answer.

Modes (`MODES` in `docs/puzzle.js`, shown name then internal key). Each mode is named after its
piece and draws that piece on the board instead of a star (`SVG`/`GLYPH` in `app.js`); the
text says "king", "queens" etc. via each mode's `one`/`many`. Spin Class keeps its name and
places spin-up/spin-down arrows. Internal keys stay as they were so saves and stats carry over.
- King (`classic`): kings can't be adjacent, diagonals included. Rule text says "adjacent",
  never "touch" (Ryan's wording).
- Knight (`knight`): no two stars a knight's move apart.
- Queen (`queen`): no two stars on a shared diagonal.
- Spin Class (`spin`, Fermion): squares alternate spin up and down. Each row, column and region needs
  one up star and one down star, and same-spin stars can't be adjacent (only diagonal neighbours
  share a spin). Only even sizes work: on odd boards the parities can't balance, and 6×6 has
  no valid placement at all.
- Pawns (`pawns`): even rows hold white pawns (attack diagonally up), odd rows black (attack
  diagonally down). Diagonal neighbours clash unless the upper one is white.
- Rook (`rookie`): rows, columns and regions only. The tutorial.

Each mode lists the `sizes` and `levels` (Easy, Medium, Hard) it offers. Combinations that are
rare for the generator (Queen Easy, Queen 10×10, Rook above Easy) are left out so
a board never takes more than a second or two.

Design decisions already made with the user:
- Rows and columns always stay; the piece replaces only the no-touching rule. Without the
  row/column rule, Knight-, King- and Bishop-only boards are badly under-constrained (Knight
  can never be unique: all stars on one square colour never attack).
- Plain pawns are identical to King once rows and columns are in, hence coloured pawns.

Visual rule: region fills are the only decorative colour. Blue = selected/primary action,
red = conflict, green = solved. Short labels, never walls of text. Don't name or imitate
any existing puzzle product.

Static site, no build, no dependencies. Vanilla ES modules in `docs/`, published by GitHub
Pages from `main` → `/docs`.

## Commands

```sh
npm test         # node --test: generator, uniqueness and rule checks in docs/puzzle.js
npm start        # local server on http://127.0.0.1:4341/mutually-exclusive/ (no caching)
HOST=192.168.1.42 npm start   # reachable from a phone on the same Wi-Fi
```

## Architecture

- `docs/puzzle.js`: the rules, pure and deterministic, no DOM. A mode is a set of units
  (each needs exactly one star) plus an `attacks` relation. `search` is a most-constrained-unit
  backtracking solver used both to plant a random answer and to count solutions. `generate`
  plants an answer, grows one region per star (Spin Class: per up star, each swallowing one
  down star), then reshapes region borders until `countSolutions` is 1. `rate` then solves
  it by deduction (last spot, shadow, squeeze, big squeeze, what-if) and the hardest step
  sets the difficulty; boards it can't finish need guessing and are thrown away. `generate`
  retries until the rating matches the requested level. Seeds come from
  `hashSeed('v2', mode, n, level, index)`, so puzzle #k of a mode, size and level is reproducible.
- Hints (`nextDeduction` in `puzzle.js`, `findHint` in `app.js`): first fix the player's
  mistakes (clashing or wrong stars, crosses on answer squares), then point out squares their
  stars already rule out (unless auto-cross is on), then explain the next deduction with the
  same finders `rate` uses. Each move carries `text`, `focus` cells (blue outline) and the
  `place`/`eliminate` targets (green/red). The first tap shows it; "Do it" applies it.
- `docs/worker.js`: runs `generate` in a module worker; `app.js` falls back to the main thread
  and prefetches the next board while you play.
- `docs/app.js`: DOM board (one button per cell), tap cycle empty → cross → star, drag to
  cross, long-press preview, undo, hints, auto-cross dots, attack lines, timer, stats, saves (`localStorage`, keys
  prefixed `mutually-exclusive:<path>:`). The ‹ › arrows flip between puzzle numbers: `game:<mode:n:level>`
  holds the current game whole, `play:<mode:n:level>:<index>` keeps each opened puzzle's
  progress (marks, time, solved), and stats track `cur` (puzzle on screen) and `next`.
- Sharing (`app.js`): Share on the win card and on solved boards sends a link
  `?p=<king|rook|knight|queen|pawns|spin>-<n>-<level>-<index>` that opens that exact puzzle
  (then the address is cleaned). "Share my stats" in the menu sends solved counts per mode
  plus a time histogram built from `play:` saves. Uses the share sheet, else the clipboard.
- `docs/backup.js` (menu → Backup): packs every `localStorage` key under the prefix into a
  text code (`MXB1z.` gzip+base64, or `MXB1.` plain) shown as a file or copied. Restoring
  merges, never erases: solved beats unsolved per `play:` record, stats take the max (and at
  least the number of solved records), then the page reloads with saving paused.
- `docs/tour.js`: the first-run tour (six cards that outline real UI parts). Runs once when
  there are no saved prefs (that first visit also starts on Rook), and from the menu's
  "Show the tour". Done is stored as `toured`.
- `docs/sw.js` + `docs/sw-register.js`: offline cache and the "Update now" flow, shared with
  Proof of Stack. `docs/update.html` is the independent recovery page.

## Releasing

Bump `VERSION` in `docs/sw.js` and `RELEASE` in `docs/app.js` together whenever any shipped
file changes, and add new shipped files to `FILES` in `docs/sw.js`. Changing the generator
changes which board each seed makes; bump the `'v2'` seed salt in `app.js` when it does. Live site: https://ryanlmelvin.github.io/mutually-exclusive/

## Ideas not built yet

- Bishop + King; Rook + King + Knight as a hard tier.
