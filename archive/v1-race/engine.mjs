/**
 * Rules engine for a family of two-player board games on an N x N board.
 *
 * A rule set fixes the board size, the piece types in each army, the layout of
 * the back row, and which pieces score. White starts at the bottom (row 0) and
 * moves first; Black is the mirror image at the top.
 *
 * A side wins when one of its scoring pieces reaches the far row. When only
 * the back-row type scores ("leaders"), a side that loses all its leaders
 * loses. A side with no legal move on its turn loses. A game that reaches the
 * ply limit is a draw.
 *
 * The same file runs in Node (the evals) and in the browser (the playable page).
 */

const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const LEAPS = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];

const steps = (dirs, kind, range) => dirs.map(([dr, dc]) => [dr, dc, kind, range]);

/**
 * Piece types. Each move is [dRow, dCol, kind, range]. dRow is relative to the
 * owner's forward direction. kind: "m" = move to an empty square only,
 * "c" = capture only, "mc" = both. range > 1 slides until blocked.
 */
export const PIECE_TYPES = {
  R: { name: 'Runner', text: 'one step forward, or one step diagonally forward (captures diagonally)',
       moves: [[1, 0, 'm', 1], [1, -1, 'mc', 1], [1, 1, 'mc', 1]] },
  P: { name: 'Pawn', text: 'one step forward; captures one step diagonally forward',
       moves: [[1, 0, 'm', 1], [1, -1, 'c', 1], [1, 1, 'c', 1]] },
  G: { name: 'Guard', text: 'one step in any of the 8 directions',
       moves: steps([...ORTH, ...DIAG], 'mc', 1) },
  W: { name: 'Walker', text: 'one step up, down, left or right',
       moves: steps(ORTH, 'mc', 1) },
  S: { name: 'Slant', text: 'one step diagonally in any direction',
       moves: steps(DIAG, 'mc', 1) },
  J: { name: 'Jumper', text: 'an L-shaped jump (2 + 1 squares) over any piece',
       moves: steps(LEAPS, 'mc', 1) },
  L: { name: 'Lancer', text: 'slides any distance straight forward, or one step diagonally forward',
       moves: [[1, 0, 'mc', 99], [1, -1, 'mc', 1], [1, 1, 'mc', 1]] },
  T: { name: 'Tower', text: 'slides up to 2 squares up, down, left or right',
       moves: steps(ORTH, 'mc', 2) },
};

export const TYPE_CODES = Object.keys(PIECE_TYPES);
export const PATTERNS = ['none', 'full', 'alt', 'center'];
export const SIZES = [5, 6, 7, 8];
export const DEFAULT_MAX_PLIES = 120;

/** Stable id for a rule set, for example "n6-R-G-alt-any". */
export function ruleId(r) {
  return `n${r.size}-${r.front}-${r.pattern === 'none' ? '_' : r.back}-${r.pattern}-${r.scorers}`;
}

/** Parse a rule id back into a rule set. */
export function parseRuleId(id) {
  const [n, front, back, pattern, scorers] = id.split('-');
  return normalizeRules({ size: Number(n.slice(1)), front, back: back === '_' ? front : back, pattern, scorers });
}

/** Fill defaults and canonicalize equivalent rule sets. */
export function normalizeRules(r) {
  const out = { size: r.size, front: r.front, back: r.back ?? r.front, pattern: r.pattern, scorers: r.scorers,
                maxPlies: r.maxPlies ?? DEFAULT_MAX_PLIES };
  if (out.pattern === 'none') out.back = out.front;
  if (out.back === out.front && out.pattern !== 'none') out.pattern = 'full';
  if (out.back === out.front) out.scorers = 'any';
  return out;
}

/** True when a rule set is playable: valid codes, and "leaders" needs a distinct back type. */
export function isValidRules(r) {
  if (!SIZES.includes(r.size) || !PATTERNS.includes(r.pattern)) return false;
  if (!PIECE_TYPES[r.front] || !PIECE_TYPES[r.back]) return false;
  if (r.scorers !== 'any' && r.scorers !== 'back') return false;
  if (r.scorers === 'back' && (r.pattern === 'none' || r.back === r.front)) return false;
  return true;
}

/** Column -> piece type for the back row. */
function backRowTypes(r) {
  const n = r.size;
  const lo = Math.floor((n - 1) / 2);
  const hi = Math.ceil((n - 1) / 2);
  const cols = [];
  for (let c = 0; c < n; c++) {
    if (r.pattern === 'full') cols.push(r.back);
    else if (r.pattern === 'alt') cols.push(c % 2 === 0 ? r.back : r.front);
    else if (r.pattern === 'center') cols.push(c >= lo && c <= hi ? r.back : r.front);
    else cols.push(r.front);
  }
  return cols;
}

/** Plain-language rules, one line per item. */
export function describeRules(r) {
  const n = r.size;
  const lines = [`${n} x ${n} board. White moves first.`];
  if (r.pattern === 'none') {
    lines.push(`Each side starts with one row of ${n} ${PIECE_TYPES[r.front].name}s.`);
  } else {
    const counts = {};
    for (const t of backRowTypes(r)) counts[t] = (counts[t] || 0) + 1;
    const back = Object.entries(counts).map(([t, k]) => `${k} ${PIECE_TYPES[t].name}${k > 1 ? 's' : ''}`).join(' and ');
    lines.push(`Each side starts with a front row of ${n} ${PIECE_TYPES[r.front].name}s and a back row of ${back}.`);
  }
  const used = [...new Set([r.front, ...(r.pattern === 'none' ? [] : backRowTypes(r))])];
  for (const t of used) lines.push(`${PIECE_TYPES[t].name}: ${PIECE_TYPES[t].text}.`);
  lines.push('Capture by moving onto an enemy piece.');
  if (r.scorers === 'back') {
    const name = PIECE_TYPES[r.back].name;
    lines.push(`Win by moving a ${name} onto the far row, or by capturing all enemy ${name}s.`);
  } else {
    lines.push('Win by moving any piece onto the far row.');
  }
  lines.push(`You also win if your opponent has no legal move. After ${r.maxPlies} moves in total the game is a draw.`);
  return lines;
}

/** Deterministic PRNG (mulberry32). */
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const WIN = 10000;

/** Mutable game state with make/undo, used by both the UI and the search. */
export class Game {
  constructor(rules) {
    this.rules = normalizeRules(rules);
    const r = this.rules;
    const n = r.size;
    this.n = n;
    this.board = new Int8Array(n * n);
    this.side = 1;
    this.ply = 0;
    // Piece code -> type metadata (index 0 unused).
    this.types = [null, ...TYPE_CODES.map((code) => PIECE_TYPES[code])];
    this.codeOf = Object.fromEntries(TYPE_CODES.map((code, i) => [code, i + 1]));
    this.scorer = new Uint8Array(this.types.length);
    for (let i = 1; i < this.types.length; i++) {
      this.scorer[i] = r.scorers === 'any' || TYPE_CODES[i - 1] === r.back ? 1 : 0;
    }
    this.needLeaders = r.scorers === 'back';
    this.value = new Float64Array(this.types.length);
    for (let i = 1; i < this.types.length; i++) {
      this.value[i] = 1 + 0.12 * reach(this.types[i]) + (this.needLeaders && this.scorer[i] ? 1.5 : 0);
    }
    const front = this.codeOf[r.front];
    const backCols = backRowTypes(r).map((t) => this.codeOf[t]);
    const twoRows = r.pattern !== 'none';
    for (let c = 0; c < n; c++) {
      if (twoRows) {
        this.board[c] = backCols[c];
        this.board[n + c] = front;
        this.board[(n - 1) * n + c] = -backCols[c];
        this.board[(n - 2) * n + c] = -front;
      } else {
        this.board[c] = front;
        this.board[(n - 1) * n + c] = -front;
      }
    }
    // Scoring pieces per side, keyed by side (1 or -1).
    this.scorers = { 1: 0, '-1': 0 };
    for (const v of this.board) if (v && this.scorer[Math.abs(v)]) this.scorers[Math.sign(v)]++;
  }

  clone() {
    const g = Object.create(Game.prototype);
    Object.assign(g, this);
    g.board = this.board.slice();
    g.scorers = { ...this.scorers };
    return g;
  }

  /** Legal moves for the side to move, each encoded as from | (to << 6). */
  moves() {
    const { n, board, side } = this;
    const out = [];
    for (let i = 0; i < board.length; i++) {
      const v = board[i];
      if (v === 0 || Math.sign(v) !== side) continue;
      const r = (i / n) | 0;
      const c = i % n;
      for (const [dr0, dc, kind, range] of this.types[Math.abs(v)].moves) {
        const dr = dr0 * side;
        for (let k = 1; k <= range; k++) {
          const r2 = r + dr * k;
          const c2 = c + dc * k;
          if (r2 < 0 || r2 >= n || c2 < 0 || c2 >= n) break;
          const j = r2 * n + c2;
          const t = board[j];
          if (t === 0) {
            if (kind !== 'c') out.push(i | (j << 6));
            continue;
          }
          if (Math.sign(t) !== side && kind !== 'm') out.push(i | (j << 6));
          break;
        }
      }
    }
    return out;
  }

  /** Play a move; returns the captured piece code (0 if none) for undo. */
  make(m) {
    const from = m & 63;
    const to = m >> 6;
    const captured = this.board[to];
    this.board[to] = this.board[from];
    this.board[from] = 0;
    if (captured && this.scorer[Math.abs(captured)]) this.scorers[Math.sign(captured)]--;
    this.side = -this.side;
    this.ply++;
    return captured;
  }

  undo(m, captured) {
    const from = m & 63;
    const to = m >> 6;
    this.side = -this.side;
    this.ply--;
    this.board[from] = this.board[to];
    this.board[to] = captured;
    if (captured && this.scorer[Math.abs(captured)]) this.scorers[Math.sign(captured)]++;
  }

  /** After make(m): did the side that just moved win? Returns "goal", "leaders" or "". */
  winReason(m) {
    const to = m >> 6;
    const mover = -this.side;
    const v = this.board[to];
    const row = (to / this.n) | 0;
    if (this.scorer[Math.abs(v)] && row === (mover === 1 ? this.n - 1 : 0)) return 'goal';
    if (this.needLeaders && this.scorers[this.side] === 0) return 'leaders';
    return '';
  }

  /** Static evaluation from the side to move's point of view. */
  evaluate() {
    const { n, board } = this;
    let s = 0;
    for (let i = 0; i < board.length; i++) {
      const v = board[i];
      if (v === 0) continue;
      const t = v > 0 ? v : -v;
      let val = this.value[t];
      if (this.scorer[t]) {
        const row = (i / n) | 0;
        const prog = (v > 0 ? row : n - 1 - row) / (n - 1);
        val += 1.2 * prog * prog;
      }
      s += v > 0 ? val : -val;
    }
    return s * this.side;
  }
}

/** Squares a piece type reaches from the centre of an empty 7 x 7 board. */
function reach(type) {
  let total = 0;
  for (const [dr, dc, kind, range] of type.moves) {
    if (kind === 'c') continue;
    for (let k = 1; k <= range; k++) {
      const r = 3 + dr * k;
      const c = 3 + dc * k;
      if (r < 0 || r > 6 || c < 0 || c > 6) break;
      total++;
    }
  }
  return total;
}

/** Order moves: wins first, then captures of valuable pieces, then the rest. */
function orderMoves(g, moves) {
  const keyed = moves.map((m) => {
    const to = m >> 6;
    const cap = g.board[to];
    const v = g.board[m & 63];
    const row = (to / g.n) | 0;
    let key = 0;
    if (g.scorer[Math.abs(v)] && row === (g.side === 1 ? g.n - 1 : 0)) key += 1000;
    if (cap) key += 100 + g.value[Math.abs(cap)];
    return [key, m];
  });
  keyed.sort((a, b) => b[0] - a[0]);
  return keyed.map((k) => k[1]);
}

function negamax(g, depth, alpha, beta, ply, stats) {
  stats.nodes++;
  if (g.ply >= g.rules.maxPlies) return 0;
  const moves = g.moves();
  if (moves.length === 0) return -(WIN - ply);
  let best = -Infinity;
  for (const m of orderMoves(g, moves)) {
    const cap = g.make(m);
    let score;
    if (g.winReason(m)) score = WIN - ply - 1;
    else if (depth <= 1) score = g.ply >= g.rules.maxPlies ? 0 : -g.evaluate();
    else score = -negamax(g, depth - 1, -beta, -alpha, ply + 1, stats);
    g.undo(m, cap);
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

/**
 * Score every root move that is within `tol` of the best one.
 * Returns [{ move, score }] for those moves, best first.
 */
export function rootScores(g, depth, tol, stats = { nodes: 0 }) {
  const moves = orderMoves(g, g.moves());
  const scored = [];
  let best = -Infinity;
  for (const m of moves) {
    const cap = g.make(m);
    let score;
    if (g.winReason(m)) score = WIN - 1;
    else if (depth <= 1) score = g.ply >= g.rules.maxPlies ? 0 : -g.evaluate();
    else {
      const floor = best === -Infinity ? -Infinity : best - tol - 1e-9;
      score = -negamax(g, depth - 1, -Infinity, -floor, 1, stats);
    }
    g.undo(m, cap);
    if (score > best) best = score;
    scored.push({ move: m, score });
  }
  return scored.filter((s) => s.score >= best - tol - 1e-9).sort((a, b) => b.score - a.score);
}

/**
 * An agent is { depth, tol, openTol }. It searches `depth` plies and picks at
 * random among moves within `tol` of the best score (`openTol` for each
 * side's first move, so games do not all repeat the same opening).
 */
export function chooseMove(g, agent, rng, stats) {
  const tol = g.ply < 2 ? agent.openTol ?? 0.3 : agent.tol ?? 0.03;
  const cands = rootScores(g, agent.depth, tol, stats);
  return cands[Math.floor(rng() * cands.length)].move;
}

export const AGENTS = {
  d1: { depth: 1, tol: 0.03, openTol: 0.3 },
  d2: { depth: 2, tol: 0.03, openTol: 0.3 },
  d3: { depth: 3, tol: 0.03, openTol: 0.3 },
  d4: { depth: 4, tol: 0.03, openTol: 0.3 },
};

export function squareName(i, n) {
  return 'abcdefgh'[i % n] + (((i / n) | 0) + 1);
}

export function moveName(g, m) {
  const to = m >> 6;
  return squareName(m & 63, g.n) + (g.board[to] ? 'x' : '-') + squareName(to, g.n);
}

/**
 * Play one full game and return its trace: every move, the result and the
 * reason the game ended.
 */
export function playGame(rules, whiteName, blackName, seed) {
  const g = new Game(rules);
  const rng = makeRng(seed);
  const agents = { 1: AGENTS[whiteName], '-1': AGENTS[blackName] };
  const stats = { nodes: 0 };
  const moves = [];
  let result = 'draw';
  let reason = 'move-limit';
  for (;;) {
    if (g.ply >= g.rules.maxPlies) break;
    const legal = g.moves();
    if (legal.length === 0) {
      result = g.side === 1 ? 'black' : 'white';
      reason = 'no-moves';
      break;
    }
    const m = chooseMove(g, agents[g.side], rng, stats);
    moves.push(moveName(g, m));
    g.make(m);
    const why = g.winReason(m);
    if (why) {
      result = g.side === 1 ? 'black' : 'white';
      reason = why;
      break;
    }
  }
  return { rules: ruleId(g.rules), white: whiteName, black: blackName, seed, result, reason, plies: moves.length,
           nodes: stats.nodes, moves };
}
