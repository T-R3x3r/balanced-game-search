# Balanced game search

A parameter search for a two-player board game where neither side has the edge. AI agents play every rule set, and the search keeps the most balanced ones.

Result: **Hexfront**. Play it at [simonole.com/hud](https://simonole.com/hud).

## Hexfront

- 61-cell hex board, White moves first
- Each side: 6 Soldiers, 2 Captains, 2 Scouts, 1 Leader (Black mirrors White)
- Capture the enemy Leader to win

| Agents | Games | White score |
| ------ | ----: | ----------: |
| depth 1 vs 1 | 2,000 | 49.5% |
| depth 2 vs 2 | 3,000 | 49.3% |
| depth 3 vs 3 | 3,000 | 49.8% |

- A draw counts as half (1 to 12% of games)
- Depth 3 beats depth 1 in 99.5% of games and depth 2 in 97.3%

## Search

- Rule set = board size + win condition + a move set per piece type
- Each move set combines 10 basic hex moves (steps, diagonals, slides, jump, hop, step back): about 4.3 billion games
- Score: White near 50% at every strength, few draws, the stronger agent wins
- 48 random rule sets, 8 generations, keep the best 12 and mutate: 272 rule sets
- Top 6 re-tested on fresh games, closest 2 again on 9,800 games each
- Most random rule sets are broken: median 21.5 points off 50%, a third end in under 12 moves

## Files

- `traces/`: all 149,400 games, one JSON line each
- `results/`: metrics for every rule set
- `node search.mjs && node confirm.mjs` reproduces everything (Node 20, no dependencies, about 40 min on 22 threads)
- `archive/`: two earlier versions (a square-board race game, a Go-like stone game)

## Limits

- Balanced for these agents, not proven for perfect play
- Fun is not measured
