/**
 * Deduplication helpers for the CarsAndCrews pipeline.
 * Fingerprint: normalized(name) + date + normalized(city) + state
 */

/**
 * Generate a dedup fingerprint key for an event.
 */
export function fingerprint(name, date, city, state) {
  return [
    (name || '').toLowerCase().trim(),
    date || '',
    (city || '').toLowerCase().trim(),
    (state || '').toUpperCase(),
  ].join('|');
}

/**
 * Deduplicate an array of events, keeping the first occurrence.
 */
export function dedup(events) {
  const seen = new Set();
  return events.filter(ev => {
    const key = fingerprint(ev.name, ev.date, ev.city, ev.state);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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

    const seriesKey = `${(ev.name || '').toLowerCase().trim()}|${(ev.city || '').toLowerCase().trim()}|${(ev.state || '').toUpperCase()}`;
    const existing = seriesMap.get(seriesKey);
    if (!existing) {
      seriesMap.set(seriesKey, ev);
      continue;
    }
    const evDate = ev.date || '';
    const exDate = existing.date || '';
    if (evDate >= todayStr && (exDate < todayStr || evDate < exDate)) {
      seriesMap.set(seriesKey, ev);
    }
  }
  return [...seriesMap.values()];
}
