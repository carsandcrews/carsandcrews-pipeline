# KEV-748 Run 16 Summary

Date: 2026-04-11 11:38 UTC

## What changed
- Tightened `collapseRecurringSeries()` so it also merges a dated listing with a matching recurring record from another source, preserving the richer merged event while keeping a recurring canonical record.
- Added CarsAndCoffeeDirectory fallback location inference from event slugs for sparse records, filling missing city and location values when structured location fields are blank.
- Added regression tests for cross-source recurring merge behavior and sparse CarsAndCoffeeDirectory location fallback.

## Validation
- `npm test` ✅ (212 tests)
- `node src/cli.mjs scrape --states WA,OR` ✅

## Measured impact on WA/OR scrape
- Before this run's changes: 162 events after recurring-series collapse, 1 event missing city, 1 event missing location name, and the Woodburn Cars and Coffee series appeared twice across sources.
- After this run's changes: 161 events after recurring-series collapse, 0 events missing city, 0 events missing location name, and the Woodburn Cars and Coffee duplicate is collapsed into one recurring record.
- Example improved record: `Cars & Coffee Seattle Shoreline` now resolves to `city=Shoreline` and `location_name=Seattle Shoreline` instead of both being blank.

## Notes
- This is still conservative. Multi-day events like `The Medford Rod & Custom Show` are not collapsed into recurring records.
- Next best move: expand source coverage beyond the current two directories or add organizer-page follow-up fetches for recurring events that still lack address/contact details.
