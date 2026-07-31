# KEV-748 Run 24 Summary

Date: 2026-04-11 20:33 UTC

## What changed
- Extended import-time duplicate detection so `isDuplicate()` now checks location fingerprints in addition to key and URL matches.
- Reused the same `locationFingerprint()` logic from dedupe, with support for falling back to `address` when `location_name` is missing.
- Added an import regression test covering same-address duplicates before insert, so near-identical rows can be skipped earlier instead of relying on later merge behavior.

## Validation
- `npm test -- --run tests/import.test.mjs tests/helpers.test.mjs` ✅ (62 tests)
- `npm test` ✅ (236 tests)
- `node src/cli.mjs scrape --states WA,OR --dry-run` ✅

## Measured impact on WA/OR scrape
- Dry-run scrape remained stable at 511 raw, 507 valid, 252 unique, 159 after recurring-series collapse.
- This is an import/dedupe-quality improvement, so source counts stayed flat in the current WA/OR sample.
- Practical gain: DB-backed imports can now skip more near-duplicates up front when source disagreement is only `address` versus `location_name`.

## Notes
- I did not push any import or deploy changes.
- I did not see repo-local Linear automation, so I logged this run in `docs/KEV-748-run-24.md` instead of posting directly to Linear.
- Next best move: add a city-normalization fallback for import dedupe, especially when venue/neighborhood text bleeds into the `city` field and no URL match exists.
