/**
 * Step 3: Follow interesting outbound links from event pages.
 * Looks for organizer websites, Facebook pages, registration links.
 */
import { fetchUrl } from '../helpers/supabase.mjs';
import {
  extractJsonLd, extractMeta, parseTime, stripHtml,
  extractAllUrls, isRegistrationUrl, isDirectorySite,
} from './source-scrape.mjs';
import { extractLinks } from './deep-parse.mjs';

const INTERESTING_LINK = /website|more\s*info|register|facebook|official|event\s*page|sign\s*up|tickets/i;
const INTERESTING_URL = /facebook\.com\/events\//i;

export async function outboundLinks(ctx) {
  if (ctx.pages.length === 0) return;
  const html = ctx.pages[0].html;
  const links = extractLinks(html, ctx.event.source_url);

  const interesting = links.filter(l =>
    INTERESTING_LINK.test(l.text) || INTERESTING_URL.test(l.url),
  ).slice(0, 4);

  for (const link of interesting) {
    if (link.url === ctx.event.source_url) continue;
    if (ctx.pages.some(p => p.url === link.url)) continue;

    try {
      const page = await fetchUrl(link.url);
      ctx.pages.push({ url: link.url, html: page, text: stripHtml(page) });

      for (const ld of extractJsonLd(page)) {
        if (ld['@type'] === 'Event' || ld['@type']?.includes?.('Event')) {
          if (ld.startDate) { const t = parseTime(ld.startDate); if (t) ctx.setImprovement('start_time', t, 'outbound-ld'); }
          if (ld.endDate) { const t = parseTime(ld.endDate); if (t) ctx.setImprovement('end_time', t, 'outbound-ld'); }
          if (ld.location?.address) {
            const addr = typeof ld.location.address === 'string' ? ld.location.address : ld.location.address?.streetAddress;
            if (addr?.length > 10) ctx.setImprovement('address', addr, 'outbound-ld');
          }
        }
      }

      for (const url of extractAllUrls(page)) {
        if (isRegistrationUrl(url)) ctx.registrationUrls.push(url);
      }

      // Organizer website detection
      if (!isDirectorySite(link.url) && /website|official/i.test(link.text)) {
        ctx.organizerWebsites.push(link.url);
      }

      const ogDesc = extractMeta(page, 'og:description');
      if (ogDesc?.length > 100) ctx.setImprovement('description', ogDesc.substring(0, 2000), 'outbound-meta');
    } catch { /* skip failed fetches */ }
  }

  // Pick best registration URL
  const urls = [...new Set(ctx.registrationUrls)];
  const priority = [/eventbrite\.com/i, /facebook\.com\/events/i, /forms\.gle|google\.com\/forms/i];
  for (const p of priority) {
    const match = urls.find(u => p.test(u));
    if (match) { ctx.setImprovement('registration_url', match, 'registration-detect'); break; }
  }
  if (!ctx.improvements.registration_url && urls.length > 0) {
    ctx.setImprovement('registration_url', urls[0], 'registration-detect');
  }

  // Organizer website
  const orgUrls = [...new Set(ctx.organizerWebsites)].filter(u => !isDirectorySite(u) && !/facebook\.com/i.test(u));
  if (orgUrls.length > 0) ctx.setImprovement('organizer_website', orgUrls[0], 'outbound-links');
}
