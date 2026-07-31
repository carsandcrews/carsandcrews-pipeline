# KEV-748 Run 20 Summary

Date: 2026-04-11 15:37 UTC

## What changed
- Improved `extractOrganizerFromText()` in `src/enrichment/deep-parse.mjs` so it can pull cleaner organizer names from event descriptions, not just simple sentence endings.
- Added trimming for common trailing clauses such as `, the event will...`, `, is scheduled...`, and `and welcomes...`, while preserving real organizer names like `Cruzin’ to Colby` and `Associated Fords of the 50’s Car Club`.
- Seeded `organizer_name` directly from an event's existing description in `createContext()` when the field is missing, so enrichment can improve organizer coverage even before fetching external pages.
- Added regression tests covering description-seeded organizer names and the new clause-trimming cases.

## Validation
- `npm test` ✅ (229 tests)
- `node src/cli.mjs scrape --states WA,OR --dry-run` ✅

## Measured impact on WA/OR scrape
- Dry-run scrape remained stable at 511 raw, 507 valid, 252 unique, 159 after recurring-series collapse.
- On the 159 collapsed WA/OR events, organizer names already exist for 14 records.
- Among the remaining records, the old text extractor could infer organizer names from 12 descriptions; the new extractor can infer 14, adding 2 more organizer recoveries without changing scrape counts.
- New recovered examples:
  - `26th Annual Cruzin’ to Colby 2026` → `Cruzin’ to Colby`
  - `Barb Mersereau Memorial Cruise in` → `Associated Fords of the 50’s Car Club`

## Notes
- This is an enrichment-quality improvement, not a source-coverage expansion, so valid-event counts stayed flat.
- Next best move: apply the same kind of seeded enrichment to contact emails and phones already embedded in scraped descriptions, especially for records that never expose mailto/tel links on source pages.
