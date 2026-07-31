/**
 * CarsAndCoffeeDirectory.com scraper.
 * Pulls event URLs from per-state pages, then extracts event JSON-LD embedded in
 * Next.js flight payloads on event detail pages.
 */
import { fetchUrl } from '../helpers/supabase.mjs';
import { ALL_STATES, STATE_FULL, decodeHtmlEntities, makeEvent, parseDate } from './car-cruise-finder.mjs';
import { parseTime, isDirectorySite } from '../enrichment/source-scrape.mjs';

const BASE_URL = 'https://www.carsandcoffeedirectory.com';
const DEFAULT_CONCURRENCY = 6;
const CARD_REGEX = /<div class="bg-gray-50 rounded-lg p-4 border border-gray-200">([\s\S]*?)<\/div>/g;

function normalizeWhitespace(str) {
  return str?.replace(/\s+/g, ' ').trim() || null;
}

function sanitizeText(value) {
  const normalized = normalizeWhitespace(value);
  if (!normalized) return null;
  if (!/[A-Za-z0-9]/.test(normalized)) return null;
  return normalized;
}

function firstNonEmpty(...values) {
  for (const value of values.flat()) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function decodeStatePageText(value) {
  return sanitizeText(
    decodeHtmlEntities(value || '')
      .replace(/<!--\s*-->/g, '')
      .replace(/<[^>]+>/g, ' '),
  );
}

function parseCardTimes(rawText) {
  const normalized = normalizeWhitespace(rawText);
  if (!normalized) return {};
  const [schedulePart, timePart] = normalized.split('•').map(part => sanitizeText(part));
  const rangeMatch = timePart?.match(/(.+?)\s*-\s*(.+)/);
  return {
    recurring_schedule: schedulePart || null,
    start_time: parseTime(rangeMatch?.[1] || null),
    end_time: parseTime(rangeMatch?.[2] || null),
  };
}

export function parseCarsAndCoffeeDirectoryStateCards(html, stateCode) {
  const cards = [];

  for (const match of html.matchAll(CARD_REGEX)) {
    const cardHtml = match[1];
    const href = cardHtml.match(/href="(\/events\/[^"#?]+)"/i)?.[1];
    if (!href) continue;

    const title = decodeStatePageText(cardHtml.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1]);
    const cityState = decodeStatePageText(cardHtml.match(/<p[^>]*class="text-gray-600 mb-2"[^>]*>([\s\S]*?)<\/p>/i)?.[1]);
    const scheduleText = decodeStatePageText(cardHtml.match(/<p[^>]*class="text-gray-600 mb-4"[^>]*>([\s\S]*?)<\/p>/i)?.[1]);
    const cityMatch = cityState?.match(/^(.*?)(?:,\s*([A-Z]{2}))?$/);
    const times = parseCardTimes(scheduleText);

    cards.push({
      source_url: new URL(href, BASE_URL).href,
      name: title,
      city: sanitizeText(cityMatch?.[1]),
      state: sanitizeText(cityMatch?.[2] || stateCode || null),
      recurring_schedule: times.recurring_schedule,
      start_time: times.start_time,
      end_time: times.end_time,
    });
  }

  return cards;
}

function titleCase(value) {
  return value
    ?.split(/\s+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ') || null;
}

function inferPlaceFromSlug(url) {
  const slug = url?.split('/').filter(Boolean).pop();
  if (!slug) return null;
  const place = slug
    .replace(/^(cars-and-coffee|cars-coffee|cars-and-coffee-|cars-coffee-)/, '')
    .replace(/-(cars-and-coffee|cars-coffee)$/, '')
    .replace(/(^|-)(cars?|and|coffee)($|-)/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return place ? titleCase(place) : null;
}

async function mapConcurrent(items, limit, worker) {
  const results = [];
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      const value = await worker(items[currentIndex], currentIndex);
      if (value != null) results.push(value);
    }
  }

  const workerCount = Math.max(1, Math.min(limit || DEFAULT_CONCURRENCY, items.length || 1));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function parseFlightStrings(html) {
  return [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:\\.|[^"])*)"\]\)/g)]
    .map(match => {
      try {
        return JSON.parse(`"${match[1]}"`);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export function extractEventJsonLdFromFlight(html) {
  for (const chunk of parseFlightStrings(html)) {
    const trimmed = chunk.trim();
    if (!trimmed.startsWith('{') || !trimmed.includes('"@type":"Event"')) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed?.['@type'] === 'Event') return parsed;
    } catch { /* ignore */ }
  }
  return null;
}

export function parseCarsAndCoffeeDirectoryStatePage(html, stateCode) {
  const cards = parseCarsAndCoffeeDirectoryStateCards(html, stateCode);
  if (cards.length) return cards.map(card => card.source_url);

  const hrefs = [...html.matchAll(/href="(\/events\/[^"]+)"/g)].map(match => match[1]);
  return [...new Set(hrefs)].map(path => new URL(path, BASE_URL).href);
}

export function parseCarsAndCoffeeDirectoryEventPage(html, fallback = {}) {
  const ld = extractEventJsonLdFromFlight(html);
  if (!ld) return null;

  const address = ld.location?.address || {};
  const rawDate = typeof ld.startDate === 'string' ? ld.startDate : null;
  const parsedDate = rawDate ? parseDate(rawDate) : null;
  const recurring = ld.recurringEvent || fallback.recurring_schedule || /weekly|monthly|every\s|saturday|sunday/i.test(ld.description || '');
  const recurringText = normalizeWhitespace(
    ld.recurringEvent?.description
    || fallback.recurring_schedule
    || ld.description?.match(/(?:weekly|monthly|every\s+[a-z]+|first\s+[a-z]+|second\s+[a-z]+|third\s+[a-z]+|fourth\s+[a-z]+)/i)?.[0],
  );

  const offers = Array.isArray(ld.offers) ? ld.offers : [ld.offers].filter(Boolean);
  const organizer = Array.isArray(ld.organizer) ? ld.organizer[0] : ld.organizer;
  const organizerWebsite = sanitizeText(firstNonEmpty(organizer?.url, organizer?.sameAs, fallback.organizer_website));
  const registrationUrl = sanitizeText(firstNonEmpty(offers.map(offer => offer?.url), fallback.registration_url));
  const inferredPlace = inferPlaceFromSlug(ld.url || fallback.source_url);
  const streetAddress = sanitizeText(firstNonEmpty(address.streetAddress, fallback.address));
  const locationName = sanitizeText(firstNonEmpty(ld.location?.name, fallback.location_name, inferredPlace));
  const city = sanitizeText(firstNonEmpty(address.addressLocality, fallback.city, inferredPlace?.split(' ').slice(-1)[0]));
  const event = makeEvent({
    name: sanitizeText(decodeHtmlEntities(ld.name)),
    date: recurring ? 'recurring' : parsedDate,
    city,
    state: sanitizeText(address.addressRegion || fallback.state),
    address: streetAddress,
    location_name: locationName,
    description: sanitizeText(decodeHtmlEntities(ld.description)),
    source_url: sanitizeText(ld.url || fallback.source_url),
    organizer_name: sanitizeText(firstNonEmpty(organizer?.name, fallback.organizer_name)),
    organizer_website: organizerWebsite && !isDirectorySite(organizerWebsite) ? organizerWebsite : null,
    registration_url: registrationUrl && !isDirectorySite(registrationUrl) ? registrationUrl : null,
    start_time: parseTime(rawDate) || fallback.start_time,
    end_time: parseTime(ld.endDate) || fallback.end_time,
    event_type: 'cars_and_coffee',
    recurring_schedule: recurring ? recurringText || 'Recurring cars and coffee event' : null,
  });

  if (!event.state && fallback.state) event.state = fallback.state;
  if (!event.city && fallback.city) event.city = fallback.city;
  if (!event.location_name && inferredPlace) event.location_name = inferredPlace;
  if (!event.location_name && event.address && event.address !== `${event.city}, ${event.state}`) {
    event.location_name = event.address;
  }

  return event;
}

export async function scrapeCarsAndCoffeeDirectoryState(stateCode, { fetchPage, concurrency = DEFAULT_CONCURRENCY, maxEvents } = {}) {
  const fetchFn = fetchPage || fetchUrl;
  const stateUrl = `${BASE_URL}/states/${stateCode}`;
  const stateHtml = await fetchFn(stateUrl);
  const stateCards = parseCarsAndCoffeeDirectoryStateCards(stateHtml, stateCode);
  const eventUrls = (stateCards.length ? stateCards.map(card => card.source_url) : parseCarsAndCoffeeDirectoryStatePage(stateHtml, stateCode))
    .slice(0, maxEvents || Number.MAX_SAFE_INTEGER);
  const cardByUrl = new Map(stateCards.map(card => [card.source_url, card]));

  return mapConcurrent(eventUrls, concurrency, async (eventUrl) => {
    try {
      const eventHtml = await fetchFn(eventUrl);
      const fallback = { state: stateCode, source_url: eventUrl, ...(cardByUrl.get(eventUrl) || {}) };
      const event = parseCarsAndCoffeeDirectoryEventPage(eventHtml, fallback);
      if (!event?.name) return null;
      if (!event.state) event.state = stateCode;
      if (!event.city && event.location_name) {
        const cityMatch = event.location_name.match(/,\s*([^,]+),\s*([A-Z]{2})$/);
        if (cityMatch?.[1]) event.city = cityMatch[1].trim();
      }
      return event;
    } catch {
      return null;
    }
  });
}

export async function scrapeCarsAndCoffeeDirectory(states = ALL_STATES, opts = {}) {
  const results = [];
  for (const stateCode of states) {
    const events = await scrapeCarsAndCoffeeDirectoryState(stateCode, opts);
    results.push(...events);
  }
  return results;
}

export { ALL_STATES, STATE_FULL };
