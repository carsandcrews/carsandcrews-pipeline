# KEV-748 Run 25 Summary

Date: 2026-04-11 21:33 UTC

## What changed
- Tightened city-quality scoring in `src/helpers/dedup.mjs` so cleaner real city names beat venue-stuffed city values more reliably during merges.
- Added penalties for obvious venue/location terms in the `city` field, very long multi-word values, and repeated-word artifacts, while giving more credit to short clean city names.
- Added a regression test showing that `Portland` correctly wins over `Downtown Portland Waterfront Plaza` for the same event.

## Validation
- `npm test -- --run tests/helpers.test.mjs` ✅ (36 tests)
- `npm test` ✅ (237 tests)
- `node src/cli.mjs scrape --states WA,OR --dry-run` ✅

## Measured impact on WA/OR scrape
- Dry-run scrape remained stable at 511 raw, 507 valid, 252 unique, 159 after recurring-series collapse.
- This is a dedupe/normalization-quality improvement, so source counts stayed flat in the current WA/OR sample.
- Practical gain: merged events should retain cleaner city values instead of preserving venue-heavy or neighborhood-stuffed city strings from noisier sources.

## Notes
- I did not push any import or deploy changes.
- I did not see repo-local Linear automation, so I logged this run in `docs/KEV-748-run-25.md` instead of posting directly to Linear.
- Next best move: apply the same quality scoring to choose better `location_name` values when one source gives a true venue and another gives a repeated city/address hybrid.
