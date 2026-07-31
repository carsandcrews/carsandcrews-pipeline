/**
 * Step 1: Re-fetch the event's source URL and extract structured data.
 */
import { fetchUrl } from '../helpers/supabase.mjs';

// ── HTML Parsing Helpers ───────────────────────────────────────────────────

function pushJsonLdNode(results, node) {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) pushJsonLdNode(results, item);
    return;
  }
  if (typeof node !== 'object') return;
  results.push(node);
  if (Array.isArray(node['@graph'])) {
    for (const item of node['@graph']) pushJsonLdNode(results, item);
  }
}

export function extractJsonLd(html) {
  const results = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    try {
      const data = JSON.parse(m[1]);
      pushJsonLdNode(results, data);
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

function firstString(...values) {
  for (const value of values.flat(Infinity)) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function hrefMatches(html, pattern) {
  return [...html.matchAll(pattern)].map(match => match[1]).filter(Boolean);
}

export function extractMailtoLinks(html) {
  return hrefMatches(html, /href=["']mailto:([^"'#?]+)["']/gi)
    .map(value => decodeURIComponent(value).trim())
    .filter(Boolean);
}

export function extractTelLinks(html) {
  return hrefMatches(html, /href=["']tel:([^"'#]+)["']/gi)
    .map(value => decodeURIComponent(value).trim())
    .filter(Boolean);
}

export function extractEmail(text) {
  return text?.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || null;
}

export function extractPhone(text) {
  const match = text?.match(/(?:\+1[\s.-]*)?(?:\(?\d{3}\)?[\s.-]*)\d{3}[\s.-]*\d{4}/);
  return match?.[0] || null;
}

export function extractEventStructuredData(ld) {
  const types = Array.isArray(ld?.['@type']) ? ld['@type'] : [ld?.['@type']].filter(Boolean);
  const isEvent = types.some(type => /event/i.test(type));
  if (!isEvent) return null;

  const location = ld.location || {};
  const address = typeof location.address === 'string'
    ? location.address
    : location.address?.streetAddress;
  const postalCode = location.address?.postalCode || null;
  const organizers = Array.isArray(ld.organizer) ? ld.organizer : [ld.organizer].filter(Boolean);
  const performers = Array.isArray(ld.performer) ? ld.performer : [ld.performer].filter(Boolean);
  const organizer = organizers[0];
  const performer = performers[0];
  const offers = Array.isArray(ld.offers) ? ld.offers : [ld.offers].filter(Boolean);
  const contactPoints = organizers.flatMap(item => Array.isArray(item?.contactPoint) ? item.contactPoint : [item?.contactPoint].filter(Boolean));

  const registrationUrl = firstString(
    offers.map(offer => offer?.url),
    ld.registrationUrl,
    ld.url,
  );

  const organizerWebsite = firstString(
    organizers.map(item => item?.url),
    performers.map(item => item?.url),
    organizers.map(item => item?.sameAs),
    ld.sameAs,
  );

  const contactEmail = firstString(
    organizers.map(item => item?.email),
    contactPoints.map(item => item?.email),
    organizers.map(item => extractEmail(item?.description)),
    extractEmail(ld.description),
  );

  const contactPhone = firstString(
    organizers.map(item => item?.telephone),
    contactPoints.map(item => item?.telephone),
    organizers.map(item => extractPhone(item?.description)),
    extractPhone(ld.description),
  );

  return {
    start_time: parseTime(ld.startDate),
    end_time: parseTime(ld.endDate),
    address: address?.length > 10 ? address : null,
    zip: postalCode,
    location_name: firstString(location.name),
    description: ld.description?.length > 100 ? ld.description.substring(0, 2000) : null,
    organizer_name: firstString(organizers.map(item => item?.name), performers.map(item => item?.name)),
    organizer_website: organizerWebsite,
    registration_url: registrationUrl,
    contact_email: contactEmail,
    contact_phone: contactPhone,
  };
}

// ── Step 1 ─────────────────────────────────────────────────────────────────

export async function sourceScrape(ctx) {
  const { event } = ctx;
  if (!event.source_url) return;

  let html;
  try { html = await fetchUrl(event.source_url); } catch { return; }
  ctx.pages.push({ url: event.source_url, html, text: stripHtml(html) });

  for (const ld of extractJsonLd(html)) {
    const extracted = extractEventStructuredData(ld);
    if (!extracted) continue;

    for (const [field, value] of Object.entries(extracted)) {
      if (!value) continue;
      if (field === 'registration_url') ctx.registrationUrls.push(value);
      else if (field === 'organizer_website') ctx.organizerWebsites.push(value);
      else ctx.setImprovement(field, value, 'json-ld');
    }
  }

  const ogDesc = extractMeta(html, 'og:description');
  if (ogDesc?.length > 100) ctx.setImprovement('description', ogDesc.substring(0, 2000), 'meta-tags');

  for (const url of extractAllUrls(html)) {
    if (isRegistrationUrl(url)) ctx.registrationUrls.push(url);
  }

  const mailto = extractMailtoLinks(html)[0] || extractEmail(stripHtml(html));
  if (mailto) ctx.setImprovement('contact_email', mailto, 'mailto');

  const tel = extractTelLinks(html)[0] || extractPhone(stripHtml(html));
  if (tel) ctx.setImprovement('contact_phone', tel, 'tel');
}

// ── URL Helpers (shared across steps) ──────────────────────────────────────

const DIRECTORY_SITES = [
  /carcruisefinder\.com/i, /carsandcoffeedirectory\.com/i, /carsandcoffee\.events/i,
  /carshowsusa\.com/i, /dupontregistry\.com/i,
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
  return [...new Set(
    (html.match(/https?:\/\/[^\s"'<>]+/gi) || [])
      .map(url => url.replace(/[),.;!?]+$/g, ''))
      .filter(Boolean),
  )];
}

export function isDirectorySite(url) {
  return DIRECTORY_SITES.some(p => p.test(url));
}

export function isRegistrationUrl(url) {
  if (REGISTRATION_BLOCKLIST.some(p => p.test(url))) return false;
  return REGISTRATION_PATTERNS.some(p => p.test(url));
}
