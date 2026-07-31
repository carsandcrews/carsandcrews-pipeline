/**
 * Deduplication helpers for the CarsAndCrews pipeline.
 * Fingerprint: normalized(name) + date + normalized(city) + state
 */

const NOISE_WORDS = /\b(the|annual|presented\s+by|hosted\s+by)\b/gi;
const ORDINALS = /\b\d+(?:st|nd|rd|th)\b/gi;
const URL_TRACKING_KEYS = /^(utm_.*|fbclid|gclid|mc_cid|mc_eid|igshid|ref_src|ref)$/i;
const DIRECTORY_HOSTS = new Set([
  'carcruisefinder.com',
  'www.carcruisefinder.com',
  'carsandcoffeedirectory.com',
  'www.carsandcoffeedirectory.com',
  'carsandcoffee.events',
  'www.carsandcoffee.events',
]);

function normalizePart(value) {
  return (value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(ORDINALS, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(NOISE_WORDS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function seriesKey(event) {
  return `${normalizePart(event?.name)}|${normalizePart(event?.city)}|${(event?.state || '').toUpperCase()}`;
}

export function locationFingerprint(event) {
  const location = normalizePart(event?.location_name || event?.address);
  if (!location) return null;
  return [
    normalizePart(event?.name),
    event?.date || '',
    (event?.state || '').toUpperCase(),
    location,
  ].join('|');
}

function parseIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function diffDays(a, b) {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function canonicalSeriesUrl(url) {
  if (!url) return null;
  return normalizeUrl(url).replace(/\/\d{4}-\d{2}-\d{2}$/, '');
}

function canonicalHost(hostname) {
  const host = (hostname || '').toLowerCase();
  if (host === 'carsandcoffee.events' || host === 'www.carsandcoffee.events') return 'www.carsandcoffeedirectory.com';
  if (host.startsWith('www.')) return host;
  if (host === 'facebook.com') return 'www.facebook.com';
  return host;
}

function isDirectoryUrl(url) {
  try {
    return DIRECTORY_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

function pickBetterString(a, b, { preferNonDirectory = false } = {}) {
  if (!a) return b || null;
  if (!b) return a || null;
  if (preferNonDirectory) {
    const aDirectory = isDirectoryUrl(a);
    const bDirectory = isDirectoryUrl(b);
    if (aDirectory !== bDirectory) return bDirectory ? a : b;
  }
  return String(b).trim().length > String(a).trim().length ? b : a;
}

function locationQualityScore(value) {
  const normalized = String(value || '').trim();
  if (!normalized) return -1;

  let score = 0;
  const words = normalized.split(/\s+/).filter(Boolean);
  if (!/\d/.test(normalized)) score += 2;
  if (!/,/.test(normalized)) score += 1;
  if (!/\b(street|st\.?|avenue|ave\.?|road|rd\.?|boulevard|blvd\.?|highway|hwy\.?|suite|ste\.?|unit|parking|lot)\b/i.test(normalized)) score += 3;
  if (words.length <= 5) score += 1;
  if (normalized.length <= 40) score += 1;
  return score;
}

function pickBetterLocation(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  const aScore = locationQualityScore(a);
  const bScore = locationQualityScore(b);
  if (aScore !== bScore) return bScore > aScore ? b : a;
  return pickBetterString(a, b);
}

function cityQualityScore(city) {
  const normalized = String(city || '').trim();
  if (!normalized) return -1;

  let score = 0;
  const words = normalized.split(/\s+/).filter(Boolean);
  if (/^[A-Za-z .'-]+$/.test(normalized)) score += 2;
  if (!/\b(downtown|uptown|midtown|waterfront|fairgrounds?|speedway|racetrack|showgrounds?|campground|parkway|boulevard|avenue|street|road|highway|center|centre|plaza|mall)\b/i.test(normalized)) score += 3;
  if (!/\d/.test(normalized)) score += 1;
  if (words.length <= 3) score += 2;
  else if (words.length <= 5) score += 1;
  if (normalized.length <= 20) score += 2;
  else if (normalized.length <= 30) score += 1;
  if (!/(.+)\b\1\b/i.test(normalized)) score += 1;
  return score;
}

function pickBetterCity(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  const aScore = cityQualityScore(a);
  const bScore = cityQualityScore(b);
  if (aScore !== bScore) return bScore > aScore ? b : a;
  return a;
}

function mergeEvents(primary, secondary) {
  const merged = { ...primary };
  for (const [field, value] of Object.entries(secondary || {})) {
    if (value == null || value === '') continue;
    if (merged[field] == null || merged[field] === '') {
      merged[field] = value;
      continue;
    }
    if (field === 'description' || field === 'organizer_name' || field === 'recurring_schedule') {
      merged[field] = pickBetterString(merged[field], value);
    } else if (field === 'location_name') {
      merged[field] = pickBetterLocation(merged[field], value);
    } else if (field === 'address') {
      merged[field] = pickBetterString(merged[field], value);
    } else if (field === 'city') {
      merged[field] = pickBetterCity(merged[field], value);
    } else if (field === 'organizer_website' || field === 'website' || field === 'registration_url' || field === 'source_url') {
      merged[field] = pickBetterString(merged[field], value, { preferNonDirectory: true });
    }
  }
  return merged;
}

function urlMatchCandidates(event) {
  if (!event) return [];
  return [
    event.source_url,
    event.registration_url,
    !isDirectoryUrl(event.website) ? event.website : null,
    !isDirectoryUrl(event.organizer_website) ? event.organizer_website : null,
  ].map(normalizeUrl).filter(Boolean);
}

function completenessScore(event) {
  if (!event) return -1;
  const importantFields = [
    'date', 'end_date', 'city', 'state', 'zip', 'address', 'location_name',
    'description', 'source_url', 'registration_url', 'organizer_name', 'organizer_website',
    'contact_email', 'contact_phone', 'start_time', 'end_time', 'recurring_schedule',
  ];
  let score = 0;
  for (const field of importantFields) {
    if (event[field]) score += 1;
  }
  if (event.description) score += Math.min(3, Math.floor(String(event.description).length / 120));
  if (event.source_url && !isDirectoryUrl(event.source_url)) score += 1;
  if (event.organizer_website && !isDirectoryUrl(event.organizer_website)) score += 2;
  if (event.registration_url && !isDirectoryUrl(event.registration_url)) score += 1;
  return score;
}

export function normalizeUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    parsed.hostname = canonicalHost(parsed.hostname);
    for (const key of [...parsed.searchParams.keys()]) {
      if (URL_TRACKING_KEYS.test(key)) parsed.searchParams.delete(key);
    }
    if (/facebook\.com$/i.test(parsed.hostname)) {
      for (const key of [...parsed.searchParams.keys()]) {
        if (!/^id$/i.test(key)) parsed.searchParams.delete(key);
      }
    }
    parsed.pathname = parsed.pathname.replace(/\/$/, '') || '/';
    parsed.searchParams.sort();
    return parsed.toString().toLowerCase();
  } catch {
    return String(url).trim().toLowerCase().replace(/\/$/, '');
  }
}

/**
 * Generate a dedup fingerprint key for an event.
 */
export function fingerprint(name, date, city, state) {
  return [
    normalizePart(name),
    date || '',
    normalizePart(city),
    (state || '').toUpperCase(),
  ].join('|');
}

/**
 * Deduplicate an array of events, merging duplicates and keeping the richest record.
 */
export function dedup(events) {
  const byKey = new Map();
  const urlToKey = new Map();
  const locationToKey = new Map();

  for (const ev of events) {
    const key = fingerprint(ev.name, ev.date, ev.city, ev.state);
    const locationKey = locationFingerprint(ev);
    const urls = urlMatchCandidates(ev);

    const matchedKey = [
      key,
      locationKey ? locationToKey.get(locationKey) : null,
      ...urls.map(url => urlToKey.get(url)).filter(Boolean),
    ].find(candidate => candidate && byKey.has(candidate));

    if (!matchedKey) {
      byKey.set(key, { ...ev });
      if (locationKey) locationToKey.set(locationKey, key);
      for (const url of urls) urlToKey.set(url, key);
      continue;
    }

    const existing = byKey.get(matchedKey);
    const merged = mergeEvents(existing, ev);
    const winner = completenessScore(merged) >= Math.max(completenessScore(existing), completenessScore(ev))
      ? merged
      : (completenessScore(ev) > completenessScore(existing) ? mergeEvents(ev, existing) : existing);

    byKey.set(matchedKey, winner);
    if (locationKey) locationToKey.set(locationKey, matchedKey);
    const winnerLocationKey = locationFingerprint(winner);
    if (winnerLocationKey) locationToKey.set(winnerLocationKey, matchedKey);
    for (const url of urls) urlToKey.set(url, matchedKey);
    for (const winnerUrl of urlMatchCandidates(winner)) {
      urlToKey.set(winnerUrl, matchedKey);
    }
  }

  return [...byKey.values()];
}

/**
 * Series-aware dedup: for events with same name+city+state but different dates,
 * keep only the soonest future date.
 */
export function dedupSeries(events, today) {
  const todayStr = today || new Date().toISOString().split('T')[0];
  const exactSeen = new Set();
  const seriesMap = new Map();

  for (const ev of events) {
    const exactKey = fingerprint(ev.name, ev.date, ev.city, ev.state);
    if (exactSeen.has(exactKey)) continue;
    exactSeen.add(exactKey);

    const key = seriesKey(ev);
    const existing = seriesMap.get(key);
    if (!existing) {
      seriesMap.set(key, ev);
      continue;
    }
    const evDate = ev.date || '';
    const exDate = existing.date || '';
    if (evDate >= todayStr && (exDate < todayStr || evDate < exDate)) {
      seriesMap.set(key, ev);
    }
  }
  return [...seriesMap.values()];
}

function describeCadence(intervalDays, sampleDate) {
  const weekday = sampleDate?.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }) || null;
  if (intervalDays >= 6 && intervalDays <= 8) return weekday ? `Weekly ${weekday} series` : 'Weekly series';
  if (intervalDays >= 13 && intervalDays <= 15) return weekday ? `Biweekly ${weekday} series` : 'Biweekly series';
  if (intervalDays >= 27 && intervalDays <= 32) return weekday ? `Monthly ${weekday} series` : 'Monthly series';
  return 'Recurring event series';
}

export function collapseRecurringSeries(events, today) {
  const todayStr = today || new Date().toISOString().split('T')[0];
  const groups = new Map();

  for (const event of events) {
    const key = seriesKey(event);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }

  const collapsed = [];

  for (const group of groups.values()) {
    const recurringEvents = group.filter(event => event.date === 'recurring');
    const dated = group
      .filter(event => /^\d{4}-\d{2}-\d{2}$/.test(event.date || ''))
      .sort((a, b) => a.date.localeCompare(b.date));

    if (recurringEvents.length > 0 && dated.length > 0) {
      const referenceDate = dated.find(event => event.date >= todayStr) || dated[0];
      let merged = { ...referenceDate };
      for (const event of [...dated, ...recurringEvents]) merged = mergeEvents(merged, event);
      merged.date = 'recurring';
      delete merged.end_date;
      const canonicalSource = canonicalSeriesUrl(merged.source_url);
      if (canonicalSource) merged.source_url = canonicalSource;
      collapsed.push(merged);
      continue;
    }

    const shouldConsiderSeries = recurringEvents.length === 0
      && dated.length >= 3
      && new Set(dated.map(event => canonicalSeriesUrl(event.source_url))).size <= 2;

    if (!shouldConsiderSeries) {
      collapsed.push(...group);
      continue;
    }

    const dates = dated.map(event => parseIsoDate(event.date)).filter(Boolean);
    const intervals = [];
    for (let i = 1; i < dates.length; i += 1) {
      intervals.push(diffDays(dates[i - 1], dates[i]));
    }

    const recurringInterval = intervals[0];
    const consistentCadence = recurringInterval
      && intervals.every(days => Math.abs(days - recurringInterval) <= 2)
      && recurringInterval <= 32;

    if (!consistentCadence) {
      collapsed.push(...group);
      continue;
    }

    const soonestFuture = dated.find(event => event.date >= todayStr) || dated[0];
    let merged = { ...soonestFuture };
    for (const event of group) merged = mergeEvents(merged, event);

    merged.date = 'recurring';
    delete merged.end_date;
    merged.recurring_schedule = merged.recurring_schedule || describeCadence(recurringInterval, parseIsoDate(soonestFuture.date));

    const canonicalSource = canonicalSeriesUrl(merged.source_url);
    if (canonicalSource) merged.source_url = canonicalSource;

    collapsed.push(merged);
  }

  return collapsed;
}
