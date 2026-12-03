// Worker thread: plays batches of games and returns their traces.
import { parentPort } from 'node:worker_threads';
import { playGame, parseRuleId } from './engine.mjs';

parentPort.on('message', ({ id, tasks }) => {
  const out = tasks.map((t) => ({ ...playGame(parseRuleId(t.rules), t.white, t.black, t.seed), match: t.match }));
  parentPort.postMessage({ id, out });
});
