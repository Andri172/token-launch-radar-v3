# token-launch-radar-v3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Andri172/token-launch-radar-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Andri172/token-launch-radar-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Pre-token protocols ranked by risk-adjusted implied value, with the
held-out error of every model printed on the cover, next to the claims
it supports.

## What it does

Of the 758 protocols in the frozen snapshot (DefiLlama, as of
2026-11-14), every one is accounted for exactly once:

- **198 ranked** — peer protocols that record no token yet, including
  all 40 watchlist protocols, with no $50M floor;
- **416 already-token** — shown in a separate lane, never ranked;
- **144 set aside** — 133 wrapped / staked / bridge / CEX copies and
  11 versioned relistings that record no token of their own.

For each ranked protocol:

```
implied = value_if_launched × peer_token_odds
```

- **Value if launched** — Huber-robust ridge regression of log market
  cap on log TVL (+ age and chain count), fitted to the 61 live-token
  peers whose recorded cap is at least $5M, the snapshot's own TVL
  floor applied to market cap. Peers with a smaller recorded cap are
  dead or dust tokens; they are counted (31), excluded, and the
  all-peer error is printed as a sensitivity check. Three variants
  compete (TVL only; + age/chains; + category offsets) and the winner
  is chosen by the geometric mean of its two held-out errors.
- **Peer token odds** — L2 logistic regression over all 758 protocols
  predicting "records a token": size, age as a three-piece hinge (the
  token rate steps up after ~2.5 years on record), growth split into
  up/down parts, chain count, smoothed category and chain token
  rates, name-word rates, category/chain one-hots, and the **family
  footprint** — sibling listings sharing the brand stem, the slug stem
  or the rarest shared name word, and whether they record a token.
  Every rate and sibling group is computed from training folds only
  in cross-validation, so the reported figures carry no leakage.
- **Uncertainty** — a 10–90% residual band per row, plus a bootstrap
  rank range from 160 seeded refits with odds jittered on the logit
  scale.
- **Farm plan + verdict** — 6 concrete steps per protocol from a
  category playbook (lending supplies and borrows, a DEX provides
  blue-chip liquidity, basis trading runs a hedged position), on its
  cheapest listed chain, costed in gas, hours at $12/h and capital
  opportunity cost, against a plain expected-share rule:
  FARM / MARGINAL / WAIT.

## Held-out evidence (computed at runtime, shown on the dashboard)

Stratified 5-fold cross-validation, out-of-fold predictions; folds are
deterministic (slug hash within strata).

| Check | Result |
| --- | ---: |
| Token-odds AUC, out-of-fold (all 758) | **0.849** |
| Token-odds AUC, peer protocols only | **0.867** |
| Token-odds AUC without family features (ablation) | 0.803 |
| Token-odds Brier vs base-rate Brier | **0.157** vs 0.248 |
| Value median multiplicative error, walk-forward (older → newer) | **×1.58** |
| Value median multiplicative error, 5-fold CV | **×2.31** |
| Naive median mcap/TVL baseline, same folds | ×3.37 |
| Value CV, same spec on all peers incl. dead tokens (sensitivity) | ×2.76 |
| 80% band coverage on held-out folds | 75% |

Value-variant selection, both held-out tests for every variant:

| Variant | 5-fold CV | Walk-forward |
| --- | ---: | ---: |
| log TVL only | ×2.26 | ×2.17 |
| **log TVL + age + chains — used** | **×2.31** | **×1.58** |
| + category offsets | ×2.36 | ×1.62 |

The age/chain variant trades a hair of CV error for a large
walk-forward win; category offsets lose on both and are rejected.
The reported Brier is the same CV used to pick the L2 strength
(λ = 0.003), so read it as a hair optimistic. Same snapshot in,
byte-identical board out.

## Run

Node 22+, standard library only, no network.

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
# then open out/dashboard/index.html
```

In the grader container it reads `/input/snapshot.json` and writes
`/output/{board.json,data.js,dashboard/,screenshots/,dossier.json}`,
with the dossier written last via `vendor/makefun-board.ts`.

Dashboard views are linkable by hash: `#slug=<slug>` for a protocol
detail, `#cat=Lending&chain=Ethereum&odds=50` for a filtered board,
`#lane=live` for the already-token lane, `#lane=method` for the
method and limits panel. Columns sort; search, category, chain,
verdict, minimum-odds and watchlist filters all work client-side.

## Limits

One frozen snapshot; TVL can be mercenary or double-counted across
curators; launched peers are survivors, so value-if-launched is the
value of a launch that trades at scale, charged back through the band
and the odds multiplier; odds measure peer records, not intent.
"Records no token" describes the snapshot record, not proof about the
protocol. Implied value is scenario arithmetic for ranking farming
time, not financial advice.

## License

MIT — see `LICENSE`. `vendor/makefun-board.ts` is the make.fun kit's
vendored dossier library, copied byte-for-byte as the gate requires.

---

<sub>Entered on [make.fun](https://make.fun/?ref=tv86zvxh&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
