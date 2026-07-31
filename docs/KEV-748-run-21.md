# KEV-748 Run 21 Summary

Date: 2026-04-11 17:37 UTC

## What changed
- Seeded `contact_email` and `contact_phone` directly from an event's existing description in `createContext()` when those fields are missing.
- This extends the description-first enrichment pattern added in the last run, so events that already carry contact details in scraped text can preserve and reuse them before any external fetches run.
- Added regression tests covering description-seeded email and phone recovery, plus a guard that existing saved contact fields are not overwritten.

## Validation
- `npm test` ✅ (231 tests)
- `node src/cli.mjs scrape --states WA,OR --dry-run` ✅

## Measured impact on WA/OR scrape
- Dry-run scrape remained stable at 511 raw, 507 valid, 252 unique, 159 after recurring-series collapse.
- This is an enrichment-readiness improvement, not a source-count change, so scrape totals stayed flat.
- The practical gain is that contact info already embedded in descriptions can now flow into enrichment context earlier instead of waiting for a later page parse step.

## Notes
- I did not push any import or deploy changes.
- Next best move: add the same kind of early seeding for organizer websites or registration links that already appear in descriptions or source text, then measure how often that short-circuits later enrichment work.
