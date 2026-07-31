# KEV-748 Run 22 Summary

Date: 2026-04-11 18:34 UTC

## What changed
- Extended `createContext()` so enrichment now seeds `registration_url` and `organizer_website` from URLs already embedded in an event description.
- Added filtering so social links and directory links do not get treated as organizer websites during that early seeding step.
- Tightened `extractAllUrls()` to strip trailing punctuation from copied prose URLs, which prevents bad values like `https://...event.` from being stored.
- Added regression tests for description-seeded URL recovery, social/directory filtering, and trailing-punctuation cleanup.

## Validation
- `npm test -- --run tests/enrichment.test.mjs` ✅ (88 tests)
- `npm test` ✅ (234 tests)
- `node src/cli.mjs scrape --states WA,OR --dry-run` ✅

## Measured impact on WA/OR scrape
- Dry-run scrape remained stable at 511 raw, 507 valid, 252 unique, 159 after recurring-series collapse.
- This is another enrichment-readiness improvement, so source counts stayed flat.
- Practical gain: registration and official-site URLs already present in scraped descriptions can now be carried into enrichment context immediately, with cleaner URL normalization.

## Notes
- I did not push any import or deploy changes.
- I did not see repo-local Linear automation, so I logged this run in `docs/KEV-748-run-22.md` instead of posting directly to Linear.
- Next best move: measure how many WA/OR records actually contain recoverable registration or official-site URLs in descriptions, then prioritize whichever seeded field yields the biggest real coverage bump.
