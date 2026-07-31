import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/helpers/supabase.mjs', () => ({
  fetchUrl: vi.fn(),
}));

import { fetchUrl } from '../src/helpers/supabase.mjs';
import { createContext, STEPS, enrichEvent } from '../src/enrichment/pipeline.mjs';
import {
  extractJsonLd, extractMeta, stripHtml, parseTime, isRegistrationUrl,
  isDirectorySite, extractAllUrls, extractEventStructuredData,
  extractMailtoLinks, extractTelLinks,
} from '../src/enrichment/source-scrape.mjs';
import {
  extractLinks, deepParse, extractOrganizerFromText,
  extractSocialLinks, extractAdmissionFee,
} from '../src/enrichment/deep-parse.mjs';
import { extractEmail, extractPhone } from '../src/enrichment/source-scrape.mjs';
import { geocodeValidate } from '../src/enrichment/geocode-validate.mjs';
import { outboundLinks } from '../src/enrichment/outbound-links.mjs';

beforeEach(() => {
  vi.clearAllMocks();
});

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

  it('seeds organizer name from description text when missing', () => {
    const ctx = createContext({
      name: 'Test',
      description: 'The Big Annual Woodinville Wine & Hops CAR SHOW!, hosted by the Woodinville Cruisers Car Club, will take place on Sunday.',
    });
    expect(ctx.improvements.organizer_name).toEqual({
      value: 'the Woodinville Cruisers Car Club',
      step: 'description-text',
    });
  });

  it('seeds contact email and phone from description text when missing', () => {
    const ctx = createContext({
      name: 'Cruise Night',
      description: 'Questions? Email info@cruisenight.example.com or call (503) 555-1212 for details.',
    });
    expect(ctx.improvements.contact_email).toEqual({
      value: 'info@cruisenight.example.com',
      step: 'description-text',
    });
    expect(ctx.improvements.contact_phone).toEqual({
      value: '(503) 555-1212',
      step: 'description-text',
    });
  });

  it('does not overwrite existing contact fields from the event', () => {
    const ctx = createContext({
      name: 'Cruise Night',
      description: 'Email info@cruisenight.example.com or call (503) 555-1212.',
      contact_email: 'saved@example.com',
      contact_phone: '+15035550000',
    });
    expect(ctx.improvements.contact_email).toBeUndefined();
    expect(ctx.improvements.contact_phone).toBeUndefined();
  });

  it('seeds registration and organizer website URLs from description text', () => {
    const ctx = createContext({
      name: 'Cruise Night',
      description: 'Register at https://eventbrite.com/e/cruise-night-123 and see details at https://cruisenight.example.com/event.',
    });
    expect(ctx.improvements.registration_url).toEqual({
      value: 'https://eventbrite.com/e/cruise-night-123',
      step: 'description-text',
    });
    expect(ctx.improvements.organizer_website).toEqual({
      value: 'https://cruisenight.example.com/event',
      step: 'description-text',
    });
  });

  it('skips social and directory links when seeding organizer website from description', () => {
    const ctx = createContext({
      name: 'Cruise Night',
      description: 'More info at https://facebook.com/cruisenight and https://carsandcoffeedirectory.com/events/cruise-night.',
    });
    expect(ctx.improvements.organizer_website).toBeUndefined();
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

  it('flattens @graph payloads', () => {
    const html = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Club"},{"@type":"Event","name":"Cruise Night"}]}</script>`;
    const results = extractJsonLd(html);
    expect(results.some(item => item['@type'] === 'Event')).toBe(true);
    expect(results.some(item => item['@type'] === 'Organization')).toBe(true);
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

describe('extractEventStructuredData', () => {
  it('extracts organizer, contact, and registration details from JSON-LD', () => {
    const result = extractEventStructuredData({
      '@type': 'Event',
      startDate: '2026-06-15T09:30:00',
      endDate: '2026-06-15T15:00:00',
      description: 'A'.repeat(150),
      location: {
        name: 'Portland Expo Center',
        address: { streetAddress: '123 Main St', postalCode: '97201' },
      },
      organizer: {
        name: 'Rose City Cruisers',
        url: 'https://rosecity.example.com',
        email: 'info@rosecity.example.com',
        telephone: '(503) 555-1212',
      },
      offers: { url: 'https://tickets.example.com/event' },
    });

    expect(result.start_time).toBe('09:30');
    expect(result.end_time).toBe('15:00');
    expect(result.location_name).toBe('Portland Expo Center');
    expect(result.zip).toBe('97201');
    expect(result.organizer_name).toBe('Rose City Cruisers');
    expect(result.organizer_website).toBe('https://rosecity.example.com');
    expect(result.contact_email).toBe('info@rosecity.example.com');
    expect(result.contact_phone).toBe('(503) 555-1212');
    expect(result.registration_url).toBe('https://tickets.example.com/event');
  });

  it('extracts contact details from organizer contactPoint arrays', () => {
    const result = extractEventStructuredData({
      '@type': 'Event',
      organizer: [{
        name: 'Cascade Cruisers',
        sameAs: ['https://facebook.com/cascadecruisers', 'https://cascadecruisers.example.com'],
        contactPoint: [
          { telephone: '(206) 555-0199' },
          { email: 'hello@cascadecruisers.example.com' },
        ],
      }],
    });

    expect(result.organizer_name).toBe('Cascade Cruisers');
    expect(result.organizer_website).toBe('https://facebook.com/cascadecruisers');
    expect(result.contact_email).toBe('hello@cascadecruisers.example.com');
    expect(result.contact_phone).toBe('(206) 555-0199');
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

describe('extractMailtoLinks', () => {
  it('extracts mailto href values', () => {
    expect(extractMailtoLinks('<a href="mailto:info@example.com">Email</a>')).toEqual(['info@example.com']);
  });
});

describe('extractTelLinks', () => {
  it('extracts tel href values', () => {
    expect(extractTelLinks('<a href="tel:+15035551212">Call</a>')).toEqual(['+15035551212']);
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

  it('strips trailing punctuation from extracted URLs', () => {
    expect(extractAllUrls('Register at https://eventbrite.com/e/test-event-123.')).toEqual([
      'https://eventbrite.com/e/test-event-123',
    ]);
  });
});

describe('sourceScrape', () => {
  it('extracts mailto and tel links even when they are not in JSON-LD', async () => {
    fetchUrl.mockResolvedValueOnce('<html><body><a href="mailto:info@example.com">Email</a><a href="tel:+15035551212">Call</a></body></html>');

    const { sourceScrape } = await import('../src/enrichment/source-scrape.mjs');
    const ctx = createContext({
      name: 'Test Event',
      source_url: 'https://example.com/event',
    });

    await sourceScrape(ctx);

    expect(ctx.improvements.contact_email?.value).toBe('info@example.com');
    expect(ctx.improvements.contact_phone?.value).toBe('+15035551212');
  });
});

describe('outboundLinks', () => {
  it('follows cross-domain organizer links even when anchor text is generic', async () => {
    fetchUrl.mockResolvedValueOnce('<html><body><p>Hosted by Example Club</p></body></html>');

    const ctx = createContext({
      name: 'Test Event',
      source_url: 'https://www.carsandcoffeedirectory.com/events/test-event',
    });
    ctx.pages.push({
      url: ctx.event.source_url,
      html: '<a href="https://exampleclub.org/events/test-event">Click here</a>',
      text: 'Click here',
    });

    await outboundLinks(ctx);

    expect(fetchUrl).toHaveBeenCalledWith('https://exampleclub.org/events/test-event');
    expect(ctx.improvements.organizer_website?.value).toBe('https://exampleclub.org/events/test-event');
  });

  it('does not follow social or asset links just because they are cross-domain', async () => {
    const ctx = createContext({
      name: 'Test Event',
      source_url: 'https://directory.example.com/events/test-event',
    });
    ctx.pages.push({
      url: ctx.event.source_url,
      html: [
        '<a href="https://facebook.com/exampleclub">Click here</a>',
        '<a href="https://cdn.example.com/flyer.pdf">Flyer</a>',
      ].join(''),
      text: 'Click here Flyer',
    });

    await outboundLinks(ctx);

    expect(fetchUrl).not.toHaveBeenCalled();
    expect(ctx.improvements.organizer_website).toBeUndefined();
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

  it('extracts organizer contact details from JSON-LD', async () => {
    const html = `<html>
      <script type="application/ld+json">{"@type":"Event","organizer":{"name":"Rose City Cruisers","email":"info@example.com","telephone":"503-555-1212"}}</script>
    </html>`;
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.improvements.organizer_name?.value).toBe('Rose City Cruisers');
    expect(ctx.improvements.contact_email?.value).toBe('info@example.com');
    expect(ctx.improvements.contact_phone?.value).toBe('503-555-1212');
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

// ── Text-based Extraction (deep-parse) ───────────────────────────────────

describe('extractEmail', () => {
  it('extracts email from text', () => {
    expect(extractEmail('Contact us at info@cruisenight.org for details')).toBe('info@cruisenight.org');
  });

  it('returns null when no email', () => {
    expect(extractEmail('No email here')).toBeNull();
    expect(extractEmail(null)).toBeNull();
  });
});

describe('extractPhone', () => {
  it('extracts phone with parentheses', () => {
    expect(extractPhone('Call (503) 555-1212 for info')).toBe('(503) 555-1212');
  });

  it('extracts phone with dashes', () => {
    expect(extractPhone('Phone: 503-555-1212')).toBe('503-555-1212');
  });

  it('returns null when no phone', () => {
    expect(extractPhone('No phone here')).toBeNull();
    expect(extractPhone(null)).toBeNull();
  });
});

describe('extractOrganizerFromText', () => {
  it('extracts "Hosted by" pattern', () => {
    expect(extractOrganizerFromText('Hosted by Rose City Cruisers.')).toBe('Rose City Cruisers');
  });

  it('extracts "Organized by" pattern', () => {
    expect(extractOrganizerFromText('Organized by Portland Auto Club')).toBe('Portland Auto Club');
  });

  it('extracts "Presented by" pattern', () => {
    expect(extractOrganizerFromText('Presented by NW Motor Sports')).toBe('NW Motor Sports');
  });

  it('extracts "Sponsored by" pattern', () => {
    expect(extractOrganizerFromText('Sponsored by Cascade Car Club, enjoy the show!')).toBe('Cascade Car Club');
  });

  it('returns null when no organizer pattern found', () => {
    expect(extractOrganizerFromText('Just a regular event')).toBeNull();
    expect(extractOrganizerFromText(null)).toBeNull();
  });

  it('rejects too-short names', () => {
    expect(extractOrganizerFromText('Hosted by AB.')).toBeNull();
  });

  it('trims trailing clauses after the organizer name', () => {
    expect(extractOrganizerFromText('Hosted by Vintiques of Yakima, the event will feature three days of live music.')).toBe('Vintiques of Yakima');
    expect(extractOrganizerFromText('Presented by DMK ProFleet Services LLC, is scheduled for Saturday at noon.')).toBe('DMK ProFleet Services LLC');
    expect(extractOrganizerFromText('The event is hosted by Cruzin’ to Colby, a non-profit organization, with proceeds going to local charities.')).toBe('Cruzin’ to Colby');
    expect(extractOrganizerFromText('The event is hosted by Associated Fords of the 50’s Car Club and welcomes car enthusiasts of all ages.')).toBe('Associated Fords of the 50’s Car Club');
  });

  it('ignores generic organizer placeholders', () => {
    expect(extractOrganizerFromText('Hosted by the organizers.')).toBeNull();
  });
});

describe('extractSocialLinks', () => {
  it('extracts Facebook page URLs', () => {
    const html = '<a href="https://www.facebook.com/PortlandCruisers">Follow us</a>';
    const links = extractSocialLinks(html);
    expect(links).toContain('https://www.facebook.com/PortlandCruisers');
  });

  it('extracts Instagram URLs', () => {
    const html = '<a href="https://www.instagram.com/pdxcars">IG</a>';
    const links = extractSocialLinks(html);
    expect(links).toContain('https://www.instagram.com/pdxcars');
  });

  it('ignores Facebook share/dialog URLs', () => {
    const html = 'https://www.facebook.com/sharer/sharer.php?u=test https://www.facebook.com/dialog/feed';
    const links = extractSocialLinks(html);
    expect(links).toEqual([]);
  });

  it('deduplicates', () => {
    const html = 'https://facebook.com/club https://facebook.com/club';
    const links = extractSocialLinks(html);
    expect(links).toHaveLength(1);
  });

  it('returns empty when no social links', () => {
    expect(extractSocialLinks('<p>No social links</p>')).toEqual([]);
  });
});

describe('extractAdmissionFee', () => {
  it('extracts "free admission"', () => {
    expect(extractAdmissionFee('Event is free admission for all')).toBe('free admission');
  });

  it('extracts "no charge"', () => {
    expect(extractAdmissionFee('There is no charge to attend')).toBe('no charge');
  });

  it('extracts fee amount', () => {
    expect(extractAdmissionFee('Admission fee: $10 per person')).toBe('Admission fee: $10 per person');
  });

  it('extracts registration fee', () => {
    expect(extractAdmissionFee('Registration fee: $25 per car')).toBe('Registration fee: $25 per car');
  });

  it('returns null when no fee info', () => {
    expect(extractAdmissionFee('Join us for a great event')).toBeNull();
    expect(extractAdmissionFee(null)).toBeNull();
  });
});

describe('deepParse text extraction', () => {
  it('extracts email from page text', async () => {
    const html = '<html><body>Contact info@carshow.org for details</body></html>';
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.improvements.contact_email?.value).toBe('info@carshow.org');
  });

  it('extracts phone from page text', async () => {
    const html = '<html><body>Call (503) 555-1212 for info</body></html>';
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.improvements.contact_phone?.value).toBe('(503) 555-1212');
  });

  it('extracts organizer name from "Hosted by" text', async () => {
    const html = '<html><body>Hosted by Rose City Cruisers. Join us Saturday!</body></html>';
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.improvements.organizer_name?.value).toBe('Rose City Cruisers');
  });

  it('collects social links as organizer websites', async () => {
    const html = '<html><body><a href="https://facebook.com/PortlandCars">FB</a></body></html>';
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.organizerWebsites).toContain('https://facebook.com/PortlandCars');
  });

  it('extracts admission fee text', async () => {
    const html = '<html><body>Free admission for spectators. $20 registration per car.</body></html>';
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.improvements.admission_fee_text?.value).toBe('Free admission');
  });

  it('does not overwrite existing contact_email from JSON-LD', async () => {
    const html = `<html>
      <script type="application/ld+json">{"@type":"Event","organizer":{"email":"ld@example.com"}}</script>
      <body>Contact text@example.com for info</body>
    </html>`;
    const ctx = createContext({ name: 'Test' });
    ctx.pages.push({ url: 'https://example.com', html, text: stripHtml(html) });
    await deepParse(ctx);
    expect(ctx.improvements.contact_email?.value).toBe('ld@example.com');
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
    await geocodeValidate(ctx);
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
