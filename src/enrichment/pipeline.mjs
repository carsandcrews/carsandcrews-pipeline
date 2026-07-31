/**
 * Enrichment Pipeline Orchestrator.
 * Runs 6 steps in sequence to fill in missing event data.
 *
 * Usage as module:
 *   import { enrichEvent, runEnrichPipeline } from './enrichment/pipeline.mjs';
 *   const result = await enrichEvent(event);
 *
 * Steps:
 *   1. source-scrape    — Re-fetch source URL for structured data
 *   2. deep-parse       — Deeper HTML extraction from fetched pages
 *   3. outbound-links   — Follow interesting outbound links
 *   4. web-search       — Brave Search API for additional info
 *   5. ai-extract       — Gemini AI for structured extraction
 *   6. geocode-validate — Validate/fix geocoding via Nominatim
 */
import { sbGet, sbPatch } from '../helpers/supabase.mjs';
import { calcQualityScore, autoPublishStatus } from '../helpers/quality.mjs';
import { sourceScrape } from './source-scrape.mjs';
import { deepParse, extractOrganizerFromText } from './deep-parse.mjs';
import { outboundLinks } from './outbound-links.mjs';
import { webSearch } from './web-search.mjs';
import { aiExtract } from './ai-extract.mjs';
import { geocodeValidate } from './geocode-validate.mjs';
import { extractAllUrls, extractEmail, extractPhone, isDirectorySite, isRegistrationUrl } from './source-scrape.mjs';

// ── Pipeline Context ───────────────────────────────────────────────────────

const SOCIAL_OR_CONTENT_HOST = /facebook\.com|instagram\.com|x\.com|twitter\.com|youtube\.com|tiktok\.com|youtu\.be|linktr\.ee/i;

function classifyDescriptionUrls(text) {
  const urls = extractAllUrls(text || '');
  return {
    registration: urls.find(url => isRegistrationUrl(url)) || null,
    organizerWebsite: urls.find(url => !isRegistrationUrl(url) && !isDirectorySite(url) && !SOCIAL_OR_CONTENT_HOST.test(url)) || null,
  };
}

export function createContext(event) {
  const ctx = {
    event,
    improvements: {},
    pages: [],
    registrationUrls: [],
    organizerWebsites: [],

    setImprovement(field, value, step) {
      if (!value || value === 'null') return;
      if (ctx.event[field] && String(ctx.event[field]).length > 0) return;
      if (ctx.improvements[field]) return;
      ctx.improvements[field] = { value, step };
    },
  };

  if (event.description) {
    if (!event.organizer_name) {
      const organizer = extractOrganizerFromText(event.description);
      if (organizer) ctx.setImprovement('organizer_name', organizer, 'description-text');
    }

    if (!event.contact_email) {
      const email = extractEmail(event.description);
      if (email) ctx.setImprovement('contact_email', email, 'description-text');
    }

    if (!event.contact_phone) {
      const phone = extractPhone(event.description);
      if (phone) ctx.setImprovement('contact_phone', phone, 'description-text');
    }

    const { registration, organizerWebsite } = classifyDescriptionUrls(event.description);
    if (!event.registration_url && registration) {
      ctx.registrationUrls.push(registration);
      ctx.setImprovement('registration_url', registration, 'description-text');
    }
    if (!event.organizer_website && organizerWebsite) {
      ctx.organizerWebsites.push(organizerWebsite);
      ctx.setImprovement('organizer_website', organizerWebsite, 'description-text');
    }
  }

  return ctx;
}

// ── Steps ──────────────────────────────────────────────────────────────────

export const STEPS = [
  { name: 'source-scrape', fn: sourceScrape },
  { name: 'deep-parse', fn: deepParse },
  { name: 'outbound-links', fn: outboundLinks },
  { name: 'web-search', fn: webSearch },
  { name: 'ai-extract', fn: aiExtract },
  { name: 'geocode-validate', fn: geocodeValidate },
];

// ── Enrich a Single Event ──────────────────────────────────────────────────

export async function enrichEvent(event, { dryRun = false, steps = STEPS } = {}) {
  const ctx = createContext(event);

  for (const step of steps) {
    try {
      await step.fn(ctx);
    } catch (err) {
      console.error(`  [${step.name}] Error: ${err.message}`);
    }
  }

  // Score the enriched event
  const merged = {
    ...event,
    ...Object.fromEntries(Object.entries(ctx.improvements).map(([k, v]) => [k, v.value])),
  };
  const { score } = calcQualityScore(merged);

  // Build update payload
  const update = { data_quality_score: score, data_last_enriched: new Date().toISOString() };
  for (const [field, { value }] of Object.entries(ctx.improvements)) {
    update[field] = value;
  }

  // Auto-promote draft → published
  const newStatus = autoPublishStatus(merged);
  if (event.status === 'draft' && newStatus === 'published') {
    update.status = 'published';
  }

  if (!dryRun && event.id) {
    try {
      await sbPatch('events', event.id, update);
    } catch (err) {
      console.error(`  DB error: ${err.message}`);
    }
  }

  return {
    improvements: Object.keys(ctx.improvements),
    qualityScore: score,
    update,
  };
}

// ── Batch Pipeline ─────────────────────────────────────────────────────────

export async function runEnrichPipeline({ dryRun = false, eventId = null, limit = 200 } = {}) {
  let events;
  if (eventId) {
    events = await sbGet(`events?id=eq.${eventId}&select=*`);
  } else {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    events = await sbGet(
      `events?or=(data_quality_score.is.null,data_quality_score.lt.60)&or=(data_last_enriched.is.null,data_last_enriched.lt.${yesterday})&order=date.asc&select=*&limit=${limit}`,
    );
  }

  if (!Array.isArray(events) || events.length === 0) {
    console.log('No events to enrich');
    return { total: 0, improved: 0, fieldsImproved: 0 };
  }

  console.log(`Enriching ${events.length} events...`);

  const stats = { total: events.length, improved: 0, fieldsImproved: 0 };

  for (const event of events) {
    try {
      const result = await enrichEvent(event, { dryRun });
      if (result.improvements.length > 0) {
        stats.improved++;
        stats.fieldsImproved += result.improvements.length;
      }
      console.log(`  ${event.name}: score=${result.qualityScore} (+${result.improvements.length} fields)`);
    } catch (err) {
      console.error(`  Error: ${event.name}: ${err.message}`);
    }
    // Rate limit
    await new Promise(r => setTimeout(r, 500));
  }

  console.log(`Done: ${stats.improved}/${stats.total} improved, ${stats.fieldsImproved} fields total`);
  return stats;
}
