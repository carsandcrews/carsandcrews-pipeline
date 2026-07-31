/**
 * Step 3: Follow interesting outbound links from event pages.
 * Looks for organizer websites, Facebook pages, registration links.
 */
import { fetchUrl } from '../helpers/supabase.mjs';
import {
  extractJsonLd, extractMeta, stripHtml,
  extractAllUrls, isRegistrationUrl, isDirectorySite,
  extractEventStructuredData,
} from './source-scrape.mjs';
import { extractLinks } from './deep-parse.mjs';

const INTERESTING_LINK = /website|more\s*info|register|facebook|official|event\s*page|sign\s*up|tickets/i;
const INTERESTING_URL = /facebook\.com\/events\//i;
const SKIP_OUTBOUND_URL = /\.(?:jpg|jpeg|png|gif|webp|svg|pdf|css|js)(?:$|[?#])|\/wp-content\/|\/cdn-cgi\//i;
const SOCIAL_URL = /facebook\.com\/(?!events\/)|instagram\.com|x\.com|twitter\.com|youtube\.com|tiktok\.com/i;

function hostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isCrossDomainOrganizerCandidate(url, sourceUrl) {
  const targetHost = hostname(url);
  const sourceHost = hostname(sourceUrl);
  if (!targetHost || !sourceHost || targetHost === sourceHost) return false;
  if (isDirectorySite(url) || isRegistrationUrl(url) || SOCIAL_URL.test(url) || SKIP_OUTBOUND_URL.test(url)) return false;
  return true;
}

export async function outboundLinks(ctx) {
  if (ctx.pages.length === 0) return;
  const html = ctx.pages[0].html;
  const links = extractLinks(html, ctx.event.source_url);

  const interesting = links.filter(link => {
    if (INTERESTING_LINK.test(link.text) || INTERESTING_URL.test(link.url)) return true;
    return isCrossDomainOrganizerCandidate(link.url, ctx.event.source_url);
  }).slice(0, 6);

  for (const link of interesting) {
    if (link.url === ctx.event.source_url) continue;
    if (ctx.pages.some(p => p.url === link.url)) continue;

    try {
      const page = await fetchUrl(link.url);
      ctx.pages.push({ url: link.url, html: page, text: stripHtml(page) });

      for (const ld of extractJsonLd(page)) {
        const extracted = extractEventStructuredData(ld);
        if (!extracted) continue;

        for (const [field, value] of Object.entries(extracted)) {
          if (!value) continue;
          if (field === 'registration_url') ctx.registrationUrls.push(value);
          else if (field === 'organizer_website') ctx.organizerWebsites.push(value);
          else ctx.setImprovement(field, value, 'outbound-ld');
        }
      }

      for (const url of extractAllUrls(page)) {
        if (isRegistrationUrl(url)) ctx.registrationUrls.push(url);
      }

      if (!isDirectorySite(link.url) && (/website|official/i.test(link.text) || isCrossDomainOrganizerCandidate(link.url, ctx.event.source_url))) {
        ctx.organizerWebsites.push(link.url);
      }

      const ogDesc = extractMeta(page, 'og:description');
      if (ogDesc?.length > 100) ctx.setImprovement('description', ogDesc.substring(0, 2000), 'outbound-meta');
    } catch { /* skip failed fetches */ }
  }

  const urls = [...new Set(ctx.registrationUrls)];
  const priority = [/eventbrite\.com/i, /facebook\.com\/events/i, /forms\.gle|google\.com\/forms/i];
  for (const p of priority) {
    const match = urls.find(u => p.test(u));
    if (match) { ctx.setImprovement('registration_url', match, 'registration-detect'); break; }
  }
  if (!ctx.improvements.registration_url && urls.length > 0) {
    ctx.setImprovement('registration_url', urls[0], 'registration-detect');
  }

  const orgUrls = [...new Set(ctx.organizerWebsites)].filter(u => !isDirectorySite(u) && !/facebook\.com/i.test(u));
  if (orgUrls.length > 0) ctx.setImprovement('organizer_website', orgUrls[0], 'outbound-links');
}
