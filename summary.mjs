/**
 * Summary of a finished run for the playable page: every screened rule set's
 * score and balance error by generation, the best rule set so far after each
 * generation and how it differs from the one before, and the re-test numbers.
 *
 *   node summary.mjs
 *
 * Reads results/{search,final,confirm,best}.json and writes results/summary.json.
 * Score = the search's fitness (higher is better). Balance error = the largest
 * distance of White's score from 50% over the three agent strengths, in
 * percentage points.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATOMS, ROLES, ROLE_NAMES, hexBoard, parseRuleId } from './engine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (name) => JSON.parse(fs.readFileSync(path.join(HERE, 'results', name), 'utf8'));
const search = read('search.json');
const final = read('final.json');
const confirm = read('confirm.json');
const best = read('best.json');

const EQ = ['eq-d1', 'eq-d2', 'eq-d3'];
const error = (m) => +(100 * Math.max(...EQ.map((k) => Math.abs(m[k].whiteScore - 0.5)))).toFixed(1);
const labels = (mask) => ATOMS.filter((_, i) => mask & (1 << i)).map((a) => a.label);
const goal = (win) => (win === 'leader' ? 'Capture the Leader' : 'Reach the far edge');

/** A rule set in short words. */
function brief(id) {
  const r = parseRuleId(id);
  return { id, cells: hexBoard(r.radius).size, goal: goal(r.win),
           pieces: Object.fromEntries(ROLES.map((role) => [role, labels(r[role])])) };
}

/** What changed from rule set a to rule set b, one short line per change. */
function changes(a, b) {
  const ra = parseRuleId(a);
  const rb = parseRuleId(b);
  const out = [];
  if (ra.radius !== rb.radius) out.push(`Board: ${hexBoard(ra.radius).size} → ${hexBoard(rb.radius).size} cells`);
  if (ra.win !== rb.win) out.push(`Goal: ${goal(ra.win)} → ${goal(rb.win)}`);
  for (const role of ROLES) {
    const before = new Set(labels(ra[role]));
    const after = new Set(labels(rb[role]));
    const added = [...after].filter((x) => !before.has(x)).map((x) => `+ ${x}`);
    const removed = [...before].filter((x) => !after.has(x)).map((x) => `− ${x}`);
    if (added.length || removed.length) out.push(`${ROLE_NAMES[role]}: ${[...added, ...removed].join(', ')}`);
  }
  return out;
}

const byId = new Map(search.screened.map((s) => [s.id, s]));
const generations = search.history.map((h, g) => {
  const points = search.screened.filter((s) => s.gen === g)
    .map((s) => ({ id: s.id, score: +s.fitness.toFixed(3), error: error(s.metrics) }));
  const prev = g > 0 ? search.history[g - 1].best : null;
  const top = byId.get(h.best);
  return {
    gen: g,
    screened: h.screened,
    points,
    best: { ...brief(h.best), score: +top.fitness.toFixed(3), error: error(top.metrics),
            drawRate: +(100 * EQ.reduce((s, k) => s + top.metrics[k].drawRate, 0) / EQ.length).toFixed(1),
            skill: +(100 * top.metrics['skill-d3-d2'].strongScore).toFixed(1) },
    changes: prev === null ? null : prev === h.best ? [] : changes(prev, h.best),
  };
});

const finals = final.finals.map((f) => ({
  ...brief(f.id), searchError: error(byId.get(f.id).metrics), retestError: error(f.metrics),
  retestGames: EQ.reduce((s, k) => s + f.metrics[k].n, 0),
  confirmError: confirm.rows.find((r) => r.id === f.id) ? error(confirm.rows.find((r) => r.id === f.id).metrics) : null,
  chosen: f.id === best.id,
}));

fs.writeFileSync(path.join(HERE, 'results', 'summary.json'), JSON.stringify({
  ruleSetsScreened: search.screened.length,
  population: search.config.population,
  keep: search.config.keep,
  children: search.config.children,
  generations,
  finals,
  best: { ...brief(best.id), error: error(best.metrics) },
}, null, 1));
console.log(generations.map((g) => `gen ${g.gen}: best ${g.best.id} error ${g.best.error} | ${(g.changes ?? ['start']).join('; ')}`).join('\n'));
console.log(finals.map((f) => `${f.id} search ${f.searchError} retest ${f.retestError} confirm ${f.confirmError}${f.chosen ? ' *' : ''}`).join('\n'));
