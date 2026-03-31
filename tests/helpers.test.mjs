import { describe, it, expect } from 'vitest';
import { generateSlug, eventSlug } from '../src/helpers/slug.mjs';
import { calcQualityScore, autoPublishStatus, PUBLISH_THRESHOLD } from '../src/helpers/quality.mjs';
import { fingerprint, dedup, dedupSeries } from '../src/helpers/dedup.mjs';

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
    expect(score).toBe(35); // 10 name + 25 date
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

  it('normalizes case', () => {
    expect(fingerprint('TEST SHOW', '2026-06-01', 'PORTLAND', 'or'))
      .toBe('test show|2026-06-01|portland|OR');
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
