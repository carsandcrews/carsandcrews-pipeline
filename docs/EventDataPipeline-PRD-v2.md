# PRD v2: Automotive Event Data Intelligence Pipeline

**Product:** MyRestoEvent — Automated Event Discovery & Enrichment
**Version:** 2.1
**Date:** 2026-03-04
**Status:** Draft
**Classification:** Internal / Engineering
**Previous Version:** EventDataPipeline-PRD.md (v1.0, 2026-03-04)

---

## Changelog from v1

This PRD supersedes v1.0 with real-world implementation learnings. Key changes:

| Area | v1 (Planned) | v2 (Actual + Forward) |
|------|-------------|----------------------|
| LLM | Claude Haiku | **Gemini 2.0 Flash** (structured JSON output, lower cost) |
| Web Search | Google Custom Search API | **Brave Search API** (web + image, no rate issues) |
| Geocoding | Google Maps ($5/1K) | **Nominatim/OSM** (free, 1 req/sec) |
| Dedup | pgvector embeddings + 4-stage | **Fingerprint dedup** (name+date+city+state key) |
| Infrastructure | Fly.io workers + pg_cron | **Local Node.js CLI scripts** (manual + bash orchestration) |
| Database table | `events` | **`event_events`** |
| Image pipeline | Brief mention | **8-step banner pipeline** (major implementation) |
| Sources active | 50+ planned | **~5 active** (CarCruiseFinder, Brave, Eventbrite images) |
| Geography | National | **Western US focus** (WA, OR, CA, ID, MT, WY, NV, UT, CO, AZ, NM) |
| Admin UI | Next.js /admin/pipeline | **Not built** (deferred) |
| Facebook | Phase C | **Deferred** (access complexity) |
| Weather/RSS/iCal | Planned | **Deferred** |

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Current State Assessment](#2-current-state-assessment)
3. [Goals & Success Metrics](#3-goals--success-metrics)
4. [Pipeline Architecture (Implemented)](#4-pipeline-architecture-implemented)
5. [Phase 1: Discovery & Scraping](#5-phase-1-discovery--scraping)
6. [Phase 2: LLM Extraction](#6-phase-2-llm-extraction)
7. [Phase 3: Import & Ingestion](#7-phase-3-import--ingestion)
8. [Phase 4: Enrichment Pipeline](#8-phase-4-enrichment-pipeline)
9. [Phase 5: Banner & Image Pipeline](#9-phase-5-banner--image-pipeline)
10. [Phase 6: Quality Scoring & Gating](#10-phase-6-quality-scoring--gating)
11. [Phase 7: Post-Import Orchestration](#11-phase-7-post-import-orchestration)
12. [Deduplication Strategy](#12-deduplication-strategy)
13. [Source Intelligence & Strategy](#13-source-intelligence--strategy)
14. [Data Model (Current)](#14-data-model-current)
15. [Technology Stack (Actual)](#15-technology-stack-actual)
16. [Operational Workflows](#16-operational-workflows)
17. [Forward Roadmap](#17-forward-roadmap)
18. [Legal & Ethical Framework](#18-legal--ethical-framework)
19. [Open Questions](#19-open-questions)

---

## 1. Executive Summary

MyRestoEvent's value proposition depends on having **more** and **better** event data than any competitor. This PRD documents the **Event Data Intelligence Pipeline** as it exists today and defines the path forward.

**What's been built:** A working pipeline of Node.js CLI scripts that discovers events from HTML scraping + web search, extracts structured data via Gemini AI, imports into Supabase, then enriches with additional metadata and banner images. The system has successfully populated events across Western US states.

**What works well:**
- Multi-step enrichment with intelligent fallbacks (source URL → outbound links → web search → AI extraction)
- 8-step banner sourcing pipeline with AI classification gate
- LLM extraction handles both listing pages and detail pages automatically
- CarCruiseFinder HTML scraper reliably parses structured event data
- Quality scoring drives prioritization of events needing more work

**What's missing:**
- Automated scheduling (everything runs manually)
- National geographic coverage (currently Western US)
- Robust deduplication (simple key-matching, no semantic similarity)
- Admin UI for review queues and source management
- Monitoring and alerting
- Source registry database (sources are hardcoded in scripts)

---

## 2. Current State Assessment

### 2.1 Scripts Inventory

| Script | Purpose | Status |
|--------|---------|--------|
| `scrape-western-shows.mjs` | CarCruiseFinder HTML scraper + Brave Search for 11 Western states | **Active** |
| `smart-extract.mjs` | Gemini-powered extraction from any URL (listing or detail page) | **Active** |
| `import-generic.mjs` | Generic JSON → Supabase importer with geocoding + quality gate | **Active** |
| `import-wa-shows.mjs` | WA-specific importer (from research JSON) | **Active** |
| `import-ca-shows.mjs` | CA Central Valley importer (from research JSON) | **Active** |
| `enrich-pipeline.mjs` | 6-step data enrichment (source URL, links, search, AI) | **Active** |
| `banner-pipeline.mjs` | 8-step banner image sourcing + R2 upload | **Active** |
| `post-import.mjs` | Orchestrates banner + enrichment per event | **Active** |
| `import-helpers.mjs` | Shared: quality gate, fee parser, recurring expansion | **Active** |
| `enrich-events.mjs` | WashingtonCarCulture-specific scraper (early version) | **Legacy** |
| `find-event-images.mjs` | Eventbrite image search for events without banners | **Legacy** |
| `generate-banners.mjs` | OG image extraction + Gemini AI banner generation | **Legacy** (superseded by banner-pipeline) |
| `fix-directory-banners.mjs` | Fixes events with generic directory site images | **Maintenance** |
| `fix-eventbrite.mjs` | R2 upload for locally downloaded banners | **Maintenance** |
| `collapse-recurring.mjs` | Collapses WA recurring child events to series | **One-time** |
| `import-and-enrich.sh` | Bash orchestrator for import + post-import | **Active** |
| `batch-extract.sh` | Batch smart-extract for specific event IDs | **Active** |

### 2.2 Data Coverage

| Region | States | Source(s) | Event Count | Notes |
|--------|--------|-----------|-------------|-------|
| Pacific NW | WA, OR | CarCruiseFinder, WA Car Culture, Brave | ~100+ | Most mature |
| California | CA | CarCruiseFinder, Brave | ~50+ | Central Valley focused |
| Mountain West | ID, MT, WY, NV, UT, CO | CarCruiseFinder, Brave | Sparse | Low event density |
| Southwest | AZ, NM | CarCruiseFinder, Brave | Sparse | Low event density |
| Rest of US | 39 states | Not scraped | 0 | Not yet targeted |

### 2.3 Active API Dependencies

| Service | Usage | Auth | Cost |
|---------|-------|------|------|
| Gemini 2.0 Flash | LLM extraction, AI banner generation, AI classification | API key | ~Free tier / low |
| Brave Search API | Web search enrichment, image search for banners | API key | Free tier (2K/mo) |
| Nominatim (OSM) | City-level geocoding | No auth (1 req/sec) | Free |
| Supabase (REST API) | Database reads/writes | Service key | Included in plan |
| Supabase (Management API) | Direct SQL queries | Access token | Included in plan |
| Cloudflare R2 | Banner image storage | S3 credentials | ~$0.015/GB/mo |

---

## 3. Goals & Success Metrics

### 3.1 Near-Term Goals (Next 4 Weeks)

| Goal | Target | Status |
|------|--------|--------|
| Western US coverage | 500+ quality events across 11 states | In progress |
| Data quality score avg | >50/100 across all events | Partially met |
| Banner coverage | >80% of events have a non-placeholder banner | Partially met |
| Enrichment rate | >60% of events have address + start time | In progress |
| Dedup rate | <5% duplicate events visible to users | Met (simple dedup works) |

### 3.2 Medium-Term Goals (Next 3 Months)

| Goal | Target |
|------|--------|
| National coverage | 2,000+ events across all 50 states |
| Automated scheduling | Pipeline runs on schedule without manual intervention |
| Source registry | Database-driven source configuration |
| Admin review queue | UI for approving/rejecting pipeline output |
| Eventbrite API integration | Structured data from Eventbrite API (not just scraping) |

### 3.3 Quality Thresholds for Ingestable Events

An event must have ALL of the following to be published:
- Title that references a vehicle/automotive context
- Start date in the future (or within 7 days past)
- City + State at minimum
- Event type classification
- Quality score >= 50 (auto-publish at >= 70)

---

## 4. Pipeline Architecture (Implemented)

```
┌─────────────────────────────────────────────────────────────────────────┐
│                    DISCOVERY & SCRAPING                                   │
│  CarCruiseFinder HTML scraper → Brave Search API → Manual JSON input     │
│  scrape-western-shows.mjs · smart-extract.mjs                            │
└─────────────────────────────┬───────────────────────────────────────────┘
                              │  JSON array of events
                              ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    IMPORT & INGESTION                                     │
│  Nominatim geocoding → Admission fee parsing → Quality gate              │
│  Slug generation → Supabase INSERT → Recurring expansion                 │
│  import-generic.mjs · import-helpers.mjs                                 │
└─────────────────────────────┬───────────────────────────────────────────┘
                              │  Event IDs
                              ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    POST-IMPORT ORCHESTRATION                              │
│  For each new event → Banner Pipeline → Enrichment Pipeline              │
│  post-import.mjs                                                         │
└──────────────┬──────────────────────────────────┬───────────────────────┘
               │                                  │
               ▼                                  ▼
┌──────────────────────────────┐  ┌──────────────────────────────────────┐
│     BANNER PIPELINE          │  │     ENRICHMENT PIPELINE              │
│ 1. JSON-LD image             │  │ 1. Source URL structured data        │
│ 2. og:image / twitter:image  │  │ 2. Follow outbound links             │
│ 3. Outbound link images      │  │ 3. Registration URL detection        │
│ 4. Page image heuristics     │  │ 4. Brave web search                  │
│ 5. Brave image search        │  │ 5. Gemini AI extraction              │
│ 6. AI classification gate    │  │ 5b. Reverse geocode venue name       │
│ 7. SVG template fallback     │  │ 6. Quality scoring                   │
│ 8. AI-generated banner       │  │                                      │
│ → sharp resize → R2 upload   │  │ → Supabase PATCH                     │
│ banner-pipeline.mjs          │  │ enrich-pipeline.mjs                  │
└──────────────────────────────┘  └──────────────────────────────────────┘
```

### 4.1 Data Flow Summary

1. **Discovery:** `scrape-western-shows.mjs` scrapes CarCruiseFinder by state + runs Brave searches → outputs JSON file
2. **Import:** `import-generic.mjs` reads JSON, geocodes cities, parses fees, quality-gates, inserts to `event_events`
3. **Post-Import:** `post-import.mjs` runs banner-pipeline + enrich-pipeline on each new event
4. **Enrichment:** Fetches source URLs, follows links, searches web, uses Gemini to fill missing fields
5. **Banners:** Multi-step image sourcing with scoring, AI gate, R2 upload
6. **Ad-hoc:** `smart-extract.mjs` for one-off URL extraction; `batch-extract.sh` for batch updates

---

## 5. Phase 1: Discovery & Scraping

### 5.1 CarCruiseFinder Scraper (Primary Source)

The most reliable structured source. Uses The Events Calendar WordPress plugin with consistent HTML structure.

**Implementation:** `scrape-western-shows.mjs`

```
Source: carcruisefinder.com/car-shows/category/{state-slug}/
Method: HTML parsing of <article class="tribe_events"> blocks
Fields extracted:
  - Event name (from title link)
  - Date + end date (from datetime attributes)
  - Venue name (from venue-title span)
  - City/State (from address block)
  - Street address (from address block)
  - Source URL (event detail page link)
Pagination: Follows page/N/ links up to 15 pages
Rate limit: 2s between page fetches
```

**Validation rules:**
- Event name >= 5 chars
- Date is in the future
- Not a non-automotive event (filters: rc show, bicycle show, boat show, dog show, etc.)
- Not a page title / navigation artifact

### 5.2 Brave Search Discovery (Secondary Source)

Supplements CarCruiseFinder with events not listed there.

```
Queries per state:
  - "car show" {State Full Name} 2026
  - "car show" OR "cruise in" {State Full Name} 2026 schedule

Processing:
  - Extract dates from title + description text
  - Extract city from "City, ST" pattern
  - Filter non-automotive results
  - Dedup against CarCruiseFinder results
```

### 5.3 Smart Extract (Any URL)

`smart-extract.mjs` handles arbitrary URLs using Gemini:

1. **Fetch page** → strip HTML to text (preserve JSON-LD, meta tags)
2. **Detect page type:** Ask Gemini if it's a listing or single event
3. **If listing:** Extract event links → follow each one (max 30)
4. **For each event page:** Gemini structured extraction with schema enforcement
5. **Output:** JSON array of extracted events

**Gemini Schema (enforced via `responseMimeType: 'application/json'`):**
```javascript
{
  event_name, date, end_date, start_time, end_time,
  location_name, address, city, state, zip,
  description, admission_fee_text, is_free_spectator,
  registration_fee_amount, spectator_fee_amount,
  contact_email, contact_phone, registration_url,
  organizer_website, recurring_schedule, max_vehicles, event_type
}
```

### 5.4 Dedup at Discovery Time

Before importing, events are deduped against existing Supabase records:

```javascript
// Key: lowercase name | date | lowercase city | uppercase state
const key = `${name.toLowerCase().trim()}|${date}|${city.toLowerCase().trim()}|${state.toUpperCase()}`;
```

Fetches up to 2,000 existing events for comparison. Simple but effective for current scale.

### 5.5 Source Coverage Plan

#### Currently Active
| Source | Type | States | Method |
|--------|------|--------|--------|
| CarCruiseFinder | HTML scraping | WA, OR, CA, ID, MT, WY, NV, UT, CO, AZ, NM | Structured HTML parsing |
| Brave Search | Web search | Same 11 states | Search result extraction |
| WA Car Culture | HTML scraping | WA | JSON-LD + regex (legacy) |

#### Next to Activate (see Source Intelligence, Section 13, and Forward Roadmap, Section 17)

---

## 6. Phase 2: LLM Extraction

### 6.1 Gemini 2.0 Flash

**Why Gemini over Claude Haiku (v1 plan):**
- Native structured JSON output via `responseSchema` — no prompt-based JSON extraction needed
- Gemini Flash is free-tier / very cheap for this volume
- Also handles image generation (used in banner pipeline)
- `responseMimeType: 'application/json'` guarantees valid JSON output

**Extraction prompt:**
```
Extract structured car show/event data from this web page text.
Return ONLY valid JSON matching the schema.
Use null for any field you cannot determine with confidence.
For dates, use the year 2026 unless the page clearly states otherwise.

{optional: Known event name, city, state if available}

Page text:
---
{stripped HTML with JSON-LD and meta tags preserved}
---
```

### 6.2 Page Type Detection

Before extraction, Gemini classifies the page:
```
Analyze this web page. Is it a SINGLE EVENT page or a LISTING of multiple events?
If LISTING: return event names with link indices
If SINGLE EVENT: return empty events array
```

This enables `smart-extract.mjs --follow` mode to crawl listing sites automatically.

### 6.3 Extraction Quality Controls

- Date validation: reject if year >2 years future or >1 year past
- State code validation: must be 2-letter US code
- Automotive relevance: `is_automotive` field from AI
- Confidence threshold: `< 0.6` flagged for review
- Max text input: 8,000 chars (truncated)

---

## 7. Phase 3: Import & Ingestion

### 7.1 Import Flow (`import-generic.mjs`)

```
For each event in JSON array:
  1. Geocode city/state via Nominatim (cached by city|state key, 1.1s rate limit)
  2. Parse admission fees → { is_free_spectator, registration_fee_amount, spectator_fee_amount }
  3. Clean address (strip city/state/zip suffix to avoid duplicating columns)
  4. Generate slug from name (lowercase, alphanumeric, max 60 chars)
  5. Apply quality gate → set status='draft' if missing date or short description
  6. INSERT into event_events (retry up to 3x with slug suffix for conflicts)
  7. Collect new event IDs for post-import processing
  8. Run post-import.mjs on each new event (unless --skip-enrich)
```

### 7.2 Quality Gate (at Import)

```javascript
function applyQualityGate(row) {
  if (!row.date) → status = 'draft', reason: 'missing_date'
  if (!row.description || row.description.length < 50) → status = 'draft', reason: 'short_description'
}
```

Events flagged as draft are still imported but won't appear in public listings until enriched.

### 7.3 Admission Fee Parsing

Regex-based extraction from free text:
- **Free detection:** "free", "no charge", "complimentary", "free for spectators"
- **Registration fee:** "$XX entry/registration/per car"
- **Spectator fee:** "$XX spectator/admission/per person/gate"
- Both patterns also match reversed format: "admission: $XX"

### 7.4 Recurring Event Handling

`expandRecurringSchedule()` generates future instances for:
- Weekly patterns: "Every Saturday", "Every Sunday"
- Monthly patterns: "1st Friday of each month", "2nd Saturday"
- Respects month ranges: "Every Saturday Apr-Oct"
- Generates instances 3 months forward
- Handles "last" occurrences: "Last Saturday of each month"

Currently, recurring expansion creates child events linked via `parent_event_id`. The `collapse-recurring.mjs` script can reverse this if the model changes.

---

## 8. Phase 4: Enrichment Pipeline

### 8.1 Overview (`enrich-pipeline.mjs`)

A 6-step pipeline that fills missing fields for events already in the database. Runs per-event, accumulating improvements through a context object.

**Target fields:** start_time, end_time, address, registration_url, organizer_website, admission_fee_text, description, zip, location_name

### 8.2 Step 1: Source URL Structured Data

Fetches the event's `source_url` and extracts:
- **JSON-LD** (`@type: Event`): start/end times, address, postal code, offers URL, description
- **OpenGraph meta tags**: `og:description`
- **All URLs on page**: scanned for registration patterns (Eventbrite, Google Forms, Jotform, Motorsportreg)

### 8.3 Step 2: Follow Outbound Links

From the source page HTML, follows up to 4 "interesting" links:
- Links with text matching: website, more info, register, facebook, official, event page, sign up, tickets
- Links matching: `facebook.com/events/`, `eventbrite.com/e/`

Each followed page is scanned for JSON-LD, meta tags, and registration URLs.

### 8.4 Step 3: Registration URL Detection

Deduplicates all collected registration URLs and selects the best:
```
Priority: Eventbrite > Facebook Events > Google Forms > Others
```

**Blocklist:** Facebook pages (not events), Weebly signup, forum registration pages

Also detects organizer websites (non-directory domains from outbound links).

### 8.5 Step 4: Brave Web Search

Only runs if start_time, address, or registration_url is still missing after steps 1-3.

```
Query: "{event name}" {city} {state} {year}
Results: Top 3 web results
```

Each result page is fetched and scanned for JSON-LD, meta tags, and registration URLs. Step 3 re-runs with the new URLs.

**Rate limiting:** Retries on 429 with exponential backoff (5s, 10s, 15s).

### 8.6 Step 5: Gemini AI Extraction

Only runs if fields are still missing after all previous steps. Sends all collected page text (up to 15K chars) to Gemini:

```
Extract event details for "{name}" from this content. Return JSON:
{
  start_time, end_time, street_address, city, state, zip,
  registration_url, organizer_website, admission_fee, description
}
```

### 8.7 Step 5b: Venue Name Enrichment

If the event has lat/lng but no `location_name`, uses Nominatim reverse geocoding:
- Looks for amenity, building, leisure, or tourism names
- Rejects street addresses (won't use "Main Street" as a venue name)
- Rate limited to 1.1s between requests

### 8.8 Step 6: Quality Scoring

Computes a data quality score (0-100):

| Field | Points |
|-------|--------|
| Has date | 15 |
| Has start_time | 10 |
| Has end_time | 5 |
| Has address (>= 10 chars) | 15 |
| Has lat/lng (geocoded) | 10 |
| Has registration_url | 10 |
| Has organizer_website (non-directory) | 10 |
| Has description (> 100 chars) | 10 |
| Has real banner (not placeholder) | 15 |
| **Total** | **100** |

### 8.9 Improvement Rules

- **Never overwrite** existing non-null data
- **Never overwrite** a previous improvement from a higher-priority step
- **Clean addresses** to avoid duplicating city/state already stored in separate columns
- **Directory site filter**: organizer_website must not be a known directory/aggregator domain

### 8.10 Directory Site Blocklist

```javascript
const DIRECTORY_SITES = [
  /carcruisefinder\.com/i,
  /westernpacificcruisecalendar/i,
  /dupontregistry\.com/i,
  /carshowsusa\.com/i,
  /floridascarshows\.com/i,
  /autoeventguide\.com/i,
  /cruisinusa\.com/i,
  /carshownation\.com/i,
];
```

---

## 9. Phase 5: Banner & Image Pipeline

### 9.1 Overview (`banner-pipeline.mjs`)

The most sophisticated pipeline component. Finds or generates a banner image for each event, scores candidates, and uploads the best to Cloudflare R2.

**Output:** 1200px wide WebP image at `assets.myrestoevent.com/event-banners/{id}.webp`

### 9.2 Image Scoring Algorithm

Every candidate image is scored 0-100:

```
Base score: 40 (if downloadable and >= 400px wide and >= 20KB)
+ Size > 50KB: +10
+ Size > 100KB: +5
+ Width >= 600px: +10
+ Width >= 1000px: +5
+ Aspect ratio 1.3-2.2 (banner-shaped): +15
+ Aspect ratio 1.0-3.0 (acceptable): +5
+ Height 300-900px: +5
```

**Blocklist:** Known directory site images, site-wide ads, logos, previously used images.

### 9.3 Pipeline Steps

**Step 1: JSON-LD Structured Data**
- Parse `<script type="application/ld+json">` for `Event.image`

**Step 2: Meta Tags**
- Extract `og:image` and `twitter:image`
- Score both, keep the best

**Step 3: Outbound Links**
- Follow links with text: "website", "facebook", "more info", "official", "event page"
- Extract og:image from each followed page

**Step 4: Page Image Heuristics**
- Scan all `<img>` tags on source page
- Sort by declared width + alt text relevance to event name
- Score top 5 candidates

**Step 5: Brave Image Search**
- Search: `"{event name}" car show`
- Filter out directory site images
- Score top 3 results

**Step 6: AI Classification Gate**
- Only for candidates scoring 40-70 (uncertain quality)
- Sends image to Gemini: "Is this a specific car show flyer/poster, or stock/logo/generic?"
- Boost to 75 if classified as "flyer"; reject if classified as stock/logo/generic

**Step 7: SVG Template Banner**
- Generates a styled SVG banner with event name, type, location, date
- Dark gradient background, gold accent border, wrapped text
- Score: 50 (fallback quality)

**Step 8: AI-Generated Banner**
- Gemini image generation with car-show-specific prompt
- "Vintage Americana, classic cars, chrome details"
- Score: 45 (lower than template due to inconsistent quality)

**Early exit:** If any step produces a candidate scoring >70, pipeline stops and uses it.

### 9.4 Image Processing

All winning images are processed through Sharp before upload:
```javascript
sharp(imgBuf)
  .resize({ width: 1200, withoutEnlargement: true })
  .webp({ quality: 82 })
  .toBuffer()
```

Uploaded to R2: `event-banners/{eventId}.webp`

Database updated: `banner_url`, `banner_source` ('structured_data' | 'meta_tag' | 'outbound_link' | 'heuristic' | 'brave_search' | 'pipeline' | 'scraped' | 'ai' | 'template'), `image_score`, `image_last_checked`

---

## 10. Phase 6: Quality Scoring & Gating

### 10.1 Two-Tier Scoring

**Import-time quality gate** (simple):
- Missing date → `status: 'draft'`
- Description < 50 chars → `status: 'draft'`

**Enrichment-time quality score** (comprehensive):
- 0-100 scale based on field completeness (see Section 8.8)
- Stored in `data_quality_score` column
- Used by `post-import.mjs --all-low-quality` to re-enrich low-scoring events

### 10.2 Gating Rules

| Score | Action |
|-------|--------|
| 70-100 | Auto-published, high confidence |
| 50-69 | Published but flagged for enrichment |
| 30-49 | Draft — needs manual review or better source |
| < 30 | Draft — likely missing critical fields |

### 10.3 Spam & Non-Automotive Filter

**Hard filters (at scrape time):**
```javascript
const BAD_KEYWORDS = /\b(rc show|bicycle show|boat show|dog show|air show|gun show|
  home show|craft show|art show|quilt show|flower show|garden show|
  livestock show|horse show|cancelled|canceled)\b/i;
```

**LLM filter:** `is_automotive` field from Gemini extraction — events classified as non-automotive are discarded.

---

## 11. Phase 7: Post-Import Orchestration

### 11.1 `post-import.mjs`

Chains banner-pipeline and enrich-pipeline per event:

```
For each event ID:
  1. Run banner-pipeline.mjs --event-id {id}
  2. Run enrich-pipeline.mjs --event-id {id}
  3. Rate limit: 1s between events
```

**Modes:**
- `--event-id <uuid>`: Single event
- `--since <minutes>`: All events created in last N minutes
- `--all-low-quality`: All events with quality score < 50 (skips recently enriched)
- `--dry-run`: Print what would be processed

### 11.2 `import-and-enrich.sh`

Bash orchestrator for full pipeline runs:

```bash
import-and-enrich.sh wa       # Import WA + post-import each
import-and-enrich.sh ca       # Import CA + post-import each
import-and-enrich.sh all      # Import WA + CA (skip enrich) + post-import recent
import-and-enrich.sh backfill # Re-enrich all low-quality events
```

Logs to `logs/import-{timestamp}.log`.

---

## 12. Deduplication Strategy

### 12.1 Current (Simple Key Match)

At scrape/import time:
```
Key: lowercase(name) | date | lowercase(city) | uppercase(state)
```

Fetches existing events from Supabase, builds a Set of keys, skips any event whose key already exists.

At import time:
```
Slug-based: If slug conflicts (Postgres unique constraint), retry with -{N} suffix up to 3 times
```

### 12.2 Limitations

- Doesn't handle name variations ("25th Annual Mustang Show" vs "Mustang Show 2026")
- Doesn't handle date mismatches across sources
- No semantic similarity (embeddings not implemented)
- No geographic proximity check

### 12.3 Future Dedup Plan (from v1, adapted)

**Stage 1 — URL match** (implement next):
```sql
SELECT id FROM event_events WHERE source_url = $1
```

**Stage 2 — Normalized fingerprint** (implement next):
```javascript
function fingerprint(e) {
  const titleNorm = e.name.toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\b(the|a|an|and|or|car|show|annual|th|rd|st|nd)\b/g, '')
    .replace(/\s+/g, ' ').trim();
  const dateNorm = e.date; // YYYY-MM-DD
  const stateNorm = e.state.toLowerCase();
  return `${titleNorm}|${dateNorm}|${stateNorm}`;
}
```

**Stage 3 — Semantic similarity** (defer until 10K+ events):
- pgvector embeddings on `title + city + state + date`
- Cosine similarity > 0.92 + same date ± 1 day + same state → candidate duplicate
- Only invest in this when simple dedup starts failing at scale

---

## 13. Source Intelligence & Strategy

### 13.1 The Data Collection Problem

Car show event data is fundamentally fragmented. Research into how directory sites collect data reveals a critical insight: **every directory relies on organizers manually submitting their events via free web forms**. There is no centralized feed, API, or syndication standard for automotive events.

This means:
- **Directories are inherently incomplete.** They only contain events whose organizers found the site and bothered to submit.
- **The biggest events often aren't on directories at all.** Events like Mill Creek Cars and Coffee, Caffeine and Octane (2000+ cars, Atlanta), and Cars & Coffee at COTA (Austin) run their own websites and don't need directory traffic.
- **Multiple directories scraping each other doesn't help.** They all have the same self-submitted data, just duplicated.
- **The real competitive advantage is finding the long tail** — the organizer-run websites, Facebook pages, and Instagram accounts that directories miss.

### 13.2 Source Tiers (Updated)

#### Tier 1 — High Value, Structured, Implement First

| Source | URL | Coverage | Method | Events | Priority |
|--------|-----|----------|--------|--------|----------|
| **CarCruiseFinder** | carcruisefinder.com | All 50 states + Canada | HTML scraping (The Events Calendar plugin) | High | **Active** (11 states), extend to all 50 |
| **CarsAndCoffeeDirectory.com** | carsandcoffeedirectory.com | All 50 states | **JSON-LD scraping** (Next.js + Supabase, schema.org markup) | ~290 nationwide | **High** — best C&C-specific source |
| **CarsAndCoffeeEvents.com** | carsandcoffeeevents.com | Nationwide | **RSS feed** (`/events/feed/` — WordPress + The Events Calendar) | Medium | **High** — structured feed, zero HTML parsing |
| **Eventbrite API** | eventbrite.com | Nationwide | REST API keyword search | High | **High** — best structured data quality |
| **AllEvents.in** | allevents.in | Nationwide | HTML scraping | Very high | **High** — aggregates Facebook events |

**Why CarsAndCoffeeDirectory.com is a priority:** It's built on Next.js + Supabase (same stack as MyRestoEvent) and embeds **JSON-LD schema.org markup** on every event page. This means machine-readable structured data with zero LLM extraction needed. 290 events across all 50 states, specifically C&C events.

**Why CarsAndCoffeeEvents.com via RSS:** Any WordPress site running The Events Calendar plugin exposes an RSS feed at `/events/feed/`. This gives us structured XML with title, date, description, and link — no HTML parsing, no LLM needed. Other sites using this plugin include WesternPacificCruiseCalendar.

#### Tier 2 — National Directories (HTML Scraping)

| Source | URL | Coverage | Notes |
|--------|-----|----------|-------|
| **CarShowz.com** | carshowz.com | Nationwide | Well-established, has geo search, submit form |
| **WesternPacificCruiseCalendar** | westernpacificcruisecalendar.com | Western US + Canada | WordPress + The Events Calendar → RSS available |
| **WashingtonCarCulture** | washingtoncarculture.com | WA only | Legacy scraper exists, lists events directories miss |
| **CarCruiseGuide.com** | carcruiseguide.com/cruises/ | Nationwide | 2025/2026 cruise nights and C&C directory |
| **Car Show Pro** | carshowpro.com | Nationwide | Event management SaaS + free listings (more "official" shows) |

#### Tier 3 — Regional Powerhouses

These are the best sources for specific regions. Each covers their region more deeply than any national site.

| Source | URL | Region | Notes |
|--------|-----|--------|-------|
| **FLA Car Shows** | flacarshows.com | Florida | 2M page views/year, extremely comprehensive |
| **NortheastWheelsEvents.com** | northeastwheelsevents.com | Northeast US | Also runs SoutheastWheels, WestCoastWheels |
| **HTX Cars** | htxcars.com/events/ | Houston, TX | Daily-updated calendar |
| **Visual Foodie** | visualfoodie.com | California | "Official" CA car show schedule |
| **Motor Texas** | motortexas.com | Texas | TX auto shows |
| **iDriveSoCal** | idrivesocal.com/events/ | Southern CA | Very detailed per-event data (addresses, times, frequency) |
| **Oregon Car Culture** | oregoncarculture.com | Oregon | Portland-focused |
| **Wisconsin Motor Events** | wisconsinmotorevents.com/calendar/ | Wisconsin | State-specific |
| **MSMA** | msma.net/msma-events/ | Minnesota | MN Street Machine Association |
| **San Diego Assoc. of Car Clubs** | sandiegoassociationofcarclubs.org | San Diego | Includes lowrider calendar |
| **RIDE-CT** | classiccars.ride-ct.com | Connecticut | Dedicated C&C list for 2026 |

#### Tier 4 — Independent Organizer Sites (The Long Tail)

These are major events with their own websites that typically **don't appear on directory sites**. This is where the biggest discovery gap exists.

| Event | URL | City/Region | Scale | Schedule |
|-------|-----|-------------|-------|----------|
| **Caffeine and Octane** | caffeineandoctane.com | Atlanta, GA | 2000+ cars | Monthly, largest in North America |
| **Gateway Classic Cars "Caffeine and Chrome"** | gatewayclassiccars.com/caffeine-and-chrome | **Multiple US cities** | Multiple locations | Monthly at dealership locations nationwide |
| **Cars & Coffee at COTA** | circuitoftheamericas.com/cars-and-coffee | Austin, TX | Major venue | Select Sundays, $12 |
| **Cars and Coffee LA** | carsandcoffeela.com | Los Angeles, CA | Large | Monthly, Los Feliz |
| **Cars and Coffee Miami** | carsandcoffeemiami.com | Miami, FL | Large | Multiple per month, ticketed |
| **Portland Cars and Coffee** | portlandcarsandcoffee.com/calendar/ | Portland, OR | Medium | Every Saturday |
| **Nashville Cars and Coffee** | nashvillecarsncoffee.com/events/ | Nashville, TN | Large | At Superspeedway |
| **Cars & Coffee Charlotte** | charlottemotorspeedway.com/.../cars-and-coffee | Charlotte, NC | Large | 3rd Saturday monthly, free |
| **Arizona Cars and Coffee** | arizonacarsandcoffee.com | Phoenix, AZ | Medium | Curated calendar + vendor directory |
| **Mesa Cars & Coffee** | mesacarsandcoffee.com/upcoming-events | Mesa, AZ | Medium | Monthly |
| **Cars and Coffee Darien** | carsandcoffeedarien.com/upcoming-event-schedule/ | Darien, CT | Medium | Scheduled through fall 2026 |
| **Caffeine & Carburetors** | caffeineandcarburetors.com | New Canaan, CT | Large | Major Northeast event |
| **Coffee and Cars (Bentonville)** | coffeeandcars.net | Bentonville, AR | Regional flagship | Monthly |
| **High Octane Cafe** | highoctanecafe.com/cars-coffee-schedule/ | Michigan | Medium | Themed events (Tacos & Turbos, etc.) |
| **Mill Creek Cars and Coffee** | millcreekcarsandcoffee.com | Mill Creek, WA | Medium | Recurring |
| **Lake Washington C&C** | zhoffner.com/Lake-Washington-Cars-and-Coffee | Seattle, WA | Medium | Weekly Sundays 10am |
| **Driveshare Events** | blog.driveshare.com | National | Classic car focused | Club directory with events |

**Key insight: Gateway Classic Cars** runs "Caffeine and Chrome" events at dealership locations in multiple US cities. One organizer site = events in many markets. Look for similar multi-location organizers.

#### Tier 5 — APIs and Structured Feeds

| Source | Type | Notes |
|--------|------|-------|
| **WordPress RSS feeds** | RSS/XML | Any site using The Events Calendar plugin exposes `/events/feed/` — structured, no HTML parsing |
| **MotorsportReg.com API** | REST → RSS/Atom/iCal | Focused on racing/driving events but includes car show social events |
| **Google Events** (via HasData API) | JSON | Scrapes Google's event knowledge panel — broad discovery |
| **Eventbrite API** | REST | Keyword search by location, structured dates/addresses/images |

#### Tier 6 — Social Media (Future)

| Source | Approach | Feasibility |
|--------|----------|-------------|
| **Facebook Events** | Apify Facebook Events Scraper or Graph API with business verification | Medium — access is complex but it's the #1 event channel |
| **Instagram** | Monitor hashtags (#carshow, #carsandcoffee, #cruisein) with location | Low — unstructured, images only |
| **Facebook Groups** | Many clubs use FB Groups for communication + a Teamup Calendar link pinned in the group | Medium — requires joining/monitoring groups |

### 13.3 How Directory Sites Collect Data

Understanding this helps us understand their completeness (or lack thereof):

| Site | Collection Method | Completeness |
|------|-------------------|-------------|
| **CarCruiseFinder** | Free submit form + manual curation | Good for shows that self-promote, misses local/informal events |
| **WesternPacificCruiseCalendar** | Ninja Forms submit + WordPress | Good for Pacific NW, organizer-dependent |
| **CarShowz** | Submit form + community tips/corrections | Good nationwide, encourages user corrections |
| **CarsAndCoffeeDirectory** | Submit button + presumably manual research | C&C specific, ~290 events (probably undercounts) |
| **Car Show Pro** | Free listing + proactive outreach (calls organizers) | More "official" shows, may have better organizer data |
| **AllEvents.in** | **Aggregates Facebook events + other sources** | Broadest automated collection, but includes non-automotive noise |

**Common pattern:** All directories offer free submission → reviewed by human editor → published. None have automated ingestion from other sources (except AllEvents.in which scrapes Facebook).

### 13.4 Discovery Strategy: Three Layers

To achieve comprehensive coverage, we need **all three layers** working together:

```
Layer 1: DIRECTORY SCRAPING (breadth)
  ├── CarCruiseFinder (all 50 states, HTML scraping)
  ├── CarsAndCoffeeDirectory (JSON-LD, 50 states)
  ├── CarsAndCoffeeEvents (RSS feed)
  ├── CarShowz (HTML scraping)
  ├── Regional directories (per-state, HTML scraping)
  └── AllEvents.in (HTML scraping, Facebook aggregated)

Layer 2: SEARCH-BASED DISCOVERY (depth)
  ├── Brave Search by city: "cars and coffee" {top 100 cities} 2026
  ├── Brave Search by state: "car show" {state} 2026
  ├── Google Events API (if available): car show + location
  └── Eventbrite API: keyword search by metro area

Layer 3: DIRECT ORGANIZER SCRAPING (long tail)
  ├── Curated seed list of ~50 major organizer websites
  ├── smart-extract.mjs --follow on each organizer site
  ├── New organizer sites discovered from directory outbound links
  └── Multi-location organizers (Gateway Classic Cars, etc.)
```

**Layer 1** gives us the events that organizers actively promote. **Layer 2** finds events that have web presence but aren't on directories. **Layer 3** captures the biggest, most popular events that don't need directories.

### 13.5 Improving Directory Link Following

Currently, when we scrape a directory like CarCruiseFinder, we store the **directory listing URL** as `source_url` — not the organizer's actual website. This limits enrichment quality because the directory page has less data than the organizer's own site.

**Current flow:**
```
CarCruiseFinder listing → source_url = carcruisefinder.com/car-show/xyz/
  → enrich-pipeline fetches directory page
  → finds links to organizer site
  → follows some links (Step 2)
  → but stores directory URL as the canonical source
```

**Improved flow (implement):**
```
CarCruiseFinder listing → follow to CCF detail page at scrape time
  → extract outbound "Website" / "Event Page" links from detail page
  → store organizer URL as organizer_website
  → store CCF URL as source_url (for attribution)
  → enrich-pipeline has the real organizer site to work with
```

**Specific improvements to implement:**

1. **At scrape time in `scrape-western-shows.mjs`:** Follow each event's detail page link (the `source_url`). On the detail page, look for outbound links to the organizer's actual website. Store as `organizer_website` separate from `source_url`.

2. **Smarter link classification in enrich-pipeline:** Currently matches on anchor text ("website", "more info", etc.). Should also match on link **domain** — any link pointing to a different domain from the directory is likely the organizer's real site. Exclude known directory/social/ad domains.

3. **Two-hop enrichment:** Directory → organizer homepage → event-specific page. Some organizer sites have a homepage and a separate `/events` or `/calendar` page. Follow one more level when the first page doesn't have structured event data.

4. **Cross-reference organizer websites:** When we find an organizer website from one directory, check if that same organizer has events on other directories or their own site that we haven't captured yet.

### 13.6 WordPress "The Events Calendar" RSS Exploitation

Many car show directories run WordPress with The Events Calendar plugin. This plugin exposes RSS feeds at predictable URLs:

```
{site}/events/feed/           # All upcoming events
{site}/events/category/{cat}/feed/  # Events by category
```

**Known sites using this plugin:**
- carsandcoffeeevents.com
- westernpacificcruisecalendar.com
- carcruisefinder.com

**RSS feed fields available:**
```xml
<item>
  <title>Event Name</title>
  <link>https://site.com/event/event-name/</link>
  <description>Event description (HTML)</description>
  <dc:date>2026-05-15T09:00:00-07:00</dc:date>
  <ev:startdate>2026-05-15T09:00:00</ev:startdate>
  <ev:enddate>2026-05-15T16:00:00</ev:enddate>
  <ev:location>Venue Name, 123 Main St, City, ST 12345</ev:location>
</item>
```

This gives us structured date, time, location, and description data with **no HTML parsing and no LLM extraction needed**. Building an RSS-based scraper should be the fastest path to new structured data.

### 13.7 City-Level Search Discovery

The current Brave Search queries are state-level ("car show" Washington 2026). This misses local events in smaller cities. A city-level search strategy would catch events like Mill Creek Cars and Coffee:

```
For each of top 200 US cities:
  "cars and coffee" "{city}" 2026
  "car show" "{city}" 2026

For each result:
  - If URL matches a known directory → skip (already scraped)
  - If URL is an organizer site → add to organizer seed list
  - If URL has Event schema.org data → extract directly
  - Otherwise → run through smart-extract.mjs
```

**Cost at Brave free tier (2K queries/month):** 200 cities x 2 queries = 400 queries per run. Could run monthly and stay within free tier.

---

## 14. Data Model (Current)

### 14.1 Primary Table: `event_events`

```typescript
interface EventEvents {
  // Core identity
  id: string;              // UUID PK
  organizer_id: string | null;
  name: string;
  slug: string;            // unique
  description: string | null;
  status: EventStatus;     // draft | registration_open | registration_closed | in_progress | judging | completed | cancelled
  event_type: EventType;   // car_show | cars_and_coffee | cruise_in | swap_meet | charity_run | concours | other

  // Date/time
  date: string | null;     // YYYY-MM-DD
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;

  // Location
  location_name: string | null;
  address: string | null;   // Street address only (no city/state/zip)
  city: string | null;
  state: string | null;     // 2-letter code
  zip: string | null;
  lat: number | null;
  lng: number | null;

  // Media
  banner_url: string | null;
  banner_source: 'ai' | 'og' | 'upload' | 'pipeline' | 'template' | null;
  logo_url: string | null;

  // Links
  website: string | null;
  registration_url: string | null;
  organizer_website: string | null;

  // Fees
  admission_fee_text: string | null;    // Raw text
  is_free_spectator: boolean;
  registration_fee_amount: number | null;
  spectator_fee_amount: number | null;
  registration_fee: number | null;      // Legacy field

  // Contact
  contact_email: string | null;
  contact_phone: string | null;

  // Pipeline metadata
  source: string | null;         // 'scrape' | null (user-created)
  source_url: string | null;
  claimed: boolean;
  claimed_by: string | null;
  recurring_schedule: string | null;
  parent_event_id: string | null;  // FK to self for recurring instances

  // Pipeline quality
  data_quality_score: number | null;
  data_last_enriched: string | null;
  image_score: number | null;
  image_last_checked: string | null;

  // App features
  max_vehicles: number | null;
  voting_enabled: boolean;
  voting_mode: 'auto' | 'manual' | 'disabled';
  voting_open: boolean;
  voting_close_offset: number;
  judging_enabled: boolean;
  merch_enabled: boolean;
  registration_enabled: boolean;
  comments_enabled: boolean;
  featured: boolean;
  club_id: string | null;
  rsvp_count: number;
  view_count: number;
  settings: Record<string, unknown> | null;

  // Timestamps
  created_at: string;
  updated_at: string;
}
```

### 14.2 Tables NOT Yet Created (from v1)

These v1 tables have **not** been implemented. They should be reconsidered based on actual need:

| Table | v1 Purpose | Status | Recommendation |
|-------|-----------|--------|----------------|
| `pipeline_sources` | Source registry | Not built | **Build next** — replace hardcoded source configs |
| `pipeline_jobs` | Job queue | Not built | Defer — CLI scripts work for current volume |
| `pipeline_raw` | Staging table | Not built | Defer — direct insert works for now |
| `pipeline_rejections` | Rejection log | Not built | **Build next** — need visibility into what's filtered |
| `event_change_log` | Audit trail | Not built | Defer — not updating scraped events yet |
| `fetch_cache` | HTTP response cache | Not built | Defer — re-fetching is acceptable at current volume |
| `facebook_pages` | FB page registry | Not built | Defer — Facebook integration deferred |
| `event_weather_cache` | Weather data | Not built | Defer — low priority feature |

---

## 15. Technology Stack (Actual)

| Component | Technology | Notes |
|-----------|-----------|-------|
| **Runtime** | Node.js (ES modules, .mjs) | All scripts use native fetch, no framework |
| **LLM** | Gemini 2.0 Flash (Google) | Extraction, classification, image generation |
| **Web Search** | Brave Search API | Web search + image search |
| **Geocoding** | Nominatim (OpenStreetMap) | Free, 1 req/sec limit |
| **Database** | Supabase (Postgres) | REST API + Management API for SQL |
| **Image Processing** | Sharp (Node.js) | Resize, convert to WebP |
| **Image Storage** | Cloudflare R2 | S3-compatible, assets.myrestoevent.com |
| **Orchestration** | Bash scripts + manual | `import-and-enrich.sh` |
| **HTML Parsing** | Regex-based | No DOM parser (works for structured sources) |
| **Supabase Client** | Direct REST calls + `@supabase/supabase-js` | Mixed usage across scripts |

### 15.1 Credential Management

All credentials stored in `~/.openclaw/credentials/`:
- `supabase-service-key` — Supabase service role key
- `supabase-access-token` — Supabase management API token
- `gemini-api-key` — Google Gemini API key
- `brave-api-key` — Brave Search API key
- `r2-access-key-id` — Cloudflare R2 access key
- `r2-secret-access-key` — Cloudflare R2 secret key

### 15.2 Cost Profile (Current)

| Service | Usage | Monthly Cost |
|---------|-------|-------------|
| Gemini 2.0 Flash | ~500 extractions + ~200 image generations | ~$0 (free tier) |
| Brave Search | ~500 web + image searches | ~$0 (free tier, 2K/mo) |
| Nominatim | ~300 geocode requests | $0 (free) |
| Cloudflare R2 | ~1GB stored, ~10K reads/mo | ~$0.02 |
| Supabase | Standard plan | Already paid |
| **Total incremental** | | **~$0/mo** at current scale |

**At 50K events/month (projected):**

| Service | Usage | Monthly Cost |
|---------|-------|-------------|
| Gemini Flash | 50K extractions | ~$5-10 |
| Brave Search | 5K+ searches (may need paid plan) | ~$9/mo (Basic) |
| R2 Storage | ~10GB stored | ~$0.15 |
| **Total** | | **~$15-20/mo** |

---

## 16. Operational Workflows

### 16.1 Add Events for a New State

```bash
# 1. Scrape (CarCruiseFinder already supports all 50 states via slug)
node scripts/scrape-western-shows.mjs --states TX

# 2. Review output
cat ~/.openclaw/workspace/western-us-shows.json | jq length

# 3. Import (auto-runs post-import enrichment)
# Already done by scrape-western-shows.mjs in non-dry-run mode
```

To add a non-CarCruiseFinder source:
```bash
# 1. Extract from any URL
node scripts/smart-extract.mjs https://example.com/car-shows --follow

# 2. Save output to JSON file
# 3. Import
node scripts/import-generic.mjs /path/to/events.json
```

### 16.2 Enrich Existing Low-Quality Events

```bash
# Backfill all events with quality score < 50 (skips recently enriched)
node scripts/post-import.mjs --all-low-quality

# Or enrich a specific event
node scripts/enrich-pipeline.mjs --event-id <uuid>
```

### 16.3 Fix Banner Images

```bash
# Re-run banner pipeline on events with placeholder banners
node scripts/banner-pipeline.mjs --backfill

# Or for a specific event
node scripts/banner-pipeline.mjs --event-id <uuid>
```

### 16.4 Full Pipeline Run

```bash
# Import + enrich for all configured states
./scripts/import-and-enrich.sh all

# Or just backfill enrichment on low-quality events
./scripts/import-and-enrich.sh backfill
```

---

## 17. Forward Roadmap

### Phase A: Consolidation & Quick Wins (Weeks 1-2)

**Goal:** Clean up existing scripts, extend to all 50 states, add new high-value sources with minimal effort.

| Task | Effort | Impact |
|------|--------|--------|
| Extend `scrape-western-shows.mjs` to all 50 states (rename to `scrape-shows.mjs`) | 1 day | National CarCruiseFinder coverage |
| **Build RSS feed scraper** for WordPress/Events Calendar sites | 1 day | Structured data from CarsAndCoffeeEvents, WesternPacific, others — zero LLM needed |
| **Scrape CarsAndCoffeeDirectory.com** via JSON-LD | 1 day | 290 C&C events across all 50 states with structured schema.org data |
| Create `pipeline_sources` table + source registry | 2 days | Database-driven source config |
| Create `pipeline_rejections` table + logging | 1 day | Visibility into filtered events |
| Add URL-based dedup check before import | 0.5 day | Prevent re-importing same URLs |
| Add normalized fingerprint dedup | 1 day | Handle name variations |
| Consolidate `import-wa-shows.mjs` and `import-ca-shows.mjs` into `import-generic.mjs` | 0.5 day | One importer, not three |
| Deprecate `enrich-events.mjs`, `generate-banners.mjs`, `find-event-images.mjs` | 0.5 day | Remove dead code |
| **Improve directory link-following** in `scrape-western-shows.mjs` — follow CCF detail pages to extract organizer website links at scrape time | 1 day | Better organizer URLs → better enrichment |

### Phase B: Source Expansion (Weeks 3-5)

**Goal:** Integrate API-based sources, national directories, and long-tail organizer sites.

| Task | Effort | Impact |
|------|--------|--------|
| **Eventbrite API integration** (keyword search by metro area) | 3 days | High-quality structured events, nationwide |
| **AllEvents.in scraper** (aggregates Facebook events) | 2 days | Broadest automated collection of local events |
| **CarShowz.com scraper** | 2 days | Well-established nationwide directory |
| **City-level Brave Search discovery** — "cars and coffee" + top 200 US cities | 1 day | Finds organizer sites that state-level search misses (e.g. Mill Creek C&C) |
| **Curated organizer seed list** — build list of ~50 major independent organizer websites (Tier 4 sites) | 1 day | Captures the long tail that directories miss |
| **Batch smart-extract on organizer seed list** — run `smart-extract.mjs --follow` on each | 1 day | Import events from organizer sites directly |
| **Two-hop enrichment** — follow organizer homepage → /events or /calendar page | 1 day | Better data extraction from organizer sites |
| Meetup.com API integration | 2 days | Cars & Coffee groups, driving clubs |
| **Target:** 3,000+ events national, all 50 states covered | | |

### Phase C: Regional Depth & Directory Network (Weeks 6-7)

**Goal:** Add regional powerhouse directories for depth in key markets.

| Task | Effort | Impact |
|------|--------|--------|
| **FLA Car Shows** (flacarshows.com) scraper | 1 day | Deep Florida coverage |
| **NortheastWheelsEvents** + Southeast/WestCoast variants | 2 days | 3 regional directories from one operator |
| **iDriveSoCal** scraper | 1 day | Deep Southern CA coverage with detailed data |
| **HTX Cars** scraper | 1 day | Houston/TX metro events |
| **Visual Foodie CA schedule** scraper | 1 day | California-wide car show schedule |
| **Motor Texas** scraper | 1 day | Texas auto shows |
| AACA national + chapter event scraper | 2 days | Prestigious judged shows |
| NSRA + NHRA event scrapers | 1 day | Street rod + racing-adjacent events |
| **Cross-reference organizer discovery** — when enrichment finds an organizer website, check if they have additional events we haven't captured | 1 day | Organic source growth |
| **Target:** 5,000+ events, deep coverage in CA, FL, TX, Northeast, Pacific NW | | |

### Phase D: Automation & Scheduling (Weeks 8-9)

**Goal:** Pipeline runs on a schedule without manual intervention.

| Task | Effort | Impact |
|------|--------|--------|
| Supabase pg_cron scheduled jobs for scraping | 2 days | Automated discovery |
| Edge Function wrappers for pipeline scripts | 3 days | Cloud-hosted execution |
| Freshness scheduler (re-check events near their date) | 2 days | Data currency |
| Expire past events automatically | 0.5 day | Clean listings |
| Generate recurring event instances on schedule | 1 day | Automatic series expansion |
| Monitoring: Slack alerts for source failures, rejection spikes | 1 day | Operational awareness |
| **RSS feed polling** on schedule (every 6 hours for WordPress event feeds) | 0.5 day | Automatic new event detection from RSS sources |

### Phase E: Intelligence & Scale (Weeks 10-13)

**Goal:** Smarter enrichment, admin tools, scale to 10K+ events.

| Task | Effort | Impact |
|------|--------|--------|
| Admin UI: review queue for medium-confidence events | 4 days | Human-in-the-loop quality |
| Admin UI: source health dashboard | 2 days | Source reliability visibility |
| Admin UI: dedup candidate review | 2 days | Merge near-duplicates |
| pgvector semantic dedup (if simple dedup insufficient at scale) | 3 days | Better dedup at scale |
| Event claiming flow (organizer verification) | 3 days | User engagement |
| Forum scrapers (The H.A.M.B., Samba, etc.) | 3 days | Enthusiast event coverage |
| Marque + era detection in titles/descriptions | 1 day | Better search/filtering |
| **Target:** 10,000+ events, admin tooling operational | | |

### Phase F: Future Considerations

| Feature | Trigger | Effort |
|---------|---------|--------|
| **Facebook Events** via Apify scraper or Graph API | When we need the last 20% of coverage | 5+ days |
| **Google Events API** (via HasData) | If Brave Search isn't finding enough events | 2 days |
| Instagram event discovery | Hashtag monitoring (#carshow, #carsandcoffee) | 3 days |
| **MotorsportReg.com API** | For racing-adjacent car show events | 1 day |
| Weather pre-fetch | User demand for weather on event pages | 1 day |
| Google Maps Geocoding upgrade | If Nominatim accuracy insufficient | 1 day |
| Migrate to Fly.io workers | If Edge Functions hit timeout/memory limits | 3 days |
| Canadian/UK expansion | >80% US coverage | 5+ days |

---

## 18. Legal & Ethical Framework

*(Unchanged from v1 — still applies)*

### 18.1 robots.txt Compliance
- All scrapers should check `robots.txt` before fetching (currently only partially implemented via User-Agent header; full `robots.txt` parsing is a Phase A task)
- Conservative crawl delays: 2s for CarCruiseFinder, 1.1s for Brave API, 1.1s for Nominatim

### 18.2 Data Attribution
- All scraped events store `source_url`
- Display "Source: [site name]" with link on event detail page
- Never claim scraped events as "verified by MyRestoEvent"

### 18.3 PII Handling
- Contact email/phone stored in database, only displayed to authenticated users
- Organizer info from scraped events: if email matches a MyRestoEvent account, link internally

### 18.4 Rate Limiting & Politeness

| Target | Delay | Concurrent |
|--------|-------|-----------|
| CarCruiseFinder | 2s | 1 |
| Brave Search API | 1.1s | 1 |
| Nominatim | 1.1s | 1 |
| Gemini API | None (rate limits handled by Google) | 1 |
| Any unknown site | 1s | 1 |

### 18.5 User-Agent

All HTTP requests use: `MyRestoEvent/1.0 (myrestoevent.com)` or similar identifying string.

---

## 19. Open Questions

| # | Question | Priority | Notes |
|---|---------|----------|-------|
| 1 | **Eventbrite API access** — Free tier sufficient (1K req/hr)? Need paid plan for national coverage? | High | Phase B blocker |
| 2 | **AllEvents.in scraping legality** — They aggregate Facebook events. Is scraping their aggregation of Facebook data a ToS concern? | High | Research before building scraper |
| 3 | **RSS feed reliability** — Do WordPress Events Calendar RSS feeds include all events or just recent? Do they paginate? Need to test with CarsAndCoffeeEvents.com and WesternPacific. | High | Test before relying on RSS as primary method |
| 4 | **CarsAndCoffeeDirectory.com** — Built on Next.js/Supabase. Does it use SSR or client-side rendering? If client-rendered, we need headless browser. If SSR, JSON-LD is in initial HTML. | High | Test before building scraper |
| 5 | **Scheduling infrastructure** — pg_cron + Edge Functions, or external scheduler (GitHub Actions, Fly.io cron)? | Medium | Phase D decision |
| 6 | **Dedup at scale** — At what event count does simple key matching break down? When to invest in pgvector? | Low | Monitor as we grow |
| 7 | **CarCruiseFinder reliability** — Site uses The Events Calendar plugin; if they change themes/plugins, scraper breaks. RSS feed is more resilient — should we switch? | Medium | RSS feed approach is more stable |
| 8 | **Organizer seed list curation** — How do we maintain the list of ~50 major organizer websites? Manual? Discovered automatically from directory outbound links? | Medium | Phase B design decision |
| 9 | **Brave Search paid plan** — Free tier is 2K queries/month. City-level search for 200 cities uses 400 queries/run. At monthly runs + enrichment, we'll need paid tier soon. | Medium | Budget for $9/mo Basic plan |
| 10 | **Multi-source event merging** — When the same event appears on CarCruiseFinder, CarsAndCoffeeDirectory, and Eventbrite, how do we merge data from all three into one record? Currently we just skip duplicates. Should we merge fields from multiple sources to build the most complete record? | High | Important for data quality at scale |
| 11 | **robots.txt enforcement** — Currently not parsing robots.txt. Should we add formal compliance before scaling to more sites? | High | Phase A task |
| 12 | **Event claiming UX** — How does an organizer prove they own an event? Email match? Facebook page ownership? | Medium | Phase E design decision |
| 13 | **Source attribution display** — "Source: CarCruiseFinder" or "Originally listed on CarCruiseFinder"? How prominent? | Low | Design decision |
| 14 | **Script consolidation** — Should we build a unified CLI (`pipeline scrape`, `pipeline import`, `pipeline enrich`) instead of separate scripts? | Medium | Phase A consideration |
| 15 | **Facebook Events via Apify** — Apify offers a Facebook Events Scraper. Cost? Legality? Would this fill the biggest remaining gap in coverage? | Medium | Evaluate when Tier 1-3 sources are exhausted |

---

## Appendix A: Script Dependency Graph

```
scrape-western-shows.mjs
  └── import-generic.mjs (auto-invoked)
        ├── import-helpers.mjs (quality gate, fee parser, recurring)
        └── post-import.mjs (per event)
              ├── banner-pipeline.mjs
              └── enrich-pipeline.mjs

smart-extract.mjs (standalone or batch-extract.sh)
  └── (outputs JSON for manual import or --update mode)

import-and-enrich.sh
  ├── import-wa-shows.mjs (legacy)
  ├── import-ca-shows.mjs (legacy)
  └── post-import.mjs --since / --all-low-quality
```

## Appendix B: Gemini Extraction Schema

```javascript
const SCHEMA = {
  type: "object",
  properties: {
    event_name: { type: "string" },
    date: { type: "string", description: "YYYY-MM-DD or null" },
    end_date: { type: "string", description: "YYYY-MM-DD if multi-day, or null" },
    start_time: { type: "string", description: "'9:00 AM' or null" },
    end_time: { type: "string", description: "'4:00 PM' or null" },
    location_name: { type: "string", description: "Venue name, not street address" },
    address: { type: "string", description: "Street address only" },
    city: { type: "string" },
    state: { type: "string", description: "2-letter state code" },
    zip: { type: "string" },
    description: { type: "string", description: "2-3 sentence event description" },
    admission_fee_text: { type: "string" },
    is_free_spectator: { type: "boolean" },
    registration_fee_amount: { type: "number" },
    spectator_fee_amount: { type: "number" },
    contact_email: { type: "string" },
    contact_phone: { type: "string" },
    registration_url: { type: "string" },
    organizer_website: { type: "string" },
    recurring_schedule: { type: "string" },
    max_vehicles: { type: "number" },
    event_type: { type: "string", enum: ["car_show","cruise_in","swap_meet","cars_and_coffee","auction","race","rally","other"] },
  },
  required: ["event_name"]
};
```

---

*This PRD reflects the pipeline as built through March 2026. Update as capabilities evolve.*
