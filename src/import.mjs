#!/usr/bin/env node
/**
 * Generic event importer — reads any JSON array of events and imports to Supabase.
 * Handles dedup (fingerprint: name + date + city + state), geocoding, quality scoring.
 *
 * Usage as module:
 *   import { importEvents } from './import.mjs';
 *   await importEvents('path/to/events.json');
 *
 * Usage as CLI:
 *   node src/import.mjs <path-to-json-file> [--skip-enrich] [--dry-run]
 */
import { readFileSync } from 'fs';
import { eventSlug } from './helpers/slug.mjs';
import { calcQualityScore, autoPublishStatus } from './helpers/quality.mjs';
import { fingerprint, locationFingerprint, normalizeUrl } from './helpers/dedup.mjs';
import { isDirectorySite } from './enrichment/source-scrape.mjs';
import { geocode } from './helpers/geocode.mjs';
import { sbPost, sbGet } from './helpers/supabase.mjs';

// ── Valid CarsAndCrews event types ──────────────────────────────────────────
const VALID_EVENT_TYPES = new Set([
  'car_show', 'cars_and_coffee', 'cruise_in', 'cruise',
  'swap_meet', 'track_day', 'auction', 'workshop', 'meetup', 'other',
]);

const CHARITY_KEYWORDS = /\b(charity|fundrais|benefit|proceeds\s+go|donation|non.?profit|nonprofit)\b/i;

// ── Address Cleaning ────────────────────────────────────────────────────────

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function cleanAddress(address, city, state) {
  if (!address) return null;
  if (!city || !state) return address;
  const pattern = new RegExp(
    `,?\\s*${escapeRegex(city)}\\s*,\\s*${escapeRegex(state)}(\\s+\\d{5}(-\\d{4})?)?(\\s*,\\s*(USA|United States|US))?\\s*$`,
    'i',
  );
  const cleaned = address.replace(pattern, '').trim();
  return cleaned || null;
}

// ── Admission Fee Parser ────────────────────────────────────────────────────

export function parseAdmissionFee(text) {
  const result = {
    is_free_spectator: false,
    registration_fee_amount: null,
    spectator_fee_amount: null,
    admission_fee_text: text || null,
  };
  if (!text) return result;

  if (/\bfree\b|no charge|no cost|complimentary/i.test(text)) {
    result.is_free_spectator = true;
  }
  if (/free\s*(for\s*)?(spectator|admission|viewing|public)/i.test(text)) {
    result.is_free_spectator = true;
  }
  if (/^free\s*(event)?$/i.test(text.trim())) {
    result.is_free_spectator = true;
  }

  const regMatch = text.match(/\$(\d+(?:\.\d{2})?)\s*(?:entry|registration|per\s*(?:car|vehicle)|to\s*(?:enter|register|show))/i);
  if (regMatch) result.registration_fee_amount = parseFloat(regMatch[1]);

  const specMatch = text.match(/\$(\d+(?:\.\d{2})?)\s*(?:spectator|admission|per\s*person|gate|viewing)/i);
  if (specMatch) result.spectator_fee_amount = parseFloat(specMatch[1]);

  const specMatch2 = text.match(/(?:spectator|admission|gate)\s*(?:fee)?[:\s]*\$(\d+(?:\.\d{2})?)/i);
  if (specMatch2 && !result.spectator_fee_amount) {
    result.spectator_fee_amount = parseFloat(specMatch2[1]);
  }

  const regMatch2 = text.match(/(?:entry|registration)\s*(?:fee)?[:\s]*\$(\d+(?:\.\d{2})?)/i);
  if (regMatch2 && !result.registration_fee_amount) {
    result.registration_fee_amount = parseFloat(regMatch2[1]);
  }

  return result;
}

// ── Build Row ───────────────────────────────────────────────────────────────

export function buildRow(show, geo) {
  const slug = eventSlug(show.name, show.city, show.state);
  const startDate = (show.date && show.date !== 'recurring') ? show.date : null;
  const fees = parseAdmissionFee(show.admission_fee || show.admission_fee_text || null);

  const eventType = VALID_EVENT_TYPES.has(show.event_type) ? show.event_type : 'car_show';

  const isCharity = CHARITY_KEYWORDS.test(show.name || '') || CHARITY_KEYWORDS.test(show.description || '');

  const row = {
    name: show.name,
    slug,
    description: show.description || null,
    event_type: eventType,
    date: startDate,
    end_date: show.end_date || null,
    start_time: show.time_start || show.start_time || null,
    end_time: show.time_end || show.end_time || null,
    location_name: show.location_name || show.venue || null,
    address: cleanAddress(show.address, show.city, show.state),
    city: show.city || null,
    state: show.state || null,
    zip: show.zip || null,
    lat: geo?.lat || null,
    lng: geo?.lng || null,
    website: show.website || show.organizer_website || show.source_url || null,
    registration_url: show.registration_url || null,
    source: 'crawled',
    source_url: show.source_url || null,
    is_charity: isCharity,
    recurring_schedule: (show.date === 'recurring' ? show.recurring_schedule : null)
      || show.recurring_schedule || null,
    contact_email: show.contact_email || null,
    contact_phone: show.contact_phone || null,
    organizer_name: show.organizer_name || null,
    organizer_website: show.organizer_website || null,
    ...fees,
  };

  const { score } = calcQualityScore(row);
  row.data_quality_score = score;
  row.status = autoPublishStatus(row);

  return row;
}

// ── Dedup Check ─────────────────────────────────────────────────────────────

/**
 * Check if an event already exists based on a pre-loaded set of keys/URLs.
 * Also checks series key (name + empty date + city + state) for recurring dedup.
 */
export function isDuplicate(showOrName, existingOrCity, state, date, maybeExistingKeys) {
  const show = typeof showOrName === 'object' && showOrName !== null
    ? showOrName
    : { name: showOrName, city: existingOrCity, state, date };

  const existing = maybeExistingKeys instanceof Set
    ? { keys: maybeExistingKeys, urls: new Set(), locations: new Set() }
    : (existingOrCity?.keys ? existingOrCity : { keys: existingOrCity || new Set(), urls: new Set(), locations: new Set() });

  const exactKey = fingerprint(show.name, show.date, show.city, show.state);
  if (existing.keys.has(exactKey)) return true;
  const seriesKey = fingerprint(show.name, '', show.city, show.state);
  if (existing.keys.has(seriesKey)) return true;

  const locationKey = locationFingerprint(show);
  if (locationKey && existing.locations?.has(locationKey)) return true;

  const urls = [
    show.source_url,
    show.registration_url,
    !isDirectorySite(show.website) ? show.website : null,
    !isDirectorySite(show.organizer_website) ? show.organizer_website : null,
  ]
    .map(normalizeUrl)
    .filter(Boolean);
  return urls.some(url => existing.urls.has(url));
}

// ── Fetch existing event keys from Supabase ─────────────────────────────────

export async function fetchExistingKeys() {
  const PAGE = 1000;
  let offset = 0;
  const allData = [];
  while (true) {
    const batch = await sbGet(
      `events?select=name,date,city,state,source_url,registration_url,website,organizer_website&limit=${PAGE}&offset=${offset}`,
    );
    if (!Array.isArray(batch) || batch.length === 0) break;
    allData.push(...batch);
    if (batch.length < PAGE) break;
    offset += PAGE;
  }
  return {
    keys: new Set(allData.map(ev => fingerprint(ev.name, ev.date, ev.city, ev.state))),
    urls: new Set(
      allData
        .flatMap(ev => [
          ev.source_url,
          ev.registration_url,
          !isDirectorySite(ev.website) ? ev.website : null,
          !isDirectorySite(ev.organizer_website) ? ev.organizer_website : null,
        ])
        .map(normalizeUrl)
        .filter(Boolean),
    ),
    locations: new Set(allData.map(ev => locationFingerprint(ev)).filter(Boolean)),
  };
}

// ── Import Events ───────────────────────────────────────────────────────────

export async function importEvents(filePath, { dryRun = false } = {}) {
  const raw = JSON.parse(readFileSync(filePath, 'utf-8'));
  const shows = Array.isArray(raw) ? raw : raw.shows || raw.events || [];
  console.log(`Importing ${shows.length} events from ${filePath}...`);

  const existing = await fetchExistingKeys();
  console.log(`Loaded ${existing.keys.size} existing events for dedup`);

  const geocodeCache = {};
  const newEventIds = [];
  let imported = 0, skipped = 0, errors = 0;

  for (const show of shows) {
    try {
      const cacheKey = `${show.city}|${show.state}`;
      let geo = geocodeCache[cacheKey];
      if (!geo && show.city) {
        geo = await geocode(show.city, show.state);
        geocodeCache[cacheKey] = geo;
      }

      const row = buildRow(show, geo);

      if (isDuplicate({ ...show, ...row }, existing)) {
        skipped++;
        console.log(`  skip (dup): ${show.name} (${show.city}, ${show.state}) ${row.date || 'no date'}`);
        continue;
      }

      if (dryRun) {
        imported++;
        console.log(`  [dry-run] ${show.name} (${show.city}, ${show.state}) score=${row.data_quality_score}`);
        continue;
      }

      let attempt = 0;
      while (attempt < 3) {
        const trySlug = attempt === 0 ? row.slug : `${row.slug}-${attempt + 1}`;
        try {
          row.slug = trySlug;
          const inserted = await sbPost('events', row);
          imported++;
          if (inserted?.[0]?.id) newEventIds.push(inserted[0].id);
          existing.keys.add(fingerprint(row.name, row.date, row.city, row.state));
          const locationKey = locationFingerprint(row);
          if (locationKey) existing.locations.add(locationKey);
          for (const url of [
            row.source_url,
            row.registration_url,
            !isDirectorySite(row.website) ? row.website : null,
            !isDirectorySite(row.organizer_website) ? row.organizer_website : null,
          ].map(normalizeUrl).filter(Boolean)) {
            existing.urls.add(url);
          }
          console.log(`  ok: ${show.name} (${show.city}, ${show.state}) score=${row.data_quality_score}`);
          break;
        } catch (err) {
          if (err.message.includes('duplicate') || err.message.includes('23505')) {
            attempt++;
            continue;
          }
          throw err;
        }
      }
      if (attempt === 3) { skipped++; }
    } catch (err) {
      console.error(`  err: ${show.name}: ${err.message}`);
      errors++;
    }
  }

  console.log(`\nDone! ${imported} imported, ${skipped} skipped, ${errors} errors`);
  return { imported, skipped, errors, newEventIds };
}

// ── CLI entry ───────────────────────────────────────────────────────────────
const isMain = process.argv[1]?.endsWith('import.mjs');
if (isMain) {
  const file = process.argv[2];
  if (!file) { console.error('Usage: node src/import.mjs <file.json> [--dry-run]'); process.exit(1); }
  const dryRun = process.argv.includes('--dry-run');
  importEvents(file, { dryRun }).catch(e => { console.error('Fatal:', e); process.exit(1); });
}
