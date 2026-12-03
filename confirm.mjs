/**
 * Confirm run: re-measure the closest finalists with many more games on fresh
 * seeds, then pick the game whose balance holds best at every agent strength,
 * among the games where the stronger agent still clearly wins (depth 3 vs 1
 * and depth 3 vs 2). A game where deeper search stops winning does not reward
 * skill, however balanced it is.
 *
 *   node confirm.mjs
 *
 * Reads results/final.json, writes results/confirm.json and results/best.json,
 * and saves every game under traces/confirm/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeRules, parseRuleId } from './engine.mjs';
import { Pool, summarize, tasksFor, writeTraces } from './search.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MATCHES = [['eq-d1', 'd1', 'd1', 2000], ['eq-d2', 'd2', 'd2', 3000], ['eq-d3', 'd3', 'd3', 3000],
                 ['skill-d2-d1', 'd2', 'd1', 600], ['skill-d3-d1', 'd3', 'd1', 600], ['skill-d3-d2', 'd3', 'd2', 600]];
const EQ = ['eq-d1', 'eq-d2', 'eq-d3'];
const worst = (m) => Math.max(...EQ.map((k) => Math.abs(m[k].whiteScore - 0.5)));
const skilled = (m) => m['skill-d3-d1'].strongScore >= 0.85 && m['skill-d3-d2'].strongScore >= 0.6;

const final = JSON.parse(fs.readFileSync(path.join(HERE, 'results', 'final.json'), 'utf8'));
const contenders = final.finals
  .filter((f) => f.metrics['eq-d3'].drawRate < 0.1 && skilled(f.metrics))
  .sort((a, b) => worst(a.metrics) - worst(b.metrics))
  .slice(0, 2)
  .map((f) => f.id);
if (contenders.length === 0) throw new Error('no finalist passes the draw and skill checks');

const pool = new Pool(Math.max(2, os.cpus().length - 2));
const rows = [];
for (const id of contenders) {
  const traces = await pool.run(tasksFor(id, MATCHES, 'confirm'));
  writeTraces(path.join(HERE, 'traces', 'confirm'), id, traces);
  const metrics = summarize(id, traces, MATCHES);
  rows.push({ id, metrics, worstImbalance: worst(metrics), skilled: skilled(metrics) });
  console.log(id, EQ.map((k) => `${k} ${(100 * metrics[k].whiteScore).toFixed(1)}%`).join(' '),
              `draws d3 ${(100 * metrics['eq-d3'].drawRate).toFixed(1)}%`,
              `d3>d1 ${(100 * metrics['skill-d3-d1'].strongScore).toFixed(1)}%`,
              `d3>d2 ${(100 * metrics['skill-d3-d2'].strongScore).toFixed(1)}%`);
}
pool.close();

const best = rows.filter((r) => r.skilled).sort((a, b) => a.worstImbalance - b.worstImbalance)[0]
  ?? rows.sort((a, b) => a.worstImbalance - b.worstImbalance)[0];

// Every game played in the search, the final eval and this run.
const countGames = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, e) => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) return sum + countGames(p);
  return sum + fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).length;
}, 0);
const search = JSON.parse(fs.readFileSync(path.join(HERE, 'results', 'search.json'), 'utf8'));
fs.writeFileSync(path.join(HERE, 'results', 'confirm.json'), JSON.stringify({ matches: MATCHES, best: best.id, rows }, null, 1));
fs.writeFileSync(path.join(HERE, 'results', 'best.json'), JSON.stringify({
  id: best.id, rules: parseRuleId(best.id), description: describeRules(parseRuleId(best.id)),
  metrics: best.metrics,
  search: { ruleSetsScreened: search.screened.length, generations: search.config.generations,
            gamesPlayed: countGames(path.join(HERE, 'traces')),
            repo: 'https://github.com/T-R3x3r/balanced-game-search' },
}, null, 1));
console.log('best:', best.id);
