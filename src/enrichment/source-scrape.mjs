/**
 * Step 1: Re-fetch the event's source URL and extract structured data.
 */
import { fetchUrl } from '../helpers/supabase.mjs';

// ── HTML Parsing Helpers ───────────────────────────────────────────────────

export function extractJsonLd(html) {
  const results = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    try {
      const data = JSON.parse(m[1]);
      results.push(...(Array.isArray(data) ? data : [data]));
    } catch { /* ignore malformed JSON-LD */ }
  }
  return results;
}

export function extractMeta(html, property) {
  const re1 = new RegExp(`<meta[^>]*(?:property|name)=["']${property}["'][^>]*content=["']([^"']+)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]*content=["']([^"']+)["'][^>]*(?:property|name)=["']${property}["']`, 'i');
  return (html.match(re1) || html.match(re2))?.[1] || null;
}

export function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 8000);
}

export function parseTime(dateStr) {
  if (!dateStr) return null;
  const m = dateStr.match(/T(\d{2}):(\d{2})/);
  if (m) return `${m[1]}:${m[2]}`;
  const m2 = dateStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (m2) {
    let h = parseInt(m2[1]);
    if (m2[3]?.toUpperCase() === 'PM' && h < 12) h += 12;
    if (m2[3]?.toUpperCase() === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${m2[2]}`;
  }
  return null;
}

// ── Step 1 ─────────────────────────────────────────────────────────────────

export async function sourceScrape(ctx) {
  const { event } = ctx;
  if (!event.source_url) return;

  let html;
  try { html = await fetchUrl(event.source_url); } catch { return; }
  ctx.pages.push({ url: event.source_url, html, text: stripHtml(html) });

  for (const ld of extractJsonLd(html)) {
    if (ld['@type'] === 'Event' || ld['@type']?.includes?.('Event')) {
      if (ld.startDate) { const t = parseTime(ld.startDate); if (t) ctx.setImprovement('start_time', t, 'json-ld'); }
      if (ld.endDate) { const t = parseTime(ld.endDate); if (t) ctx.setImprovement('end_time', t, 'json-ld'); }
      if (ld.location?.address) {
        const addr = typeof ld.location.address === 'string' ? ld.location.address : ld.location.address?.streetAddress;
        if (addr?.length > 10) ctx.setImprovement('address', addr, 'json-ld');
        if (ld.location.address?.postalCode) ctx.setImprovement('zip', ld.location.address.postalCode, 'json-ld');
      }
      if (ld.offers?.url) ctx.registrationUrls.push(ld.offers.url);
      if (ld.url) ctx.organizerWebsites.push(ld.url);
      if (ld.description?.length > 100)
        ctx.setImprovement('description', ld.description.substring(0, 2000), 'json-ld');
    }
  }

  const ogDesc = extractMeta(html, 'og:description');
  if (ogDesc?.length > 100) ctx.setImprovement('description', ogDesc.substring(0, 2000), 'meta-tags');

  for (const url of extractAllUrls(html)) {
    if (isRegistrationUrl(url)) ctx.registrationUrls.push(url);
  }
}

// ── URL Helpers (shared across steps) ──────────────────────────────────────

const DIRECTORY_SITES = [
  /carcruisefinder\.com/i, /carshowsusa\.com/i, /dupontregistry\.com/i,
  /autoeventguide\.com/i, /cruisinusa\.com/i, /carshownation\.com/i,
];

const REGISTRATION_PATTERNS = [
  /eventbrite\.com\/e\//i, /forms\.gle\//i, /docs\.google\.com\/forms/i,
  /jotform\.com\/form\//i, /motorsportreg\.com/i, /eventzilla\.net/i,
];

const REGISTRATION_BLOCKLIST = [
  /facebook\.com/i, /weebly\.com\/signup/i, /\/forums\/register/i,
];

export function extractAllUrls(html) {
  return [...new Set((html.match(/https?:\/\/[^\s"'<>]+/gi) || []))];
}

export function isDirectorySite(url) {
  return DIRECTORY_SITES.some(p => p.test(url));
}

export function isRegistrationUrl(url) {
  if (REGISTRATION_BLOCKLIST.some(p => p.test(url))) return false;
  return REGISTRATION_PATTERNS.some(p => p.test(url));
}
