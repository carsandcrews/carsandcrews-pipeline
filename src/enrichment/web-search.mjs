/**
 * Step 4: Web search for additional event info via Brave Search API.
 */
import { fetchUrl, fetchJson } from '../helpers/supabase.mjs';
import { config } from '../config.mjs';
import {
  extractJsonLd, parseTime, stripHtml,
  extractAllUrls, isRegistrationUrl,
} from './source-scrape.mjs';

export async function webSearch(ctx) {
  const { event } = ctx;
  const braveKey = config.brave.apiKey;
  if (!braveKey) return;

  // Only search if we're still missing critical fields
  const merged = { ...event, ...Object.fromEntries(Object.entries(ctx.improvements).map(([k, v]) => [k, v.value])) };
  const needsSearch = !merged.start_time || !merged.address || !merged.registration_url;
  if (!needsSearch) return;

  const year = event.date ? new Date(event.date).getFullYear() : new Date().getFullYear();
  const query = `"${event.name}" ${event.city || ''} ${event.state || ''} ${year}`;

  try {
    const data = await fetchJson(
      `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=3`,
      { headers: { 'X-Subscription-Token': braveKey, Accept: 'application/json' } },
    );
    const results = (data?.web?.results || []).slice(0, 3);

    for (const r of results) {
      if (ctx.pages.some(p => p.url === r.url)) continue;
      try {
        const page = await fetchUrl(r.url);
        ctx.pages.push({ url: r.url, html: page, text: stripHtml(page) });

        for (const ld of extractJsonLd(page)) {
          if (ld['@type'] === 'Event' || ld['@type']?.includes?.('Event')) {
            if (ld.startDate) { const t = parseTime(ld.startDate); if (t) ctx.setImprovement('start_time', t, 'web-search-ld'); }
            if (ld.endDate) { const t = parseTime(ld.endDate); if (t) ctx.setImprovement('end_time', t, 'web-search-ld'); }
            if (ld.location?.address) {
              const addr = typeof ld.location.address === 'string' ? ld.location.address : ld.location.address?.streetAddress;
              if (addr?.length > 10) ctx.setImprovement('address', addr, 'web-search-ld');
            }
          }
        }

        for (const url of extractAllUrls(page)) {
          if (isRegistrationUrl(url)) ctx.registrationUrls.push(url);
        }
      } catch { /* skip failed fetches */ }
    }
  } catch { /* skip search errors */ }
}
