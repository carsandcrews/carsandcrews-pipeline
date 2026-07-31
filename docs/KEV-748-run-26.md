# KEV-748 Run 26 Summary

Date: 2026-04-11 22:34 UTC

## What changed
- Added `locationQualityScore()` and `pickBetterLocation()` in `src/helpers/dedup.mjs` so merged events prefer cleaner venue names over address-like location strings.
- Updated merge behavior so `location_name` no longer just defaults to the longer string, which could preserve noisy values like street addresses over actual venue names.
- Added a regression test showing `Portland Expo Center` correctly wins over `2060 North Marine Drive` for the same event.

## Validation
- `npm test -- --run tests/helpers.test.mjs` ✅ (37 tests)
- `npm test` ✅ (238 tests)
- `node src/cli.mjs scrape --states WA,OR --dry-run` ✅
- Repeat dry-run produced the same counts, so the scrape metrics below were stable during this run.

## Measured impact on WA/OR scrape
- Dry-run scrape at validation time: 511 raw, 507 valid, 254 unique, 205 after recurring-series collapse.
- This run was aimed at merge quality, not source-count expansion.
- Practical gain: merged records should retain better human-readable venue names instead of address-like `location_name` values from noisier sources.

## Notes
- I did not push any import or deploy changes.
- I did not see repo-local Linear automation, so I logged this run in `docs/KEV-748-run-26.md` instead of posting directly to Linear.
- Since the current WA/OR dry-run counts differ materially from the prior 159-collapsed baseline, the next best move is to inspect which recurring-series grouping changed and confirm whether that shift is coming from live source variance or a recent dedupe/normalization interaction.
