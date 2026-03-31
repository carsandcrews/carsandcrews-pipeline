/**
 * Banner/Image Pipeline.
 * Finds, downloads, scores, and uploads event banner images to R2.
 *
 * Steps:
 *   1. JSON-LD structured data image
 *   2. og:image / twitter:image meta tags
 *   3. Follow outbound links for images
 *   4. Page image heuristics
 *   5. Brave image search
 *   6. Template banner fallback
 */
import sharp from 'sharp';
import { fetchUrl, fetchJson, sbGet, sbPatch } from '../helpers/supabase.mjs';
import { config } from '../config.mjs';
import { uploadBannerToR2, scoreImage } from './r2-upload.mjs';
import { extractJsonLd, extractMeta } from '../enrichment/source-scrape.mjs';

// ── Blocklist ──────────────────────────────────────────────────────────────

const BLOCKLIST = [
  /carcruisefinder\.com\/wp-content\/themes\//i,
  /carcruisefinder\.com\/wp-content\/uploads\/.*logo/i,
  /eventbrite-s3\.s3\.amazonaws\.com\/marketing/i,
];

const usedImages = new Set();

function isBlocked(url) {
  return BLOCKLIST.some(r => r.test(url)) || usedImages.has(url);
}

// ── Step 1: JSON-LD structured data ────────────────────────────────────────

export async function step1_structuredData(html) {
  for (const ld of extractJsonLd(html)) {
    if (ld['@type'] === 'Event' && ld.image) {
      const imgUrl = Array.isArray(ld.image) ? ld.image[0]
        : (typeof ld.image === 'string' ? ld.image : ld.image?.url);
      if (imgUrl && !isBlocked(imgUrl)) {
        const result = await scoreImage(imgUrl);
        if (result.score >= 30) result.score = Math.min(result.score + 25, 100);
        return result;
      }
    }
  }
  return null;
}

// ── Step 2: Meta tags ──────────────────────────────────────────────────────

export async function step2_metaTags(html) {
  const candidates = [];
  const og = extractMeta(html, 'og:image');
  if (og) candidates.push(og);
  const tw = extractMeta(html, 'twitter:image');
  if (tw) candidates.push(tw);

  let best = null;
  for (const url of [...new Set(candidates)]) {
    if (isBlocked(url)) continue;
    const result = await scoreImage(url);
    if (result.score >= 30) result.score = Math.min(result.score + 20, 100);
    if (!best || result.score > best.score) best = result;
  }
  return best;
}

// ── Step 3: Outbound links ─────────────────────────────────────────────────

export async function step3_outboundLinks(html, sourceUrl) {
  const linkRx = /<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const links = [];
  for (const m of html.matchAll(linkRx)) {
    const text = m[2].replace(/<[^>]+>/g, '').trim();
    if (/website|facebook|more info|event page|official/i.test(text) || /facebook\.com\/events\//i.test(m[1])) {
      try {
        const abs = m[1].startsWith('http') ? m[1] : new URL(m[1], sourceUrl).href;
        if (abs !== sourceUrl) links.push(abs);
      } catch { /* skip */ }
    }
  }

  let best = null;
  for (const link of [...new Set(links)].slice(0, 3)) {
    try {
      const page = await fetchUrl(link);
      const og = extractMeta(page, 'og:image');
      if (og && !isBlocked(og)) {
        const result = await scoreImage(og);
        if (!best || result.score > best.score) best = result;
      }
    } catch { /* skip */ }
  }
  return best;
}

// ── Step 4: Page image heuristics ──────────────────────────────────────────

export async function step4_pageImages(html, sourceUrl, _eventName) {
  const imgRx = /<img[^>]*src=["']([^"']+)["'][^>]*>/gi;
  const imgs = [];
  for (const m of html.matchAll(imgRx)) {
    const src = m[0].match(/src=["']([^"']+)["']/i)?.[1];
    if (!src) continue;
    const abs = src.startsWith('http') ? src : (() => { try { return new URL(src, sourceUrl).href; } catch { return null; } })();
    if (!abs || isBlocked(abs)) continue;
    const widthMatch = m[0].match(/width=["']?(\d+)/i);
    imgs.push({ src: abs, declaredWidth: widthMatch ? parseInt(widthMatch[1]) : 0 });
  }

  imgs.sort((a, b) => b.declaredWidth - a.declaredWidth);

  let best = null;
  for (const img of imgs.slice(0, 5)) {
    const result = await scoreImage(img.src);
    if (result.score > (best?.score || 0)) best = result;
  }
  return best;
}

// ── Step 5: Brave image search ─────────────────────────────────────────────

export async function step5_braveSearch(eventName) {
  const braveKey = config.brave.apiKey;
  if (!braveKey) return null;

  try {
    const data = await fetchJson(
      `https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(`"${eventName}" car show`)}&count=5`,
      { headers: { 'X-Subscription-Token': braveKey, Accept: 'application/json' } },
    );
    let best = null;
    for (const r of (data?.results || []).slice(0, 3)) {
      const imgUrl = r.properties?.url || r.thumbnail?.src;
      if (!imgUrl || isBlocked(imgUrl)) continue;
      const result = await scoreImage(imgUrl);
      if (result.score > (best?.score || 0)) best = result;
    }
    return best;
  } catch { return null; }
}

// ── Step 6: Template banner ────────────────────────────────────────────────

export async function step6_templateBanner(event) {
  const width = 1200, height = 630;
  const name = event.name || 'Car Show Event';
  const location = [event.city, event.state].filter(Boolean).join(', ');
  const date = event.date || '';
  const type = (event.event_type || 'car_show').replace(/_/g, ' ').toUpperCase();

  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const maxChars = 35;
  const words = name.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) { lines.push(cur.trim()); cur = w; }
    else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);

  const nameSvg = lines.slice(0, 3).map((line, i) =>
    `<text x="600" y="${240 + i * 60}" font-family="sans-serif" font-size="48" font-weight="bold" fill="white" text-anchor="middle">${esc(line)}</text>`,
  ).join('');

  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1a1a2e"/><stop offset="100%" stop-color="#16213e"/>
    </linearGradient></defs>
    <rect width="${width}" height="${height}" fill="url(#bg)"/>
    <rect x="40" y="40" width="${width - 80}" height="${height - 80}" rx="12" fill="none" stroke="#c0a050" stroke-width="2"/>
    <text x="600" y="120" font-family="sans-serif" font-size="20" fill="#c0a050" text-anchor="middle" letter-spacing="4">${esc(type)}</text>
    ${nameSvg}
    ${location ? `<text x="600" y="${height - 120}" font-family="sans-serif" font-size="24" fill="#aaa" text-anchor="middle">${esc(location)}</text>` : ''}
    ${date ? `<text x="600" y="${height - 85}" font-family="sans-serif" font-size="22" fill="#888" text-anchor="middle">${esc(date)}</text>` : ''}
    <text x="600" y="${height - 50}" font-family="sans-serif" font-size="14" fill="#666" text-anchor="middle">carsandcrews.com</text>
  </svg>`;

  const buf = await sharp(Buffer.from(svg)).png().toBuffer();
  return { url: 'template', score: 50, buf, source: 'template' };
}

// ── Process Single Event ───────────────────────────────────────────────────

export async function processEvent(event, { dryRun = false } = {}) {
  let html = null;
  if (event.source_url) {
    try { html = await fetchUrl(event.source_url); } catch { /* skip */ }
  }

  let best = null;
  const tryCandidate = (result) => {
    if (result && result.score > (best?.score || 0)) best = result;
  };

  if (html) {
    tryCandidate(await step1_structuredData(html));
    if (best?.score > 70) return await finalize(event, best, 'structured_data', dryRun);

    tryCandidate(await step2_metaTags(html));
    if (best?.score > 70) return await finalize(event, best, 'meta_tag', dryRun);

    tryCandidate(await step3_outboundLinks(html, event.source_url));
    if (best?.score > 70) return await finalize(event, best, 'outbound_link', dryRun);

    tryCandidate(await step4_pageImages(html, event.source_url, event.name));
    if (best?.score > 70) return await finalize(event, best, 'heuristic', dryRun);
  }

  tryCandidate(await step5_braveSearch(event.name));
  if (best?.score > 70) return await finalize(event, best, 'brave_search', dryRun);

  // If we have something decent from scraping, use it
  if (best?.score >= 40) return await finalize(event, best, 'scraped', dryRun);

  // Fallback: template banner
  const template = await step6_templateBanner(event);
  return await finalize(event, template, 'template', dryRun);
}

async function finalize(event, candidate, source, dryRun) {
  if (!candidate?.buf) return { step: 'none', score: 0 };
  if (candidate.url && candidate.url !== 'template') usedImages.add(candidate.url);

  if (dryRun || !event.id) {
    return { step: source, score: candidate.score };
  }

  try {
    const newUrl = await uploadBannerToR2(event.id, candidate.buf);
    await sbPatch('events', event.id, {
      banner_url: newUrl,
      banner_source: source,
      image_score: candidate.score,
      image_last_checked: new Date().toISOString(),
    });
    return { step: source, score: candidate.score, url: newUrl };
  } catch (e) {
    return { step: source, score: candidate.score, error: e.message };
  }
}

// ── Batch Pipeline ─────────────────────────────────────────────────────────

export async function runBannerPipeline({ dryRun = false, eventId = null, limit = 200 } = {}) {
  let events;
  if (eventId) {
    events = await sbGet(`events?id=eq.${eventId}&select=*`);
  } else {
    events = await sbGet(`events?or=(banner_url.is.null,banner_source.eq.template)&select=*&limit=${limit}`);
  }

  if (!Array.isArray(events) || events.length === 0) {
    console.log('No events need banners');
    return { total: 0, success: 0, failed: 0 };
  }

  console.log(`Processing banners for ${events.length} events...`);
  const stats = { total: events.length, success: 0, failed: 0 };

  for (const event of events) {
    try {
      const result = await processEvent(event, { dryRun });
      if (result.step !== 'none') stats.success++;
      else stats.failed++;
      console.log(`  ${event.name}: ${result.step} (score=${result.score})`);
    } catch (e) {
      console.error(`  Error: ${event.name}: ${e.message}`);
      stats.failed++;
    }
  }

  console.log(`Done: ${stats.success} success, ${stats.failed} failed`);
  return stats;
}
