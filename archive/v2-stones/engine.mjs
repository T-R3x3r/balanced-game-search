/**
 * Rules engine for a family of two-player stone games on a hexagonal board.
 *
 * The board starts empty. Each player holds a number of stones in hand. On a
 * turn a player either places a stone from hand on any empty cell, or moves
 * one of their stones on the board. Stones are captured by trapping them
 * (sandwich or surround, depending on the rule set). The first player to reach
 * the capture target wins. White moves first; Black may start with captures
 * already counted (komi) and may win ties at the move limit, to make up for
 * moving second.
 *
 * A rule set fixes: board radius, stones in hand, how stones move, the capture
 * rule, the capture target, the komi and the tie rule. The same file runs in Node (the
 * evals) and in the browser (the playable page).
 */

/** The search space: every rule set picks one value per parameter. */
export const PARAM_SPACE = {
  radius: [3],
  hand: [6, 8, 10, 12],
  move: ['step', 'slide', 'jump'],
  capture: ['sandwich', 'surround'],
  target: [2, 3, 4, 5],
  komi: [0, 1],
  tie: ['draw', 'black'],
};
export const PARAM_KEYS = Object.keys(PARAM_SPACE);
export const DEFAULT_MAX_PLIES = 100;

/** Stable id for a rule set, for example "r3-h8-step-sandwich-t3-k0-draw". */
export function ruleId(r) {
  return `r${r.radius}-h${r.hand}-${r.move}-${r.capture}-t${r.target}-k${r.komi}-${r.tie}`;
}

/** Parse a rule id back into a rule set. */
export function parseRuleId(id) {
  const [radius, hand, move, capture, target, komi, tie] = id.split('-');
  return normalizeRules({ radius: Number(radius.slice(1)), hand: Number(hand.slice(1)), move, capture,
                          target: Number(target.slice(1)), komi: Number(komi.slice(1)), tie });
}

export function normalizeRules(r) {
  return { radius: r.radius, hand: r.hand, move: r.move, capture: r.capture, target: r.target, komi: r.komi,
           tie: r.tie ?? 'draw', maxPlies: r.maxPlies ?? DEFAULT_MAX_PLIES };
}

/** True when every parameter has a value from PARAM_SPACE and the komi is below the target. */
export function isValidRules(r) {
  return PARAM_KEYS.every((k) => PARAM_SPACE[k].includes(r[k])) && r.komi < r.target;
}

const MOVE_TEXT = {
  step: 'one step to a neighbouring empty cell',
  slide: 'any distance in a straight line, until the next stone or the edge',
  jump: 'one step to a neighbouring empty cell, or a jump over one neighbouring stone (either colour) to the empty cell right behind it',
};

/** Plain-language rules, one line per item. */
export function describeRules(r) {
  const cells = 3 * r.radius * (r.radius + 1) + 1;
  const lines = [
    `Hexagonal board with ${cells} cells (${r.radius + 1} cells per side). The board starts empty. White moves first.`,
    `Each player has ${r.hand} stones in hand.`,
    'On your turn, do one of two things: place a stone from your hand on any empty cell, ' +
      `or move one of your stones on the board ${MOVE_TEXT[r.move]}.`,
  ];
  if (r.capture === 'sandwich') {
    lines.push('Capture: when your stone lands next to an enemy stone and your own stone is directly behind it ' +
               'on the same line, the enemy stone is removed. One stone can capture in several directions at once.');
  } else {
    lines.push('Capture: an enemy group (stones joined through neighbouring cells) with no empty neighbouring ' +
               'cell is removed, as in Go. If your own group has no empty neighbouring cell after your move, ' +
               'it is removed too, but that does not count as a capture.');
  }
  lines.push(`The first player to capture ${r.target} stones wins.` +
             (r.komi ? ` Black starts with ${r.komi} capture already counted, to make up for moving second.` : ''));
  lines.push(`If you cannot move, you lose. After ${r.maxPlies} moves in total, more captures wins, ` +
             'then more stones on the board; if both are equal, ' +
             (r.tie === 'black' ? 'Black wins (Black moved second).' : 'the game is a draw.'));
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

/** Axial hex directions; direction d and (d + 3) % 6 are opposite. */
export const HEX_DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

const boards = new Map();

/**
 * Board geometry for a radius: cells as axial [q, r], neighbours per
 * direction (-1 off the board) and a short name per cell. Rows are lettered
 * from the top (a) and cells numbered from the left (1).
 */
export function hexBoard(radius) {
  if (boards.has(radius)) return boards.get(radius);
  const cells = [];
  for (let r = -radius; r <= radius; r++) {
    for (let q = -radius; q <= radius; q++) if (Math.abs(q + r) <= radius) cells.push([q, r]);
  }
  const index = new Map(cells.map(([q, r], i) => [`${q},${r}`, i]));
  const nbr = cells.map(([q, r]) => HEX_DIRS.map(([dq, dr]) => index.get(`${q + dq},${r + dr}`) ?? -1));
  const names = [];
  const rowCount = {};
  for (const [, r] of cells) {
    rowCount[r] = (rowCount[r] || 0) + 1;
    names.push('abcdefghi'[r + radius] + rowCount[r]);
  }
  const board = { radius, cells, nbr, names, size: cells.length };
  boards.set(radius, board);
  return board;
}

export const WIN = 10000;

/** Mutable game state with make/undo, used by both the UI and the search. */
export class Game {
  constructor(rules) {
    this.rules = normalizeRules(rules);
    this.geo = hexBoard(this.rules.radius);
    this.nbr = this.geo.nbr;
    this.board = new Int8Array(this.geo.size);
    this.side = 1;
    this.ply = 0;
    this.hand = { 1: this.rules.hand, '-1': this.rules.hand };
    this.caps = { 1: 0, '-1': this.rules.komi };
    this.stones = { 1: 0, '-1': 0 };
    this.mark = new Int32Array(this.geo.size);
    this.stamp = 0;
  }

  clone() {
    const g = Object.create(Game.prototype);
    Object.assign(g, this);
    g.board = this.board.slice();
    g.mark = new Int32Array(this.geo.size);
    g.hand = { ...this.hand };
    g.caps = { ...this.caps };
    g.stones = { ...this.stones };
    return g;
  }

  /**
   * Legal moves for the side to move. A move is (from + 1) | (to << 7);
   * from + 1 = 0 means a placement from hand.
   */
  moves() {
    const { board, nbr, side } = this;
    const out = [];
    if (this.hand[side] > 0) for (let i = 0; i < board.length; i++) if (board[i] === 0) out.push(i << 7);
    const mode = this.rules.move;
    for (let i = 0; i < board.length; i++) {
      if (board[i] !== side) continue;
      const ns = nbr[i];
      for (let d = 0; d < 6; d++) {
        let j = ns[d];
        if (j < 0) continue;
        if (mode === 'slide') {
          while (j >= 0 && board[j] === 0) {
            out.push((i + 1) | (j << 7));
            j = nbr[j][d];
          }
        } else if (board[j] === 0) {
          out.push((i + 1) | (j << 7));
        } else if (mode === 'jump') {
          const k = nbr[j][d];
          if (k >= 0 && board[k] === 0) out.push((i + 1) | (k << 7));
        }
      }
    }
    return out;
  }

  /** Flood-fill the group at cell i; returns [cells, liberties]. */
  group(i) {
    const color = this.board[i];
    const stamp = ++this.stamp;
    const cells = [i];
    let libs = 0;
    this.mark[i] = stamp;
    for (let k = 0; k < cells.length; k++) {
      for (const j of this.nbr[cells[k]]) {
        if (j < 0 || this.mark[j] === stamp) continue;
        this.mark[j] = stamp;
        if (this.board[j] === 0) libs++;
        else if (this.board[j] === color) cells.push(j);
      }
    }
    return [cells, libs];
  }

  /**
   * Play a move. Returns the undo record: removed stones as (cell + 1) * owner.
   * Enemy stones removed count as captures; own stones removed (surround rule,
   * no liberties left) do not.
   */
  make(m) {
    const from = (m & 127) - 1;
    const to = m >> 7;
    const side = this.side;
    const { board, nbr } = this;
    if (from < 0) {
      this.hand[side]--;
      this.stones[side]++;
    } else {
      board[from] = 0;
    }
    board[to] = side;
    const removed = [];
    if (this.rules.capture === 'sandwich') {
      for (let d = 0; d < 6; d++) {
        const a = nbr[to][d];
        if (a < 0 || board[a] !== -side) continue;
        const b = nbr[a][d];
        if (b >= 0 && board[b] === side) removed.push(a);
      }
    } else {
      for (const a of nbr[to]) {
        if (a < 0 || board[a] !== -side) continue;
        const [cells, libs] = this.group(a);
        if (libs === 0) for (const c of cells) if (!removed.includes(c)) removed.push(c);
      }
    }
    const undo = [];
    for (const c of removed) {
      board[c] = 0;
      this.stones[-side]--;
      this.caps[side]++;
      undo.push((c + 1) * -side);
    }
    if (this.rules.capture === 'surround') {
      const [own, libs] = this.group(to);
      if (libs === 0) {
        for (const c of own) {
          board[c] = 0;
          this.stones[side]--;
          undo.push((c + 1) * side);
        }
      }
    }
    this.side = -side;
    this.ply++;
    return undo;
  }

  undo(m, undo) {
    const from = (m & 127) - 1;
    const to = m >> 7;
    this.side = -this.side;
    this.ply--;
    const side = this.side;
    for (const e of undo) {
      const owner = e > 0 ? 1 : -1;
      const c = Math.abs(e) - 1;
      this.board[c] = owner;
      this.stones[owner]++;
      if (owner !== side) this.caps[side]--;
    }
    this.board[to] = 0;
    if (from < 0) {
      this.hand[side]++;
      this.stones[side]--;
    } else {
      this.board[from] = side;
    }
  }

  /** After make(m): "captures" when the side that just moved reached the target, else "". */
  winReason() {
    return this.caps[-this.side] >= this.rules.target ? 'captures' : '';
  }

  /** Result at the ply limit: 1 (White), -1 (Black) or 0 (draw). */
  limitResult() {
    const c = this.caps[1] - this.caps[-1];
    if (c) return Math.sign(c);
    const s = Math.sign(this.stones[1] - this.stones[-1]);
    if (s) return s;
    return this.rules.tie === 'black' ? -1 : 0;
  }

  /** Static evaluation from the side to move's point of view. */
  evaluate() {
    const { board, nbr } = this;
    let s = 3 * (this.caps[1] - this.caps[-1]) + (this.stones[1] - this.stones[-1]) + 0.9 * (this.hand[1] - this.hand[-1]);
    if (this.rules.capture === 'sandwich') {
      // A stone with an enemy on one side and an empty cell on the other can be sandwiched next turn.
      for (let i = 0; i < board.length; i++) {
        const v = board[i];
        if (!v) continue;
        const ns = nbr[i];
        for (let d = 0; d < 3; d++) {
          const a = ns[d];
          const b = ns[d + 3];
          if (a < 0 || b < 0) continue;
          if ((board[a] === -v && board[b] === 0) || (board[b] === -v && board[a] === 0)) {
            s -= 0.4 * v;
            break;
          }
        }
      }
    } else {
      // Groups with one liberty left can be captured next turn.
      const seen = new Uint8Array(board.length);
      for (let i = 0; i < board.length; i++) {
        if (!board[i] || seen[i]) continue;
        const [cells, libs] = this.group(i);
        for (const c of cells) seen[c] = 1;
        if (libs === 1) s -= 0.5 * cells.length * board[i];
      }
    }
    return s * this.side;
  }
}

/** Order moves: moves that touch enemy stones first. */
function orderMoves(g, moves) {
  const { board, nbr, side } = g;
  const keyed = moves.map((m) => {
    const to = m >> 7;
    let key = 0;
    for (const j of nbr[to]) {
      if (j < 0) continue;
      if (board[j] === -side) key += 3;
      else if (board[j] === side) key += 1;
    }
    return [key, m];
  });
  keyed.sort((a, b) => b[0] - a[0]);
  return keyed.map((k) => k[1]);
}

function terminalAtLimit(g) {
  const r = g.limitResult();
  return r === 0 ? 0 : r * g.side * (WIN / 2);
}

function negamax(g, depth, alpha, beta, ply, stats) {
  stats.nodes++;
  if (g.ply >= g.rules.maxPlies) return terminalAtLimit(g);
  const moves = g.moves();
  if (moves.length === 0) return -(WIN - ply);
  let best = -Infinity;
  for (const m of orderMoves(g, moves)) {
    const u = g.make(m);
    let score;
    if (g.winReason()) score = WIN - ply - 1;
    else if (depth <= 1) score = g.ply >= g.rules.maxPlies ? -terminalAtLimit(g) : -g.evaluate();
    else score = -negamax(g, depth - 1, -beta, -alpha, ply + 1, stats);
    g.undo(m, u);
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
    const u = g.make(m);
    let score;
    if (g.winReason()) score = WIN - 1;
    else if (depth <= 1) score = g.ply >= g.rules.maxPlies ? -terminalAtLimit(g) : -g.evaluate();
    else {
      const floor = best === -Infinity ? -Infinity : best - tol - 1e-9;
      score = -negamax(g, depth - 1, -Infinity, -floor, 1, stats);
    }
    g.undo(m, u);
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

/** "c4" for a placement, "c4-d5" for a move; " x2" marks stones captured. */
export function moveName(g, m) {
  const from = (m & 127) - 1;
  const to = m >> 7;
  const names = g.geo.names;
  return from < 0 ? names[to] : `${names[from]}-${names[to]}`;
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
    if (g.ply >= g.rules.maxPlies) {
      const r = g.limitResult();
      if (r) result = r === 1 ? 'white' : 'black';
      break;
    }
    if (g.moves().length === 0) {
      result = g.side === 1 ? 'black' : 'white';
      reason = 'no-moves';
      break;
    }
    const m = chooseMove(g, agents[g.side], rng, stats);
    const name = moveName(g, m);
    const before = g.caps[g.side];
    g.make(m);
    const taken = g.caps[-g.side] - before;
    moves.push(taken ? `${name}x${taken}` : name);
    if (g.winReason()) {
      result = g.side === 1 ? 'black' : 'white';
      reason = 'captures';
      break;
    }
  }
  return { rules: ruleId(g.rules), white: whiteName, black: blackName, seed, result, reason, plies: moves.length,
           captures: { white: g.caps[1], black: g.caps[-1] }, nodes: stats.nodes, moves };
}
