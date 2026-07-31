# KEV-748 Run 15 Summary

Date: 2026-04-11 10:38 UTC

Unable to update Linear directly from this repo environment because no Linear CLI/integration tooling is available here.

## What changed
- Added conservative recurring-series collapse to `src/helpers/dedup.mjs` via `collapseRecurringSeries()`.
- Wired scrape output in `src/cli.mjs` to collapse weekly/biweekly/monthly same-name same-city/state event instances into a single recurring record.
- Added tests covering weekly collapse and protection against collapsing short multi-day events.

## Why this run mattered
- CarCruiseFinder was producing long runs of dated instances for the same weekly series.
- Those instances inflated scrape output and made downstream import/dedup work harder.
- The new logic keeps the richest record, converts it to `date: "recurring"`, derives a basic recurring schedule, and canonicalizes the series source URL.

## Validation
- `npm test` ✅
- `node src/cli.mjs scrape --states WA,OR` ✅
- Live scrape result changed from:
  - 511 raw
  - 504 valid
  - 254 unique exact events
- To:
  - 162 events after recurring-series collapse
- Net reduction: 92 duplicate recurring instances removed from WA/OR scrape output.
- `recurring_schedule` coverage improved from 14 to 18 events in the scraped output.

## Notes
- This is intentionally conservative: requires at least 3 dated occurrences with a stable cadence and avoids collapsing short 2-day event runs like weekend shows.
