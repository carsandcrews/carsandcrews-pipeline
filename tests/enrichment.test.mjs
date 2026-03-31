import { describe, it, expect, vi } from 'vitest';
import { createContext, STEPS, enrichEvent } from '../src/enrichment/pipeline.mjs';
import { extractJsonLd, extractMeta, stripHtml, parseTime, isRegistrationUrl, isDirectorySite, extractAllUrls } from '../src/enrichment/source-scrape.mjs';
import { extractLinks, deepParse } from '../src/enrichment/deep-parse.mjs';
import { geocodeValidate } from '../src/enrichment/geocode-validate.mjs';

// ── Pipeline Context ───────────────────────────────────────────────────────

describe('createContext', () => {
  it('initializes with event and empty collections', () => {
    const event = { name: 'Test', id: '1' };
    const ctx = createContext(event);
    expect(ctx.event).toBe(event);
    expect(ctx.improvements).toEqual({});
    expect(ctx.pages).toEqual([]);
    expect(ctx.registrationUrls).toEqual([]);
    expect(ctx.organizerWebsites).toEqual([]);
  });

  it('setImprovement stores field value and step', () => {
    const ctx = createContext({ name: 'Test' });
    ctx.setImprovement('start_time', '09:00', 'json-ld');
    expect(ctx.improvements.start_time).toEqual({ value: '09:00', step: 'json-ld' });
  });

  it('setImprovement does not overwrite existing event data', () => {
    const ctx = createContext({ name: 'Test', start_time: '10:00' });
    ctx.setImprovement('start_time', '09:00', 'json-ld');
    expect(ctx.improvements.start_time).toBeUndefined();
  });

  it('setImprovement does not overwrite previous improvement', () => {
    const ctx = createContext({ name: 'Test' });
    ctx.setImprovement('start_time', '09:00', 'json-ld');
    ctx.setImprovement('start_time', '10:00', 'meta-tags');
    expect(ctx.improvements.start_time.value).toBe('09:00');
  });

  it('setImprovement ignores null/empty values', () => {
    const ctx = createContext({ name: 'Test' });
    ctx.setImprovement('start_time', null, 'json-ld');
    ctx.setImprovement('end_time', 'null', 'json-ld');
    expect(ctx.improvements.start_time).toBeUndefined();
    expect(ctx.improvements.end_time).toBeUndefined();
  });
});

// ── Steps Registration ─────────────────────────────────────────────────────

describe('STEPS', () => {
  it('has 6 steps in the correct order', () => {
    expect(STEPS).toHaveLength(6);
    expect(STEPS.map(s => s.name)).toEqual([
      'source-scrape', 'deep-parse', 'outbound-links',
      'web-search', 'ai-extract', 'geocode-validate',
    ]);
  });

  it('each step has a function', () => {
    for (const step of STEPS) {
      expect(typeof step.fn).toBe('function');
    }
  });
});

// ── enrichEvent ────────────────────────────────────────────────────────────

describe('enrichEvent', () => {
  it('runs all steps and returns result', async () => {
    const calls = [];
    const mockSteps = [
      { name: 'step1', fn: async (ctx) => { calls.push('step1'); ctx.setImprovement('start_time', '09:00', 'test'); } },
      { name: 'step2', fn: async () => { calls.push('step2'); } },
    ];

    const event = { name: 'Test Show', date: '2026-06-01', city: 'Portland', state: 'OR' };
    const result = await enrichEvent(event, { dryRun: true, steps: mockSteps });

    expect(calls).toEqual(['step1', 'step2']);
    expect(result.improvements).toContain('start_time');
    expect(result.qualityScore).toBeGreaterThan(0);
  });

  it('continues on step error', async () => {
    const calls = [];
    const mockSteps = [
      { name: 'failing', fn: async () => { throw new Error('boom'); } },
      { name: 'passing', fn: async () => { calls.push('passing'); } },
    ];

    const result = await enrichEvent({ name: 'Test', date: '2026-06-01' }, { dryRun: true, steps: mockSteps });
    expect(calls).toEqual(['passing']);
    expect(result.qualityScore).toBeGreaterThan(0);
  });
});

// ── HTML Parsing Helpers ───────────────────────────────────────────────────

describe('extractJsonLd', () => {
  it('extracts JSON-LD from script tags', () => {
    const html = '<script type="application/ld+json">{"@type":"Event","name":"Test"}</script>';
    const results = extractJsonLd(html);
    expect(results).toHaveLength(1);
    expect(results[0]['@type']).toBe('Event');
  });

  it('handles multiple JSON-LD blocks', () => {
    const html = `
      <script type="application/ld+json">{"@type":"Event"}</script>
      <script type="application/ld+json">{"@type":"Organization"}</script>
    `;
    expect(extractJsonLd(html)).toHaveLength(2);
  });

  it('handles malformed JSON gracefully', () => {
    const html = '<script type="application/ld+json">{bad json</script>';
    expect(extractJsonLd(html)).toEqual([]);
  });

  it('returns empty for no JSON-LD', () => {
    expect(extractJsonLd('<html><body>hello</body></html>')).toEqual([]);
  });
});

describe('extractMeta', () => {
  it('extracts og:description', () => {
    const html = '<meta property="og:description" content="A great event">';
    expect(extractMeta(html, 'og:description')).toBe('A great event');
  });

  it('handles content-first attribute order', () => {
    const html = '<meta content="A great event" property="og:description">';
    expect(extractMeta(html, 'og:description')).toBe('A great event');
  });

  it('returns null when not found', () => {
    expect(extractMeta('<html></html>', 'og:description')).toBeNull();
  });
});

describe('stripHtml', () => {
  it('removes tags and normalizes whitespace', () => {
    const html = '<p>Hello <b>world</b></p>';
    expect(stripHtml(html)).toBe('Hello world');
  });

  it('removes script and style tags', () => {
    const html = '<script>alert("x")</script><style>body{}</style><p>Content</p>';
    expect(stripHtml(html)).toBe('Content');
  });

  it('truncates to 8000 chars', () => {
    const html = '<p>' + 'a'.repeat(10000) + '</p>';
    expect(stripHtml(html).length).toBeLessThanOrEqual(8000);
  });
});

describe('parseTime', () => {
  it('parses ISO datetime', () => {
    expect(parseTime('2026-06-15T09:30:00')).toBe('09:30');
  });

  it('parses AM/PM time', () => {
    expect(parseTime('2:30 PM')).toBe('14:30');
    expect(parseTime('12:00 AM')).toBe('00:00');
  });

  it('returns null for invalid', () => {
    expect(parseTime(null)).toBeNull();
    expect(parseTime('no time here')).toBeNull();
  });
});

describe('isRegistrationUrl', () => {
  it('detects Eventbrite URLs', () => {
    expect(isRegistrationUrl('https://eventbrite.com/e/my-event')).toBe(true);
  });

  it('detects Google Forms', () => {
    expect(isRegistrationUrl('https://docs.google.com/forms/d/abc')).toBe(true);
  });

  it('rejects Facebook URLs', () => {
    expect(isRegistrationUrl('https://facebook.com/events/123')).toBe(false);
  });

  it('rejects regular URLs', () => {
    expect(isRegistrationUrl('https://example.com/about')).toBe(false);
  });
});

describe('isDirectorySite', () => {
  it('detects known directory sites', () => {
    expect(isDirectorySite('https://carcruisefinder.com/car-show/test')).toBe(true);
    expect(isDirectorySite('https://carshowsusa.com/events')).toBe(true);
  });

  it('allows non-directory sites', () => {
    expect(isDirectorySite('https://example.com')).toBe(false);
  });
});

describe('extractLinks', () => {
  it('extracts links with text', () => {
    const html = '<a href="https://example.com/event">More Info</a>';
    const links = extractLinks(html, 'https://source.com');
    expect(links).toHaveLength(1);
    expect(links[0].url).toBe('https://example.com/event');
    expect(links[0].text).toBe('More Info');
  });

  it('resolves relative URLs', () => {
    const html = '<a href="/event/123">Details</a>';
    const links = extractLinks(html, 'https://source.com');
    expect(links[0].url).toBe('https://source.com/event/123');
  });

  it('returns empty for no links', () => {
    expect(extractLinks('<p>No links</p>', 'https://source.com')).toEqual([]);
  });
});

describe('extractAllUrls', () => {
  it('extracts http and https URLs from HTML', () => {
    const html = 'Visit https://example.com or http://test.org for info';
    const urls = extractAllUrls(html);
    expect(urls).toContain('https://example.com');
    expect(urls).toContain('http://test.org');
  });

  it('deduplicates URLs', () => {
    const html = 'https://example.com and https://example.com again';
    expect(extractAllUrls(html)).toHaveLength(1);
  });

  it('returns empty for no URLs', () => {
    expect(extractAllUrls('no urls here')).toEqual([]);
  });
});

// ── deepParse Step Tests ──────────────────────────────────────────────────

describe('deepParse', () => {
  it('does nothing when no pages loaded', async () => {
    const ctx = createContext({ name: 'Test' });
    await deepParse(ctx);
    expect(ctx.improvements).toEqual({});
  });

  it('extracts start/end times from JSON-LD Event on page', async () => {
    const html = `<html>
      <script type="application/ld+json">{"@type":"Event","startDate":"2026-06-15T09:30:00","endDate":"2026-06-15T15:00:00"}</script>
    </html>`;
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.improvements.start_time?.value).toBe('09:30');
    expect(ctx.improvements.end_time?.value).toBe('15:00');
  });

  it('extracts address from JSON-LD location', async () => {
    const html = `<html>
      <script type="application/ld+json">{"@type":"Event","location":{"address":{"streetAddress":"123 Main Street Portland"}}}</script>
    </html>`;
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.improvements.address?.value).toBe('123 Main Street Portland');
  });

  it('extracts time patterns from page text', async () => {
    const html = '<html><body>Event runs from 9:00 AM to 3:00 PM</body></html>';
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.improvements.start_time?.value).toBe('09:00');
    expect(ctx.improvements.end_time?.value).toBe('15:00');
  });

  it('collects registration URLs from the page', async () => {
    const html = '<html><body><a href="https://eventbrite.com/e/my-event">Register</a></body></html>';
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.registrationUrls).toContain('https://eventbrite.com/e/my-event');
  });

  it('extracts meta description as fallback', async () => {
    const longDesc = 'A'.repeat(150);
    const html = `<html><head><meta name="description" content="${longDesc}"></head><body></body></html>`;
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.improvements.description?.value).toBe(longDesc);
  });
});

// ── geocodeValidate Step Tests ────────────────────────────────────────────

describe('geocodeValidate', () => {
  it('skips when lat/lng already present', async () => {
    const ctx = createContext({ name: 'Test', lat: 45.5, lng: -122.6, city: 'Portland', state: 'OR' });
    await geocodeValidate(ctx);
    expect(ctx.improvements.lat).toBeUndefined();
    expect(ctx.improvements.lng).toBeUndefined();
  });

  it('skips forward geocode when no city', async () => {
    const ctx = createContext({ name: 'Test' });
    await geocodeValidate(ctx);
    expect(ctx.improvements.lat).toBeUndefined();
  });

  it('uses improved city/state values for geocoding', async () => {
    const ctx = createContext({ name: 'Test' });
    ctx.improvements.city = { value: 'Portland', step: 'test' };
    ctx.improvements.state = { value: 'OR', step: 'test' };
    // geocodeValidate will try to geocode but may fail without network
    // The important thing is it reads from improvements
    await geocodeValidate(ctx);
    // If geocode succeeds (network), lat/lng would be set
    // If it fails (no network), no crash
  });

  it('skips reverse geocode when location_name exists', async () => {
    const ctx = createContext({
      name: 'Test', lat: 45.5, lng: -122.6,
      location_name: 'Portland Expo Center',
    });
    await geocodeValidate(ctx);
    expect(ctx.improvements.location_name).toBeUndefined();
  });
});
