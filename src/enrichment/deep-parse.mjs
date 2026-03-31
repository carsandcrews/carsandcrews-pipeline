/**
 * Step 2: Deeper HTML extraction from already-fetched pages.
 * Extracts additional structured data, registration URLs, and organizer info.
 */
import { extractJsonLd, extractMeta, parseTime, extractAllUrls, isRegistrationUrl } from './source-scrape.mjs';

export function extractLinks(html, baseUrl) {
  const re = /<a[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const links = [];
  for (const m of html.matchAll(re)) {
    const text = m[2].replace(/<[^>]+>/g, '').trim();
    try {
      const abs = m[1].startsWith('http') ? m[1] : new URL(m[1], baseUrl).href;
      links.push({ url: abs, text });
    } catch { /* skip malformed URLs */ }
  }
  return links;
}

export async function deepParse(ctx) {
  if (ctx.pages.length === 0) return;

  const page = ctx.pages[0];

  // Extract additional structured data
  for (const ld of extractJsonLd(page.html)) {
    if (ld['@type'] === 'Event' || ld['@type']?.includes?.('Event')) {
      if (ld.startDate) { const t = parseTime(ld.startDate); if (t) ctx.setImprovement('start_time', t, 'deep-parse-ld'); }
      if (ld.endDate) { const t = parseTime(ld.endDate); if (t) ctx.setImprovement('end_time', t, 'deep-parse-ld'); }
      if (ld.location?.address) {
        const addr = typeof ld.location.address === 'string' ? ld.location.address : ld.location.address?.streetAddress;
        if (addr?.length > 10) ctx.setImprovement('address', addr, 'deep-parse-ld');
      }
    }
  }

  // Collect all registration URLs from the page
  for (const url of extractAllUrls(page.html)) {
    if (isRegistrationUrl(url)) ctx.registrationUrls.push(url);
  }

  // Extract time patterns from raw text
  const timePatterns = page.text.match(/\b(\d{1,2}:\d{2}\s*(?:AM|PM))\s*(?:to|-)\s*(\d{1,2}:\d{2}\s*(?:AM|PM))\b/i);
  if (timePatterns) {
    const start = parseTime(timePatterns[1]);
    const end = parseTime(timePatterns[2]);
    if (start) ctx.setImprovement('start_time', start, 'deep-parse-text');
    if (end) ctx.setImprovement('end_time', end, 'deep-parse-text');
  }

  // Meta description fallback
  const metaDesc = extractMeta(page.html, 'description');
  if (metaDesc?.length > 100) ctx.setImprovement('description', metaDesc.substring(0, 2000), 'deep-parse-meta');
}
