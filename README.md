# Launch x Odds — token launch radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Nafri-G/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Nafri-G/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Which pre-token protocol is worth farming next? This radar ranks the
launch-eligible pre-token protocols by an implied launch value it fits from
the snapshot itself — a comps-fitted launch price times fitted launch odds —
and gives every ranked protocol a costed farm plan.

## The model

`implied = fittedPrice x launchOdds x growthAdj x staleness`

- **fittedPrice** — `fitComps` in `lib/model.ts`: ridge least squares on the
  128 protocols that already trade, `log(mcap) ~ log(TVL) + category`.
  Coefficients are computed at runtime from the snapshot, never pasted in.
- **launchOdds** — `fitOdds`: logistic regression on all 758 protocols,
  `P(records a token) ~ log(TVL) + log(age) + category`, 800 gradient steps.
- **growthAdj** — `1 + clamp(7-day TVL change, -30%, 60%) x 0.25`.
- **staleness** — 1 for the first year with no token, then
  `1 / (1 + (age - 365) / 1095)`: a launch that has not happened in three
  years is worth less than the same protocol at six months.

## The board

- **198 rows ranked**, watchlist **40/40** covered. Pre-token means the
  snapshot records no token (symbol null): 342 protocols. Of those, 144 are
  set aside by the snapshot's own watchlist rule — CEX, Bridge, Canonical
  Bridge, Liquid Staking, Liquid Restaking, Restaked BTC, versioned names,
  wrapped/staked names, exchange-prefixed names — because an exchange or a
  wrapped product of a token that already trades is not a protocol waiting
  on a launch. They are counted on the dashboard's Set aside tab, not hidden
  and not ranked. 198 ranked + 144 set aside + 416 traded = all 758.
- Every row carries its model breakdown (fitted price, odds, growth and
  staleness) and a 6-step farm plan, costed in dollars and days from the
  protocol's own TVL tier and age.

## Validation (computed by the program, printed on the board)

- Comps: R² 0.2225, 10-fold CV RMSE 2.1332 (log $), walk-forward R² -0.1882
  (fit the oldest 70% by listed date, test the newest 30%), held-out RMSE
  in `lib/validate.ts`.
- Odds: held-out Brier 0.2235 against a base-rate Brier of 0.2476
  (base rate 0.5488).
- Age and 7-day growth were tested inside the comps curve and dropped —
  they made walk-forward error worse — so they enter only as the two small
  adjustments above. The walk-forward R² is negative: the newest traded
  protocols price very differently from the oldest. This board is a
  ranking, not a price forecast.

## Run it

Node 22 or later, standard library only, no network, no install:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

That writes `out/board.json`, `out/data.js`, `out/dashboard/`,
`out/screenshots/` and `out/dossier.json`. Run it twice and `diff -r`
the two outputs: they are byte-identical. Open `out/dashboard/index.html`
in a browser — the dashboard is a static page with no network.

## Layout

- `main.ts` — entrypoint: reads the snapshot, fits, validates, writes outputs.
- `lib/model.ts` — comps fit, odds fit, implied value, farm plans, board.
- `lib/validate.ts` — 10-fold CV, walk-forward, held-out, Brier score.
- `vendor/makefun-board.ts` — make.fun's dossier library, unchanged.
- `dashboard/` — `index.html`, `app.css`, `app.js` (sortable, filterable,
  per-protocol detail view, live-token and set-aside tabs).
- `screenshots/` — the board, a protocol detail view, a filtered view.

---

<sub>Entered on [make.fun](https://make.fun/?ref=nafri-g&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
