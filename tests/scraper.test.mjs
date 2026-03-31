import { describe, it, expect } from 'vitest';
import {
  parseCarCruiseFinderPage, isValidEvent, makeEvent,
  parseDate, decodeHtmlEntities, STATE_SLUG, STATE_FULL, ALL_STATES,
} from '../src/scrapers/car-cruise-finder.mjs';

// ── State maps ──────────────────────────────────────────────────────────────

describe('state maps', () => {
  it('includes all 50 states', () => {
    expect(ALL_STATES).toHaveLength(50);
  });

  it('has slug for every state', () => {
    for (const code of ALL_STATES) {
      expect(STATE_SLUG[code]).toBeDefined();
      expect(STATE_SLUG[code].length).toBeGreaterThan(2);
    }
  });

  it('has full name for every state', () => {
    for (const code of ALL_STATES) {
      expect(STATE_FULL[code]).toBeDefined();
    }
  });
});

// ── HTML entity decoding ────────────────────────────────────────────────────

describe('decodeHtmlEntities', () => {
  it('decodes &amp;', () => {
    expect(decodeHtmlEntities('Cars &amp; Coffee')).toBe('Cars & Coffee');
  });

  it('decodes numeric entities', () => {
    expect(decodeHtmlEntities('Cruise &#8212; 2026')).toBe('Cruise — 2026');
  });

  it('handles null/empty', () => {
    expect(decodeHtmlEntities(null)).toBeNull();
    expect(decodeHtmlEntities('')).toBe('');
  });
});

// ── Date parsing ────────────────────────────────────────────────────────────

describe('parseDate', () => {
  it('parses ISO format', () => {
    expect(parseDate('2026-06-15')).toBe('2026-06-15');
  });

  it('parses "Month DD, YYYY"', () => {
    expect(parseDate('June 15, 2026')).toBe('2026-06-15');
  });

  it('parses abbreviated month', () => {
    expect(parseDate('Jun 15, 2026')).toBe('2026-06-15');
  });

  it('parses "DD Month YYYY"', () => {
    expect(parseDate('15 June 2026')).toBe('2026-06-15');
  });

  it('parses MM/DD/YYYY', () => {
    expect(parseDate('06/15/2026')).toBe('2026-06-15');
  });

  it('parses "Day, Month DD, YYYY"', () => {
    expect(parseDate('Saturday, June 15, 2026')).toBe('2026-06-15');
  });

  it('returns null for unparseable', () => {
    expect(parseDate('sometime in June')).toBeNull();
    expect(parseDate(null)).toBeNull();
  });
});

// ── Event validation ────────────────────────────────────────────────────────

describe('isValidEvent', () => {
  const today = '2026-01-01';

  it('accepts valid future event', () => {
    expect(isValidEvent({ name: 'Cool Car Show', date: '2026-06-15' }, today)).toBe(true);
  });

  it('rejects past events', () => {
    expect(isValidEvent({ name: 'Old Show', date: '2025-01-01' }, today)).toBe(false);
  });

  it('rejects short names', () => {
    expect(isValidEvent({ name: 'Hi', date: '2026-06-15' }, today)).toBe(false);
  });

  it('rejects non-car events', () => {
    expect(isValidEvent({ name: 'Dog Show Competition', date: '2026-06-15' }, today)).toBe(false);
  });

  it('rejects cancelled events', () => {
    expect(isValidEvent({ name: 'Great Show Cancelled', date: '2026-06-15' }, today)).toBe(false);
  });

  it('rejects page titles', () => {
    expect(isValidEvent({ name: 'Car Shows in Washington', date: '2026-06-15' }, today)).toBe(false);
  });
});

// ── makeEvent ───────────────────────────────────────────────────────────────

describe('makeEvent', () => {
  it('creates event with defaults', () => {
    const ev = makeEvent({ name: 'Test Show' });
    expect(ev.name).toBe('Test Show');
    expect(ev.event_type).toBe('car_show');
    expect(ev.date).toBeNull();
    expect(ev.city).toBeNull();
  });

  it('merges overrides', () => {
    const ev = makeEvent({ name: 'Test', city: 'Portland', state: 'OR' });
    expect(ev.city).toBe('Portland');
    expect(ev.state).toBe('OR');
  });
});

// ── HTML parsing ────────────────────────────────────────────────────────────

describe('parseCarCruiseFinderPage', () => {
  const sampleHtml = `
    <article class="tribe_events type-tribe_events">
      <time datetime="2026-07-04">July 4, 2026</time>
      <a class="tribe-events-calendar-list__event-title-link" href="https://carcruisefinder.com/car-show/test-show/">
        Fourth of July Car Show &amp; Cruise
      </a>
      <a href="https://carcruisefinder.com/car-show/test-show/">Detail Link</a>
      <span class="tribe-events-calendar-list__event-venue-title">City Park</span>
      <address class="tribe-events-calendar-list__event-venue">
        123 Main St Springfield, IL, United States
      </address>
    </article>
    <article class="tribe_events type-tribe_events">
      <time datetime="2026-08-15">August 15, 2026</time>
      <time datetime="2026-08-16">August 16, 2026</time>
      <a class="tribe-events-calendar-list__event-title-link" href="https://carcruisefinder.com/car-show/big-cruise/">
        Big Summer Cruise
      </a>
      <address>
        456 Oak Ave Chicago, IL, United States
      </address>
    </article>
  `;

  it('extracts events from HTML', () => {
    const events = parseCarCruiseFinderPage(sampleHtml, 'IL');
    expect(events.length).toBeGreaterThanOrEqual(2);
  });

  it('extracts event name and date', () => {
    const events = parseCarCruiseFinderPage(sampleHtml, 'IL');
    const first = events[0];
    expect(first.name).toBe('Fourth of July Car Show & Cruise');
    expect(first.date).toBe('2026-07-04');
  });

  it('extracts venue name', () => {
    const events = parseCarCruiseFinderPage(sampleHtml, 'IL');
    expect(events[0].location_name).toBe('City Park');
  });

  it('extracts source URL', () => {
    const events = parseCarCruiseFinderPage(sampleHtml, 'IL');
    expect(events[0].source_url).toContain('carcruisefinder.com');
  });

  it('extracts multi-day end date', () => {
    const events = parseCarCruiseFinderPage(sampleHtml, 'IL');
    const multiDay = events.find(e => e.name === 'Big Summer Cruise');
    expect(multiDay.end_date).toBe('2026-08-16');
  });

  it('extracts city from address block', () => {
    const events = parseCarCruiseFinderPage(sampleHtml, 'IL');
    const ev = events.find(e => e.name === 'Big Summer Cruise');
    expect(ev.city).toBe('Chicago');
  });

  it('returns empty array for non-event HTML', () => {
    expect(parseCarCruiseFinderPage('<html><body>No events</body></html>', 'WA')).toEqual([]);
  });
});
