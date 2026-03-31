/**
 * Geocoding helpers using Nominatim (OpenStreetMap).
 * Respects the 1 req/sec rate limit.
 */

let lastRequest = 0;

async function rateLimit() {
  const now = Date.now();
  const wait = Math.max(0, 1100 - (now - lastRequest));
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastRequest = Date.now();
}

/**
 * Forward geocode: city + state → { lat, lng }
 */
export async function geocode(city, state) {
  if (!city) return null;
  await rateLimit();
  const q = encodeURIComponent(`${city}, ${state}, USA`);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${q}&limit=1&countrycodes=us`,
      { headers: { 'User-Agent': 'CarsAndCrews/1.0 (carsandcrews.com)' } },
    );
    const data = await res.json();
    if (data?.[0]) return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
  } catch { /* swallow network errors */ }
  return null;
}

/**
 * Reverse geocode: lat + lng → venue name (or null).
 */
export async function reverseGeocode(lat, lng) {
  if (!lat || !lng) return null;
  await rateLimit();
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&zoom=18&addressdetails=1`,
      { headers: { 'User-Agent': 'CarsAndCrews/1.0 (carsandcrews.com)' } },
    );
    const data = await res.json();
    const candidate = data?.address?.amenity || data?.address?.building
      || data?.address?.leisure || data?.address?.tourism || data?.name;
    if (candidate && candidate.length > 2 && !/^\d/.test(candidate)) {
      const isStreet = /\b(street|st|road|rd|avenue|ave|boulevard|blvd|drive|dr|lane|ln|way|highway|hwy)\b/i.test(candidate);
      if (!isStreet) return candidate;
    }
  } catch { /* swallow */ }
  return null;
}
