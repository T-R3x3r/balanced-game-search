/**
 * Rules engine for a family of two-player army games on a hexagonal board.
 *
 * Each side has a front row of Soldiers and a back row of Captains and Scouts
 * (plus a Leader in the centre when the win rule is "leader"). Black's army is
 * White's rotated by 180 degrees, so the only difference between the sides is
 * that White moves first.
 *
 * What each piece type can do is a combination of basic moves (ATOMS): steps,
 * slides, jumps and hops on the hex grid. A rule set picks a combination for
 * each of the three piece types (1,023 possibilities each), the board size and
 * the win rule. The same file runs in Node (the evals) and in the browser (the page).
 */

/** Axial hex directions (pointy-top, r grows downward). Index d and (d + 3) % 6 are opposite. */
export const HEX_DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
/** Diagonal directions: between two neighbouring directions. DIAGS[d] lies between HEX_DIRS[d] and HEX_DIRS[d+1]. */
export const HEX_DIAGS = HEX_DIRS.map(([q, r], d) => {
  const [q2, r2] = HEX_DIRS[(d + 1) % 6];
  return [q + q2, r + r2];
});
/** Jumps: two steps in one direction, then one step turning left or right. */
const JUMPS = HEX_DIRS.flatMap(([q, r], d) => [-1, 1].map((t) => {
  const [q2, r2] = HEX_DIRS[(d + t + 6) % 6];
  return [2 * q + q2, 2 * r + r2];
}));

// For White (bottom edge), "ahead" is up the board: NE (1,-1) and NW (0,-1)
// are the two cells ahead, and the diagonal (1,-2) points straight ahead.
// Black uses the same moves rotated by 180 degrees.
const AHEAD = [[1, -1], [0, -1]];
const BEHIND = [[-1, 1], [0, 1]];
const SIDEWAYS = [[1, 0], [-1, 0]];
const STRAIGHT = [[1, -2]];

/**
 * Basic moves. A piece type is a bitmask over these. Each entry has a short
 * label, a sentence, and lists
 * [dq, dr] offsets for White, whether the move slides (repeats until
 * blocked) and whether it is a hop (needs a piece of either colour on the
 * neighbouring cell it passes over). Every move can capture by landing on an
 * enemy piece.
 */
export const ATOMS = [
  { key: 'step', label: 'Step', text: 'one step to any neighbouring cell', offsets: HEX_DIRS, slide: false },
  { key: 'ahead', label: 'Step ahead', text: 'one step to either cell ahead', offsets: AHEAD, slide: false },
  { key: 'side', label: 'Step sideways', text: 'one step sideways', offsets: SIDEWAYS, slide: false },
  { key: 'diag', label: 'Diagonal step', text: 'one diagonal step (between two neighbouring cells)', offsets: HEX_DIAGS, slide: false },
  { key: 'straight', label: 'Diagonal ahead', text: 'one diagonal step straight ahead', offsets: STRAIGHT, slide: false },
  { key: 'line', label: 'Slide on lines', text: 'slides any distance along the six lines', offsets: HEX_DIRS, slide: true },
  { key: 'diagline', label: 'Slide on diagonals', text: 'slides any distance along the six diagonals', offsets: HEX_DIAGS, slide: true },
  { key: 'jump', label: 'Jump', text: 'a jump: two cells in one direction and one to the side, over any piece', offsets: JUMPS, slide: false },
  { key: 'hop', label: 'Hop', text: 'a hop over a neighbouring piece (either colour) to the cell right behind it',
    offsets: HEX_DIRS.map(([q, r]) => [2 * q, 2 * r]), slide: false, hop: true },
  { key: 'back', label: 'Step back', text: 'one step to either cell behind', offsets: BEHIND, slide: false },
];
export const FULL_MASK = (1 << ATOMS.length) - 1;
export const ROLES = ['soldier', 'captain', 'scout'];
export const ROLE_NAMES = { soldier: 'Soldier', captain: 'Captain', scout: 'Scout', leader: 'Leader' };

/** The search space: every rule set picks one value per parameter. Move sets are bitmasks 1..1023. */
export const PARAM_SPACE = {
  radius: [3, 4],
  win: ['leader', 'edge'],
  soldier: 'mask',
  captain: 'mask',
  scout: 'mask',
};
export const PARAM_KEYS = Object.keys(PARAM_SPACE);

/** A random value for one parameter. Move sets start small: 1 to 3 basic moves. */
export function randomParam(key, rng) {
  const space = PARAM_SPACE[key];
  if (space !== 'mask') return space[Math.floor(rng() * space.length)];
  let mask = 0;
  const atoms = 1 + Math.floor(rng() * 3);
  while (bitCount(mask) < atoms) mask |= 1 << Math.floor(rng() * ATOMS.length);
  return mask;
}

/** A nearby value for one parameter: a move set gains or loses one basic move. */
export function mutateParam(key, value, rng) {
  if (PARAM_SPACE[key] !== 'mask') return randomParam(key, rng);
  for (;;) {
    const next = value ^ (1 << Math.floor(rng() * ATOMS.length));
    if (next !== 0) return next;
  }
}

function bitCount(m) {
  let k = 0;
  for (; m; m &= m - 1) k++;
  return k;
}
export const DEFAULT_MAX_PLIES = 160;

const hex3 = (n) => n.toString(16).padStart(3, '0');

/** Stable id for a rule set, for example "r4-leader-s003-c021-x080" (move sets in hex). */
export function ruleId(r) {
  return `r${r.radius}-${r.win}-s${hex3(r.soldier)}-c${hex3(r.captain)}-x${hex3(r.scout)}`;
}

export function parseRuleId(id) {
  const [radius, win, s, c, x] = id.split('-');
  return normalizeRules({ radius: Number(radius.slice(1)), win, soldier: parseInt(s.slice(1), 16),
                          captain: parseInt(c.slice(1), 16), scout: parseInt(x.slice(1), 16) });
}

export function normalizeRules(r) {
  return { radius: r.radius, win: r.win, soldier: r.soldier, captain: r.captain, scout: r.scout,
           maxPlies: r.maxPlies ?? DEFAULT_MAX_PLIES };
}

export function isValidRules(r) {
  const okMask = (m) => Number.isInteger(m) && m >= 1 && m <= FULL_MASK;
  return PARAM_SPACE.radius.includes(r.radius) && PARAM_SPACE.win.includes(r.win) &&
    okMask(r.soldier) && okMask(r.captain) && okMask(r.scout);
}

/** The atoms in a move-set mask, in plain language. */
export function maskText(mask) {
  return ATOMS.filter((_, i) => mask & (1 << i)).map((a) => a.text);
}

/** Plain-language rules, one line per item. */
export function describeRules(r) {
  const geo = hexBoard(r.radius);
  const setup = startPosition(r);
  const count = (role) => {
    const k = setup.filter((p) => p.side === 1 && p.role === role).length;
    return `${k} ${ROLE_NAMES[role]}${k === 1 ? '' : 's'}`;
  };
  const lines = [
    `Hexagonal board with ${geo.size} cells (${r.radius + 1} cells per side). White starts at the bottom and moves first.`,
    `Each side starts with ${count('soldier')} in front and ${count('captain')}, ` +
      `${count('scout')}${r.win === 'leader' ? ' and 1 Leader' : ''} behind them. ` +
      "Black's army is White's turned around.",
  ];
  for (const role of ROLES) lines.push(`${ROLE_NAMES[role]}: ${maskText(r[role]).join('; or ')}.`);
  if (r.win === 'leader') lines.push('Leader: one step to any neighbouring cell.');
  lines.push('A piece captures by moving onto an enemy piece. Sliding pieces stop at the first piece in their way.');
  lines.push(r.win === 'leader' ? 'Win by capturing the enemy Leader.'
                                : "Win by moving any piece onto the far edge (the enemy's back row).");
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

const boards = new Map();

/**
 * Board geometry for a radius: cells as axial [q, r], a lookup from [q, r]
 * to the cell index, and short cell names. Rows are lettered from the top (a)
 * and cells numbered from the left (1).
 */
export function hexBoard(radius) {
  if (boards.has(radius)) return boards.get(radius);
  const cells = [];
  for (let r = -radius; r <= radius; r++) {
    for (let q = -radius; q <= radius; q++) if (Math.abs(q + r) <= radius) cells.push([q, r]);
  }
  const index = new Map(cells.map(([q, r], i) => [`${q},${r}`, i]));
  const at = (q, r) => index.get(`${q},${r}`) ?? -1;
  const names = [];
  const rowCount = {};
  for (const [, r] of cells) {
    rowCount[r] = (rowCount[r] || 0) + 1;
    names.push('abcdefghi'[r + radius] + rowCount[r]);
  }
  const board = { radius, cells, at, names, size: cells.length };
  boards.set(radius, board);
  return board;
}

/**
 * Start position for White (bottom two rows); Black is the 180-degree turn.
 * Back row: Scouts at both ends, Captains inside them, Leader (or a Captain)
 * in the centre. Front row: Soldiers.
 */
export function startPosition(r) {
  const geo = hexBoard(r.radius);
  const R = r.radius;
  const back = geo.cells.map((c, i) => [c, i]).filter(([[, rr]]) => rr === R).map(([, i]) => i);
  const front = geo.cells.map((c, i) => [c, i]).filter(([[, rr]]) => rr === R - 1).map(([, i]) => i);
  const pieces = [];
  // On an even back row the Leader takes the left of the two centre cells;
  // the 180-degree turn keeps the two armies identical.
  const mid = Math.floor((back.length - 1) / 2);
  back.forEach((cell, k) => {
    let role = 'captain';
    if (k === 0 || k === back.length - 1) role = 'scout';
    if (k === mid) role = r.win === 'leader' ? 'leader' : 'captain';
    pieces.push({ side: 1, role, cell });
  });
  for (const cell of front) pieces.push({ side: 1, role: 'soldier', cell });
  const turned = pieces.map((p) => {
    const [q, rr] = geo.cells[p.cell];
    return { side: -1, role: p.role, cell: geo.at(-q, -rr) };
  });
  return [...pieces, ...turned];
}

export const WIN = 10000;
const ROLE_CODES = { soldier: 1, captain: 2, scout: 3, leader: 4 };
export const CODE_ROLES = ['', 'soldier', 'captain', 'scout', 'leader'];

/** Mutable game state with make/undo, used by both the UI and the search. */
export class Game {
  constructor(rules) {
    this.rules = normalizeRules(rules);
    const r = this.rules;
    this.geo = hexBoard(r.radius);
    const geo = this.geo;
    this.n = geo.size;
    this.board = new Int8Array(this.n);
    this.side = 1;
    this.ply = 0;
    const masks = { 1: r.soldier, 2: r.captain, 3: r.scout, 4: 1 };
    // moveTable[side][code][cell] = list of rays; a ray is a list of cells to
    // try in order (a slide stops at the first occupied cell).
    // hopTable[side][code][cell] = list of [over, to]: the hop needs a piece on `over`.
    this.moveTable = {};
    this.hopTable = {};
    for (const side of [1, -1]) {
      this.moveTable[side] = [null];
      this.hopTable[side] = [null];
      for (let code = 1; code <= 4; code++) {
        const perCell = [];
        const hopsPerCell = [];
        for (let i = 0; i < this.n; i++) {
          const [q, rr] = geo.cells[i];
          const rays = [];
          const hops = [];
          ATOMS.forEach((atom, a) => {
            if (!(masks[code] & (1 << a))) return;
            for (const [dq0, dr0] of atom.offsets) {
              const dq = dq0 * side;
              const dr = dr0 * side;
              if (atom.hop) {
                const over = geo.at(q + dq / 2, rr + dr / 2);
                const to = geo.at(q + dq, rr + dr);
                if (over >= 0 && to >= 0) hops.push([over, to]);
                continue;
              }
              const ray = [];
              let cq = q + dq;
              let cr = rr + dr;
              for (;;) {
                const j = geo.at(cq, cr);
                if (j < 0) break;
                ray.push(j);
                if (!atom.slide) break;
                cq += dq;
                cr += dr;
              }
              if (ray.length) rays.push(ray);
            }
          });
          perCell.push(rays);
          hopsPerCell.push(hops);
        }
        this.moveTable[side].push(perCell);
        this.hopTable[side].push(hopsPerCell);
      }
    }
    this.goalRow = { 1: -r.radius, '-1': r.radius };
    this.value = [0, 0, 0, 0, 0];
    for (let code = 1; code <= 4; code++) this.value[code] = 1 + 0.08 * reach(masks[code]);
    for (const p of startPosition(r)) this.board[p.cell] = ROLE_CODES[p.role] * p.side;
    this.leaders = { 1: r.win === 'leader' ? 1 : 0, '-1': r.win === 'leader' ? 1 : 0 };
  }

  clone() {
    const g = Object.create(Game.prototype);
    Object.assign(g, this);
    g.board = this.board.slice();
    g.leaders = { ...this.leaders };
    return g;
  }

  /** Legal moves for the side to move, each encoded as from | (to << 7). */
  moves() {
    const { board, side } = this;
    const table = this.moveTable[side];
    const hopTable = this.hopTable[side];
    const out = [];
    for (let i = 0; i < board.length; i++) {
      const v = board[i];
      if (v === 0 || (v > 0 ? 1 : -1) !== side) continue;
      const code = v > 0 ? v : -v;
      for (const [over, to] of hopTable[code][i]) {
        const t = board[to];
        if (board[over] !== 0 && (t === 0 || (t > 0 ? 1 : -1) !== side)) out.push(i | (to << 7));
      }
      const rays = table[code][i];
      for (const ray of rays) {
        for (const j of ray) {
          const t = board[j];
          if (t === 0) {
            out.push(i | (j << 7));
            continue;
          }
          if ((t > 0 ? 1 : -1) !== side) out.push(i | (j << 7));
          break;
        }
      }
    }
    // Several atoms can reach the same cell; keep each move once.
    return out.length > 1 ? [...new Set(out)] : out;
  }

  /** Play a move; returns the captured piece code (0 if none) for undo. */
  make(m) {
    const from = m & 127;
    const to = m >> 7;
    const captured = this.board[to];
    this.board[to] = this.board[from];
    this.board[from] = 0;
    if (captured === 4 || captured === -4) this.leaders[captured > 0 ? 1 : -1]--;
    this.side = -this.side;
    this.ply++;
    return captured;
  }

  undo(m, captured) {
    const from = m & 127;
    const to = m >> 7;
    this.side = -this.side;
    this.ply--;
    this.board[from] = this.board[to];
    this.board[to] = captured;
    if (captured === 4 || captured === -4) this.leaders[captured > 0 ? 1 : -1]++;
  }

  /** After make(m): "leader" or "edge" when the side that just moved won, else "". */
  winReason(m) {
    const mover = -this.side;
    if (this.rules.win === 'leader') return this.leaders[this.side] === 0 ? 'leader' : '';
    const to = m >> 7;
    return this.geo.cells[to][1] === this.goalRow[mover] ? 'edge' : '';
  }

  /** Static evaluation from the side to move's point of view. */
  evaluate() {
    const { board } = this;
    const R = this.rules.radius;
    const edge = this.rules.win === 'edge';
    let s = 0;
    for (let i = 0; i < board.length; i++) {
      const v = board[i];
      if (v === 0) continue;
      const code = v > 0 ? v : -v;
      let val = code === 4 ? 0 : this.value[code];
      if (edge) {
        const row = this.geo.cells[i][1];
        const prog = (v > 0 ? R - row : row + R) / (2 * R);
        val += 1.2 * prog * prog;
      }
      s += v > 0 ? val : -val;
    }
    return s * this.side;
  }
}

/** Cells a move set reaches from the centre of an empty radius-4 board; a hop counts for half. */
function reach(mask) {
  const geo = hexBoard(4);
  const targets = new Set();
  let hops = 0;
  ATOMS.forEach((atom, a) => {
    if (!(mask & (1 << a))) return;
    for (const [dq, dr] of atom.offsets) {
      if (atom.hop) {
        hops += 0.5;
        continue;
      }
      let q = dq;
      let r = dr;
      while (geo.at(q, r) >= 0) {
        targets.add(geo.at(q, r));
        if (!atom.slide) break;
        q += dq;
        r += dr;
      }
    }
  });
  return targets.size + hops;
}

/** Order moves: captures of valuable pieces first, then the rest. */
function orderMoves(g, moves) {
  const keyed = moves.map((m) => {
    const cap = g.board[m >> 7];
    let key = 0;
    if (cap) key = cap === 4 || cap === -4 ? 1000 : 100 + g.value[cap > 0 ? cap : -cap];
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

/** "f3-e3" for a move, "f3xe3" for a capture. */
export function moveName(g, m) {
  const to = m >> 7;
  return g.geo.names[m & 127] + (g.board[to] ? 'x' : '-') + g.geo.names[to];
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
    if (g.moves().length === 0) {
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
