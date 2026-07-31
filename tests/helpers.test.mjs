import { describe, it, expect } from 'vitest';
import { generateSlug, eventSlug } from '../src/helpers/slug.mjs';
import { calcQualityScore, autoPublishStatus, PUBLISH_THRESHOLD } from '../src/helpers/quality.mjs';
import { fingerprint, dedup, dedupSeries, normalizeUrl, collapseRecurringSeries } from '../src/helpers/dedup.mjs';

// ── Slug Tests ──────────────────────────────────────────────────────────────

describe('generateSlug', () => {
  it('converts name to lowercase kebab-case', () => {
    expect(generateSlug('Annual Car Show & Cruise')).toBe('annual-car-show-cruise');
  });

  it('strips leading/trailing dashes', () => {
    expect(generateSlug('--hello world--')).toBe('hello-world');
  });

  it('truncates to 60 chars', () => {
    const long = 'a'.repeat(100);
    expect(generateSlug(long).length).toBeLessThanOrEqual(60);
  });

  it('returns empty string for null/undefined', () => {
    expect(generateSlug(null)).toBe('');
    expect(generateSlug(undefined)).toBe('');
  });
});

describe('eventSlug', () => {
  it('appends city and state', () => {
    expect(eventSlug('Cool Car Show', 'Portland', 'OR')).toBe('cool-car-show-portland-or');
  });

  it('appends only state when no city', () => {
    expect(eventSlug('Cool Car Show', null, 'OR')).toBe('cool-car-show-or');
  });

  it('returns plain slug when no city or state', () => {
    expect(eventSlug('Cool Car Show', null, null)).toBe('cool-car-show');
  });
});

// ── Quality Score Tests ─────────────────────────────────────────────────────

describe('calcQualityScore', () => {
  it('returns 0 for empty event', () => {
    const { score, tier } = calcQualityScore({});
    expect(score).toBe(0);
    expect(tier).toBe('poor');
  });

  it('scores a minimal event with name + date', () => {
    const { score } = calcQualityScore({ name: 'Test Show', date: '2026-06-01' });
    expect(score).toBe(35);
  });

  it('scores a well-populated event as good', () => {
    const { score, tier } = calcQualityScore({
      name: 'Big Car Show',
      date: '2026-06-01',
      city: 'Portland',
      state: 'OR',
      address: '123 Main St',
      zip: '97201',
      start_time: '09:00',
      description: 'A great car show with hundreds of classic vehicles and food trucks for the whole family.',
      banner_url: 'https://example.com/banner.jpg',
      organizer_website: 'https://example.com',
      contact_email: 'info@example.com',
      event_type: 'car_show',
    });
    expect(score).toBe(100);
    expect(tier).toBe('good');
  });

  it('returns issues for missing fields', () => {
    const { issues } = calcQualityScore({ name: 'Test' });
    expect(issues).toContain('No date');
    expect(issues).toContain('Missing city/state');
  });

  it('gives partial credit for short description', () => {
    const withShort = calcQualityScore({ description: 'Short desc' });
    const withNone = calcQualityScore({});
    expect(withShort.score).toBeGreaterThan(withNone.score);
  });
});

describe('autoPublishStatus', () => {
  it('returns draft for low-quality event', () => {
    expect(autoPublishStatus({ name: 'Test' })).toBe('draft');
  });

  it('returns published for high-quality event', () => {
    const event = {
      name: 'Big Show', date: '2026-06-01', city: 'Portland', state: 'OR',
      address: '123 Main', zip: '97201', start_time: '09:00',
      description: 'A great car show with hundreds of classic vehicles and food trucks.',
      banner_url: 'https://x.com/b.jpg', organizer_website: 'https://x.com',
      contact_email: 'a@b.com', event_type: 'car_show',
    };
    expect(autoPublishStatus(event)).toBe('published');
  });
});

describe('PUBLISH_THRESHOLD', () => {
  it('is 60', () => {
    expect(PUBLISH_THRESHOLD).toBe(60);
  });
});

// ── Dedup Tests ─────────────────────────────────────────────────────────────

describe('fingerprint', () => {
  it('generates a pipe-delimited key', () => {
    expect(fingerprint('Test Show', '2026-06-01', 'Portland', 'OR'))
      .toBe('test show|2026-06-01|portland|OR');
  });

  it('handles null values', () => {
    expect(fingerprint(null, null, null, null)).toBe('|||');
  });

  it('normalizes case and punctuation-heavy titles', () => {
    expect(fingerprint('The Annual Test Show!!!', '2026-06-01', 'PORTLAND', 'or'))
      .toBe('test show|2026-06-01|portland|OR');
  });

  it('strips ordinals so annual editions match', () => {
    const a = fingerprint('10th Annual Cruise Night', '2026-06-01', 'Portland', 'OR');
    const b = fingerprint('11th Annual Cruise Night', '2026-06-01', 'Portland', 'OR');
    expect(a).toBe(b);
  });

  it('strips various ordinal suffixes (st, nd, rd, th)', () => {
    const base = fingerprint('1st Car Show', '2026-01-01', 'Salem', 'OR');
    expect(fingerprint('2nd Car Show', '2026-01-01', 'Salem', 'OR')).toBe(base);
    expect(fingerprint('3rd Car Show', '2026-01-01', 'Salem', 'OR')).toBe(base);
    expect(fingerprint('4th Car Show', '2026-01-01', 'Salem', 'OR')).toBe(base);
    expect(fingerprint('22nd Car Show', '2026-01-01', 'Salem', 'OR')).toBe(base);
  });
});

describe('normalizeUrl', () => {
  it('drops tracking parameters and trailing slash', () => {
    expect(normalizeUrl('https://Example.com/show/?utm_source=fb&fbclid=abc&id=7#top'))
      .toBe('https://example.com/show?id=7');
  });

  it('canonicalizes known mirror domains', () => {
    expect(normalizeUrl('https://carsandcoffee.events/events/exotics-at-redmond-town-center/'))
      .toBe('https://www.carsandcoffeedirectory.com/events/exotics-at-redmond-town-center');
  });

  it('keeps only stable facebook event params', () => {
    expect(normalizeUrl('https://facebook.com/events/123456/?acontext=%7B%7D&id=7&utm_source=fb'))
      .toBe('https://www.facebook.com/events/123456?id=7');
  });
});

describe('dedup', () => {
  it('removes exact duplicates', () => {
    const events = [
      { name: 'Show A', date: '2026-06-01', city: 'Portland', state: 'OR' },
      { name: 'Show A', date: '2026-06-01', city: 'Portland', state: 'OR' },
      { name: 'Show B', date: '2026-06-01', city: 'Portland', state: 'OR' },
    ];
    expect(dedup(events)).toHaveLength(2);
  });

  it('keeps events with different dates', () => {
    const events = [
      { name: 'Show A', date: '2026-06-01', city: 'Portland', state: 'OR' },
      { name: 'Show A', date: '2026-07-01', city: 'Portland', state: 'OR' },
    ];
    expect(dedup(events)).toHaveLength(2);
  });

  it('dedupes near-identical names and duplicate source URLs', () => {
    const events = [
      {
        name: 'Annual Cars & Coffee', date: '2026-06-01', city: 'Portland', state: 'OR',
        source_url: 'https://example.com/event?utm_source=fb',
      },
      {
        name: 'Cars and Coffee', date: '2026-06-01', city: 'Portland', state: 'OR',
        source_url: 'https://example.com/event/',
      },
    ];
    expect(dedup(events)).toHaveLength(1);
  });

  it('merges duplicate events and keeps richer fields', () => {
    const [event] = dedup([
      {
        name: 'Downtown Cruise Night', date: '2026-07-04', city: 'Springfield', state: 'IL',
        source_url: 'https://carsandcoffee.events/events/downtown-cruise-night',
        location_name: 'Downtown Square',
      },
      {
        name: 'Downtown Cruise Night', date: '2026-07-04', city: 'Springfield', state: 'IL',
        source_url: 'https://www.carsandcoffeedirectory.com/events/downtown-cruise-night/',
        description: 'A much longer and more useful description of the event with lineup details and organizer notes.',
        organizer_website: 'https://downtowncruise.example.com',
        start_time: '18:00',
      },
    ]);

    expect(event.description).toContain('much longer and more useful');
    expect(event.location_name).toBe('Downtown Square');
    expect(event.organizer_website).toBe('https://downtowncruise.example.com');
    expect(event.start_time).toBe('18:00');
  });

  it('does not merge unrelated events that only share a directory organizer url', () => {
    const events = dedup([
      {
        name: 'Exotics at Redmond Town Center', date: 'recurring', city: 'Redmond', state: 'WA',
        source_url: 'https://www.carsandcoffeedirectory.com/events/exotics-at-redmond-town-center',
        organizer_website: 'https://www.carsandcoffeedirectory.com',
      },
      {
        name: 'Lake Washington Cars & Coffee', date: 'recurring', city: 'Seattle', state: 'WA',
        source_url: 'https://www.carsandcoffeedirectory.com/events/lake-washington-cars-coffee',
        organizer_website: 'https://www.carsandcoffeedirectory.com',
      },
    ]);

    expect(events).toHaveLength(2);
  });

  it('merges same-location duplicates even when one source has a malformed city', () => {
    const [event] = dedup([
      {
        name: 'Drain Summer Days Custom Car Show And Shine', date: '2026-06-20', city: 'Drain', state: 'OR',
        location_name: 'Downtown Drain',
        source_url: 'https://carcruisefinder.com/car-show/drain-summer-days-custom-car-show-and-shine-2/',
        registration_url: 'https://rb.gy/iikru7',
      },
      {
        name: 'Drain Summer Days Custom Car Show And Shine', date: '2026-06-20', city: 'Downtown Drain Drain', state: 'OR',
        location_name: 'Downtown Drain',
        source_url: 'https://carcruisefinder.com/car-show/drain-summer-days-custom-car-show-and-shine/',
      },
    ]);

    expect(event).toMatchObject({
      name: 'Drain Summer Days Custom Car Show And Shine',
      date: '2026-06-20',
      city: 'Drain',
      state: 'OR',
      location_name: 'Downtown Drain',
      registration_url: 'https://rb.gy/iikru7',
    });
  });

  it('merges same-address duplicates even when one record is missing location name', () => {
    const [event] = dedup([
      {
        name: 'Cruise the Gorge', date: '2026-08-15', city: 'Hood River', state: 'OR',
        address: '123 Oak Street',
        source_url: 'https://example.com/events/cruise-the-gorge',
        registration_url: 'https://tickets.example.com/cruise-the-gorge',
      },
      {
        name: 'Cruise the Gorge', date: '2026-08-15', city: 'Oak Street Hood River', state: 'OR',
        location_name: '123 Oak Street',
        source_url: 'https://directory.example.com/events/cruise-the-gorge',
        organizer_name: 'Gorge Cruisers',
      },
    ]);

    expect(event).toMatchObject({
      name: 'Cruise the Gorge',
      date: '2026-08-15',
      city: 'Hood River',
      state: 'OR',
      registration_url: 'https://tickets.example.com/cruise-the-gorge',
      organizer_name: 'Gorge Cruisers',
    });
  });

  it('prefers cleaner city names over venue-stuffed city values', () => {
    const [event] = dedup([
      {
        name: 'Sunset Cruise-In', date: '2026-09-01', city: 'Portland', state: 'OR',
        source_url: 'https://example.com/events/sunset-cruise-in',
      },
      {
        name: 'Sunset Cruise-In', date: '2026-09-01', city: 'Downtown Portland Waterfront Plaza', state: 'OR',
        source_url: 'https://directory.example.com/events/sunset-cruise-in',
      },
    ]);

    expect(event.city).toBe('Portland');
  });

  it('prefers true venue names over address-like location values', () => {
    const [event] = dedup([
      {
        name: 'Rose City Cruise Night', date: '2026-09-10', city: 'Portland', state: 'OR',
        location_name: 'Portland Expo Center',
        source_url: 'https://example.com/events/rose-city-cruise-night',
      },
      {
        name: 'Rose City Cruise Night', date: '2026-09-10', city: 'Portland', state: 'OR',
        location_name: '2060 North Marine Drive',
        source_url: 'https://directory.example.com/events/rose-city-cruise-night',
      },
    ]);

    expect(event.location_name).toBe('Portland Expo Center');
  });
});

describe('dedupSeries', () => {
  it('keeps only soonest future date per series', () => {
    const today = '2026-06-01';
    const events = [
      { name: 'Weekly Cruise', date: '2026-06-15', city: 'Portland', state: 'OR' },
      { name: 'Weekly Cruise', date: '2026-06-08', city: 'Portland', state: 'OR' },
      { name: 'Weekly Cruise', date: '2026-06-22', city: 'Portland', state: 'OR' },
    ];
    const result = dedupSeries(events, today);
    expect(result).toHaveLength(1);
    expect(result[0].date).toBe('2026-06-08');
  });

  it('prefers future dates over past', () => {
    const today = '2026-06-10';
    const events = [
      { name: 'Show', date: '2026-05-01', city: 'Portland', state: 'OR' },
      { name: 'Show', date: '2026-06-15', city: 'Portland', state: 'OR' },
    ];
    const result = dedupSeries(events, today);
    expect(result).toHaveLength(1);
    expect(result[0].date).toBe('2026-06-15');
  });
});

describe('collapseRecurringSeries', () => {
  it('collapses consistent weekly instances into one recurring event', () => {
    const result = collapseRecurringSeries([
      {
        name: 'Crews & Brews', date: '2026-04-11', city: 'Vancouver', state: 'WA',
        source_url: 'https://carcruisefinder.com/car-show/crews-brews/2026-04-11/',
      },
      {
        name: 'Crews & Brews', date: '2026-04-18', city: 'Vancouver', state: 'WA',
        source_url: 'https://carcruisefinder.com/car-show/crews-brews/2026-04-18/',
        description: 'Weekly cars and coffee at the waterfront.',
      },
      {
        name: 'Crews & Brews', date: '2026-04-25', city: 'Vancouver', state: 'WA',
        source_url: 'https://carcruisefinder.com/car-show/crews-brews/2026-04-25/',
      },
    ], '2026-04-10');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      name: 'Crews & Brews',
      date: 'recurring',
      city: 'Vancouver',
      state: 'WA',
      recurring_schedule: 'Weekly Saturday series',
      source_url: 'https://carcruisefinder.com/car-show/crews-brews',
    });
    expect(result[0].description).toContain('Weekly cars and coffee');
  });

  it('does not collapse short runs or likely multi-day events', () => {
    const result = collapseRecurringSeries([
      {
        name: 'The Medford Rod & Custom Show', date: '2026-04-18', city: 'Medford', state: 'OR',
        source_url: 'https://carcruisefinder.com/car-show/the-medford-rod-custom-show/2026-04-18/',
      },
      {
        name: 'The Medford Rod & Custom Show', date: '2026-04-19', city: 'Medford', state: 'OR',
        source_url: 'https://carcruisefinder.com/car-show/the-medford-rod-custom-show/2026-04-19/',
      },
    ], '2026-04-10');

    expect(result).toHaveLength(2);
    expect(result.every(event => event.date !== 'recurring')).toBe(true);
  });

  it('merges dated and recurring duplicates from different sources into one recurring event', () => {
    const result = collapseRecurringSeries([
      {
        name: 'Woodburn Cars and Coffee', date: '2026-04-12', city: 'Woodburn', state: 'OR',
        source_url: 'https://carcruisefinder.com/car-show/woodburn-cars-and-coffee/2026-04-12/',
        registration_url: 'https://facebook.com/events/123',
      },
      {
        name: 'Woodburn Cars and Coffee', date: 'recurring', city: 'Woodburn', state: 'OR',
        source_url: 'https://www.carsandcoffeedirectory.com/events/woodburn-cars-coffee',
        recurring_schedule: 'Weekly Sunday Cars & Coffee event',
        description: 'Year-round Sunday meetup.',
      },
    ], '2026-04-10');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      name: 'Woodburn Cars and Coffee',
      date: 'recurring',
      city: 'Woodburn',
      state: 'OR',
      source_url: 'https://carcruisefinder.com/car-show/woodburn-cars-and-coffee',
      registration_url: 'https://facebook.com/events/123',
      recurring_schedule: 'Weekly Sunday Cars & Coffee event',
    });
    expect(result[0].description).toContain('Year-round');
  });
});
