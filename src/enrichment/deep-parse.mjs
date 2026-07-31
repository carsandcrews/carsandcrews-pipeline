/**
 * Step 2: Deeper HTML extraction from already-fetched pages.
 * Extracts additional structured data, registration URLs, and organizer info.
 */
import {
  extractJsonLd, extractMeta, parseTime, extractAllUrls,
  isRegistrationUrl, extractEventStructuredData,
  extractEmail, extractPhone,
} from './source-scrape.mjs';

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

const ORGANIZER_PATTERN = /(?:hosted|organized|presented|sponsored|put on|brought to you)\s+by[:\s]+([^<\n]{3,120})/i;
const ORGANIZER_TRIM_PATTERN = /(?:[.,]?\s+(?:will|is|are|was|were|returns?|returning|features?|featuring|benefiting|raising|serving|welcomes?|join)\b.*|\s+and\s+(?:welcomes?|features?|benefits?|supports?)\b.*|,\s+(?:a|an|the)\b.*|,\s+enjoy\b.*)$/i;

const SOCIAL_PATTERNS = [
  /https?:\/\/(?:www\.)?facebook\.com\/(?!sharer|share|dialog|plugins|tr\?)[\w./-]+/gi,
  /https?:\/\/(?:www\.)?instagram\.com\/[\w.]+/gi,
];

const FEE_PATTERN = /(?:admission|entry|registration|spectator|gate)\s*(?:fee|price|cost)?[:\s]*(?:free|\$\d+(?:\.\d{2})?(?:\s*[-–]\s*\$\d+(?:\.\d{2})?)?(?:\s*(?:per|\/)\s*(?:car|vehicle|person|spectator))?)/i;
const FREE_PATTERN = /\b(?:free\s+(?:admission|entry|to\s+(?:spectators|public|attend)|event)|no\s+(?:charge|cost|fee|admission\s+(?:fee|charge)))\b/i;

export function extractOrganizerFromText(text) {
  const m = text?.match(ORGANIZER_PATTERN);
  if (!m) return null;

  let name = m[1]
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(ORGANIZER_TRIM_PATTERN, '')
    .replace(/[;:|]+.*$/, '')
    .replace(/\s+and$/, '')
    .replace(/[.!?,]+$/, '')
    .trim();

  if (/^(?:the\s+)?organizers?$/i.test(name)) return null;
  if (name.length < 3 || /^\d+$/.test(name)) return null;
  return name;
}

export function extractSocialLinks(html) {
  const links = [];
  for (const pattern of SOCIAL_PATTERNS) {
    for (const m of (html || '').matchAll(pattern)) {
      const url = m[0].replace(/\/+$/, '');
      if (!links.includes(url)) links.push(url);
    }
  }
  return links;
}

export function extractAdmissionFee(text) {
  const freeMatch = text?.match(FREE_PATTERN);
  if (freeMatch) return freeMatch[0].trim();
  const feeMatch = text?.match(FEE_PATTERN);
  if (feeMatch) return feeMatch[0].trim();
  return null;
}

export async function deepParse(ctx) {
  if (ctx.pages.length === 0) return;

  const page = ctx.pages[0];

  for (const ld of extractJsonLd(page.html)) {
    const extracted = extractEventStructuredData(ld);
    if (!extracted) continue;

    for (const [field, value] of Object.entries(extracted)) {
      if (!value) continue;
      if (field === 'registration_url') ctx.registrationUrls.push(value);
      else if (field === 'organizer_website') ctx.organizerWebsites.push(value);
      else ctx.setImprovement(field, value, 'deep-parse-ld');
    }
  }

  for (const url of extractAllUrls(page.html)) {
    if (isRegistrationUrl(url)) ctx.registrationUrls.push(url);
  }

  const timePatterns = page.text.match(/\b(\d{1,2}:\d{2}\s*(?:AM|PM))\s*(?:to|-)\s*(\d{1,2}:\d{2}\s*(?:AM|PM))\b/i);
  if (timePatterns) {
    const start = parseTime(timePatterns[1]);
    const end = parseTime(timePatterns[2]);
    if (start) ctx.setImprovement('start_time', start, 'deep-parse-text');
    if (end) ctx.setImprovement('end_time', end, 'deep-parse-text');
  }

  const email = extractEmail(page.text);
  if (email) ctx.setImprovement('contact_email', email, 'deep-parse-text');

  const phone = extractPhone(page.text);
  if (phone) ctx.setImprovement('contact_phone', phone, 'deep-parse-text');

  const organizer = extractOrganizerFromText(page.text);
  if (organizer) ctx.setImprovement('organizer_name', organizer, 'deep-parse-text');

  const socialLinks = extractSocialLinks(page.html);
  for (const link of socialLinks) {
    ctx.organizerWebsites.push(link);
  }

  const fee = extractAdmissionFee(page.text);
  if (fee) ctx.setImprovement('admission_fee_text', fee, 'deep-parse-text');

  const metaDesc = extractMeta(page.html, 'description');
  if (metaDesc?.length > 100) ctx.setImprovement('description', metaDesc.substring(0, 2000), 'deep-parse-meta');
}
