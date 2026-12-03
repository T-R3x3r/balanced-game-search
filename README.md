# Balanced game search

In an interview I was asked why there are so few games as balanced as chess or Go, and how I'd design one with AI. This is my answer as code: a family of hex board games, AI agents that play every rule set, and a parameter search for the rules where neither side has the edge.

The result is Hexfront. You can play it at [simonole.com/hud](https://simonole.com/hud).

## Hexfront

A 61-cell hex board. Each side has 6 Soldiers, 2 Captains, 2 Scouts and a Leader, and Black's army is White's turned around. Capture the enemy Leader to win.

| Agents | Games | White score |
| ------ | ----: | ----------: |
| depth 1 vs 1 | 2,000 | 49.5% |
| depth 2 vs 2 | 3,000 | 49.3% |
| depth 3 vs 3 | 3,000 | 49.8% |

A draw counts as half; between 1 and 12 percent of games were drawn. Depth 3 beats depth 1 in 99.5% of games and depth 2 in 97.3%, so thinking ahead pays off.

## The search

A rule set picks the board size, the win condition (capture the Leader or reach the far edge) and a move set for each piece type. Each move set combines 10 basic hex moves: steps, diagonal steps, slides, a jump, a hop and a step back. That's about 4.3 billion possible games.

Every candidate is played at three agent strengths (alpha-beta, 1 to 3 moves deep). The score rewards a White score close to 50% at every strength, few draws, and the stronger agent winning. The search started from 48 random rule sets and ran 8 generations, keeping the best 12 each time and mutating them: 272 rule sets in total. The top 6 were then re-tested on fresh games, and the closest 2 again on 9,800 games each.

Most random rule sets are broken. The median one was 21.5 points off 50% at its worst strength, and a third of them ended in under 12 moves. The re-test mattered too: one rule set led the search for two generations at 53% and then scored 41% on 1,000 fresh games.

## Traces

All 149,400 games are in `traces/`, one JSON line per game with every move and the result. `results/` has the metrics for every rule set. `node search.mjs && node confirm.mjs` reproduces everything with the same seeds (Node 20, no dependencies, about 40 minutes on 22 threads).

## Limitations

The game is balanced for these agents, which is not a proof for perfect play. Whether it's fun isn't measured; that needs people. `archive/` has two earlier versions: a square-board race game that ended up too close to an existing game, and a Go-like stone game that was balanced but played too much like Go.
