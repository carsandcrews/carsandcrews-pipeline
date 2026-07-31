# KEV-748 Run 23 Summary

Date: 2026-04-11 19:33 UTC

## What changed
- Improved dedupe matching so the location fingerprint now falls back to `address` when `location_name` is missing.
- This lets near-identical event records merge even when one source gives a street address and the other uses that same value as the venue/location name.
- Added a regression test covering same-address duplicates where one record has only `address` and the other only `location_name`.

## Validation
- `npm test -- --run tests/helpers.test.mjs` ✅ (35 tests)
- `npm test` ✅ (235 tests)
- `node src/cli.mjs scrape --states WA,OR --dry-run` ✅

## Measured impact on WA/OR scrape
- Dry-run scrape remained stable at 511 raw, 507 valid, 252 unique, 159 after recurring-series collapse.
- This is a dedupe-quality improvement, so source counts stayed flat in the current WA/OR sample.
- Practical gain: imports are less likely to keep duplicate rows when directory/source disagreements are only about `address` versus `location_name`.

## Notes
- I did not push any import or deploy changes.
- I did not see repo-local Linear automation, so I logged this run in `docs/KEV-748-run-23.md` instead of posting directly to Linear.
- Next best move: extend the same fallback idea to city normalization or zip/address-aware matching where source pages stuff neighborhood or venue text into the `city` field.
