/**
 * Parameter search over rule sets, then a final eval of the best candidates.
 *
 *   node search.mjs
 *
 * 1. Screen: play each rule set at several agent strengths and score it
 *    (balance, draws, skill, opening variety).
 * 2. Evolve: keep the best rule sets, mutate and cross them, screen again.
 * 3. Final: re-measure the top candidates on fresh seeds with more games, so
 *    the reported numbers are not inflated by the selection.
 *
 * Every game is saved as a trace (JSONL) under traces/. Results go to results/.
 * confirm.mjs then re-tests the closest finalists and picks the game.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { Game, PARAM_KEYS, isValidRules, makeRng, mutateParam, normalizeRules, parseRuleId, randomParam, rootScores,
  ruleId } from './engine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_TRACES = path.join(HERE, 'traces');
const OUT_RESULTS = path.join(HERE, 'results');

export const CONFIG = {
  seed: 20261203,
  population: 48,
  generations: 8,
  keep: 12,
  children: 32,
  finalists: 6,
  // Matches per rule set during the search: [name, agent A, agent B, games].
  // Equal agents measure balance; unequal agents (colours alternated) measure skill.
  screen: [['eq-d1', 'd1', 'd1', 100], ['eq-d2', 'd2', 'd2', 120], ['eq-d3', 'd3', 'd3', 100],
           ['skill-d3-d1', 'd3', 'd1', 40], ['skill-d3-d2', 'd3', 'd2', 40]],
  // Matches per finalist, on fresh seeds.
  final: [['eq-d1', 'd1', 'd1', 600], ['eq-d2', 'd2', 'd2', 1000], ['eq-d3', 'd3', 'd3', 1000],
          ['skill-d2-d1', 'd2', 'd1', 300], ['skill-d3-d1', 'd3', 'd1', 300], ['skill-d3-d2', 'd3', 'd2', 300]],
};

// ── Worker pool ─────────────────────────────────────────────────────────────
export class Pool {
  constructor(size) {
    this.workers = Array.from({ length: size }, () => new Worker(new URL('./worker.mjs', import.meta.url)));
  }

  /** Run tasks in batches across the workers; resolves with results in task order. */
  run(tasks, batch = 4) {
    const batches = [];
    for (let i = 0; i < tasks.length; i += batch) batches.push(tasks.slice(i, i + batch));
    const results = new Array(batches.length);
    let next = 0;
    let done = 0;
    return new Promise((resolve, reject) => {
      if (batches.length === 0) resolve([]);
      const feed = (w) => {
        if (next >= batches.length) return;
        const id = next++;
        w.postMessage({ id, tasks: batches[id] });
      };
      for (const w of this.workers) {
        w.removeAllListeners('message');
        w.removeAllListeners('error');
        w.on('message', ({ id, out }) => {
          results[id] = out;
          done++;
          if (done === batches.length) resolve(results.flat());
          else feed(w);
        });
        w.on('error', reject);
        feed(w);
      }
    });
  }

  close() {
    for (const w of this.workers) w.terminate();
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────
export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Games for one rule set. Colours alternate for unequal matches. */
export function tasksFor(id, matches, phase) {
  const tasks = [];
  for (const [match, a, b, games] of matches) {
    for (let k = 0; k < games; k++) {
      const swap = a !== b && k % 2 === 1;
      tasks.push({ rules: id, match, white: swap ? b : a, black: swap ? a : b,
                   seed: hash(`${phase}|${id}|${match}|${k}`) });
    }
  }
  return tasks;
}

/** 95% Wilson interval for a proportion (draws count as half). */
export function interval(p, n) {
  const z = 1.96;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [c - h, c + h];
}

export function summarize(id, traces, matches) {
  const m = {};
  for (const [match, a, b] of matches) {
    const games = traces.filter((t) => t.match === match);
    const n = games.length;
    const white = games.filter((t) => t.result === 'white').length;
    const black = games.filter((t) => t.result === 'black').length;
    const draw = n - white - black;
    const plies = games.reduce((s, t) => s + t.plies, 0) / n;
    const reasons = {};
    for (const t of games) reasons[t.reason] = (reasons[t.reason] || 0) + 1;
    const row = { n, white, black, draw, drawRate: draw / n, avgPlies: plies, reasons };
    if (a === b) {
      row.whiteScore = (white + draw / 2) / n;
      row.ci = interval(row.whiteScore, n);
    } else {
      // Score of agent `a` (the stronger one), whichever colour it played.
      const strong = games.reduce((s, t) => {
        if (t.result === 'draw') return s + 0.5;
        return s + ((t.result === 'white') === (t.white === a) ? 1 : 0);
      }, 0);
      row.strongScore = strong / n;
      row.ci = interval(row.strongScore, n);
    }
    m[match] = row;
  }
  const g = new Game(parseRuleId(id));
  m.viableOpenings = rootScores(g, 2, 0.25).length;
  m.legalOpenings = g.moves().length;
  return m;
}

/**
 * Higher is better. Balance at every measured strength dominates; draws cost
 * points; the stronger agent must beat the weaker ones (skill matters).
 */
export function fitness(m, eq = ['eq-d1', 'eq-d2', 'eq-d3'], skills = ['skill-d3-d1', 'skill-d3-d2']) {
  const imbalance = Math.max(...eq.map((k) => Math.abs(m[k].whiteScore - 0.5)));
  const draws = eq.reduce((s, k) => s + m[k].drawRate, 0) / eq.length;
  const skill = skills.reduce((s, k) => s + (m[k].strongScore - 0.5), 0) / skills.length;
  const short = m[eq[eq.length - 1]].avgPlies < 12 ? 0.3 : 0;
  return 1 - 3 * imbalance - 1.2 * draws + skill + 0.01 * Math.min(m.viableOpenings, 10) - short;
}

const pick = (arr, rng) => arr[Math.floor(rng() * arr.length)];

function randomRules(rng) {
  for (;;) {
    const r = normalizeRules(Object.fromEntries(PARAM_KEYS.map((k) => [k, randomParam(k, rng)])));
    if (isValidRules(r)) return r;
  }
}

function mutate(parent, rng) {
  for (let tries = 0; tries < 50; tries++) {
    const r = { ...parent };
    const changes = rng() < 0.3 ? 2 : 1;
    for (let k = 0; k < changes; k++) {
      const key = pick(PARAM_KEYS, rng);
      r[key] = mutateParam(key, r[key], rng);
    }
    const n = normalizeRules(r);
    if (isValidRules(n) && ruleId(n) !== ruleId(parent)) return n;
  }
  return randomRules(rng);
}

function crossover(a, b, rng) {
  const n = normalizeRules(Object.fromEntries(PARAM_KEYS.map((k) => [k, rng() < 0.5 ? a[k] : b[k]])));
  return isValidRules(n) ? n : mutate(a, rng);
}

export function writeTraces(dir, id, traces) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), traces.map((t) => JSON.stringify(t)).join('\n') + '\n');
}

const pct = (x) => `${(100 * x).toFixed(1)}%`;

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const t0 = Date.now();
  const rng = makeRng(CONFIG.seed);
  const pool = new Pool(Math.max(2, os.cpus().length - 2));
  const seen = new Map(); // id -> { id, gen, metrics, fitness }
  const log = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);

  async function screen(ids, gen) {
    const traces = await pool.run(ids.flatMap((id) => tasksFor(id, CONFIG.screen, `screen-g${gen}`)));
    for (const id of ids) {
      const mine = traces.filter((t) => t.rules === id);
      writeTraces(path.join(OUT_TRACES, 'search', `gen${gen}`), id, mine);
      const metrics = summarize(id, mine, CONFIG.screen);
      seen.set(id, { id, gen, metrics, fitness: fitness(metrics) });
    }
  }

  let ids = [];
  while (ids.length < CONFIG.population) {
    const id = ruleId(randomRules(rng));
    if (!ids.includes(id)) ids.push(id);
  }
  const history = [];
  for (let gen = 0; gen < CONFIG.generations; gen++) {
    await screen(ids, gen);
    const ranked = [...seen.values()].sort((a, b) => b.fitness - a.fitness);
    const top = ranked.slice(0, CONFIG.keep);
    history.push({ gen, screened: ids.length, best: top[0].id, bestFitness: top[0].fitness,
                   top: top.map((t) => ({ id: t.id, fitness: +t.fitness.toFixed(3) })) });
    const b = top[0].metrics;
    log(`gen ${gen}: screened ${ids.length}, best ${top[0].id} fitness ${top[0].fitness.toFixed(3)} ` +
        `(white d2 ${pct(b['eq-d2'].whiteScore)}, d3 ${pct(b['eq-d3'].whiteScore)}, ` +
        `draws d3 ${pct(b['eq-d3'].drawRate)}, d3>d2 ${pct(b['skill-d3-d2'].strongScore)})`);
    if (gen === CONFIG.generations - 1) break;
    const parents = top.map((t) => parseRuleId(t.id));
    const next = [];
    for (let tries = 0; next.length < CONFIG.children && tries < 2000; tries++) {
      const a = pick(parents, rng);
      const child = rng() < 0.7 ? mutate(a, rng) : crossover(a, pick(parents, rng), rng);
      const id = ruleId(child);
      if (!seen.has(id) && !next.includes(id)) next.push(id);
    }
    ids = next;
  }

  // Final eval on fresh seeds.
  const ranked = [...seen.values()].sort((a, b) => b.fitness - a.fitness);
  const finalIds = ranked.slice(0, CONFIG.finalists).map((r) => r.id);
  log(`final eval: ${finalIds.join(', ')}`);
  const finals = [];
  for (const id of finalIds) {
    const traces = await pool.run(tasksFor(id, CONFIG.final, 'final'));
    writeTraces(path.join(OUT_TRACES, 'final'), id, traces);
    const metrics = summarize(id, traces, CONFIG.final);
    const f = fitness(metrics, ['eq-d1', 'eq-d2', 'eq-d3'], ['skill-d3-d1', 'skill-d3-d2']);
    finals.push({ id, metrics, fitness: f, searchFitness: seen.get(id).fitness });
    log(`final ${id}: fitness ${f.toFixed(3)}, white d1 ${pct(metrics['eq-d1'].whiteScore)} ` +
        `d2 ${pct(metrics['eq-d2'].whiteScore)} d3 ${pct(metrics['eq-d3'].whiteScore)}, ` +
        `draws d3 ${pct(metrics['eq-d3'].drawRate)}, d3>d1 ${pct(metrics['skill-d3-d1'].strongScore)}, ` +
        `d3>d2 ${pct(metrics['skill-d3-d2'].strongScore)}`);
  }
  pool.close();

  fs.mkdirSync(OUT_RESULTS, { recursive: true });
  fs.writeFileSync(path.join(OUT_RESULTS, 'search.json'), JSON.stringify({
    config: CONFIG, history, screened: [...seen.values()].sort((a, b) => b.fitness - a.fitness),
  }, null, 1));
  fs.writeFileSync(path.join(OUT_RESULTS, 'final.json'), JSON.stringify({ finals }, null, 1));
  log(`done: screened ${seen.size} rule sets`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
