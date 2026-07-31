import { describe, it, expect } from 'vitest';
import { buildRow, cleanAddress, parseAdmissionFee, isDuplicate } from '../src/import.mjs';

// ── cleanAddress ────────────────────────────────────────────────────────────

describe('cleanAddress', () => {
  it('strips city, state, zip suffix from address', () => {
    expect(cleanAddress('123 Main St, Portland, OR 97201', 'Portland', 'OR'))
      .toBe('123 Main St');
  });

  it('strips city, state, USA suffix', () => {
    expect(cleanAddress('123 Main St, Portland, OR, USA', 'Portland', 'OR'))
      .toBe('123 Main St');
  });

  it('returns address unchanged if no city/state', () => {
    expect(cleanAddress('123 Main St', null, null)).toBe('123 Main St');
  });

  it('returns null for null input', () => {
    expect(cleanAddress(null, 'Portland', 'OR')).toBeNull();
  });

  it('handles address that is just city/state', () => {
    expect(cleanAddress('Portland, OR', 'Portland', 'OR')).toBeNull();
  });
});

// ── parseAdmissionFee ───────────────────────────────────────────────────────

describe('parseAdmissionFee', () => {
  it('detects free events', () => {
    const result = parseAdmissionFee('Free admission');
    expect(result.is_free_spectator).toBe(true);
  });

  it('detects free spectator with keywords', () => {
    expect(parseAdmissionFee('Free for spectators').is_free_spectator).toBe(true);
    expect(parseAdmissionFee('No charge').is_free_spectator).toBe(true);
  });

  it('parses registration fee', () => {
    const result = parseAdmissionFee('$25 entry fee, spectators free');
    expect(result.registration_fee_amount).toBe(25);
    expect(result.is_free_spectator).toBe(true);
  });

  it('parses spectator fee', () => {
    const result = parseAdmissionFee('$10 spectator admission');
    expect(result.spectator_fee_amount).toBe(10);
  });

  it('parses reverse pattern "spectator: $XX"', () => {
    const result = parseAdmissionFee('spectator fee: $5');
    expect(result.spectator_fee_amount).toBe(5);
  });

  it('returns defaults for null input', () => {
    const result = parseAdmissionFee(null);
    expect(result.is_free_spectator).toBe(false);
    expect(result.registration_fee_amount).toBeNull();
    expect(result.spectator_fee_amount).toBeNull();
    expect(result.admission_fee_text).toBeNull();
  });
});

// ── buildRow ────────────────────────────────────────────────────────────────

describe('buildRow', () => {
  it('creates a complete event row from source data', () => {
    const row = buildRow({
      name: 'Cool Car Show',
      date: '2026-06-15',
      city: 'Portland',
      state: 'OR',
      description: 'A cool show',
      event_type: 'car_show',
    }, null);

    expect(row.name).toBe('Cool Car Show');
    expect(row.date).toBe('2026-06-15');
    expect(row.city).toBe('Portland');
    expect(row.state).toBe('OR');
    expect(row.slug).toContain('cool-car-show');
    expect(row.slug).toContain('portland');
    expect(row.slug).toContain('or');
    expect(row.source).toBe('crawled');
    expect(row.status).toBeDefined();
    expect(row.data_quality_score).toBeDefined();
  });

  it('sets source to crawled per spec', () => {
    const row = buildRow({ name: 'Test', date: '2026-06-01' }, null);
    expect(row.source).toBe('crawled');
  });

  it('includes location_name from source data', () => {
    const row = buildRow({ name: 'Test', location_name: 'City Park' }, null);
    expect(row.location_name).toBe('City Park');
  });

  it('falls back to venue for location_name', () => {
    const row = buildRow({ name: 'Test', venue: 'Fairgrounds' }, null);
    expect(row.location_name).toBe('Fairgrounds');
  });

  it('prefers organizer website for event website fallback', () => {
    const row = buildRow({
      name: 'Test', organizer_website: 'https://club.example.com', source_url: 'https://directory.example.com/show',
    }, null);
    expect(row.website).toBe('https://club.example.com');
  });

  it('includes geo coords when provided', () => {
    const row = buildRow(
      { name: 'Test', date: '2026-06-01', city: 'Portland', state: 'OR' },
      { lat: 45.5, lng: -122.6 },
    );
    expect(row.lat).toBe(45.5);
    expect(row.lng).toBe(-122.6);
  });

  it('handles recurring events', () => {
    const row = buildRow({
      name: 'Weekly Meet', date: 'recurring',
      recurring_schedule: 'Every Saturday',
    }, null);
    expect(row.date).toBeNull();
    expect(row.recurring_schedule).toBe('Every Saturday');
  });

  it('detects charity events', () => {
    const row = buildRow({
      name: 'Charity Car Show',
      description: 'All proceeds go to charity. A fundraiser for kids.',
      date: '2026-06-01',
    }, null);
    expect(row.is_charity).toBe(true);
  });

  it('marks non-charity events correctly', () => {
    const row = buildRow({
      name: 'Cool Show',
      description: 'A regular car show.',
      date: '2026-06-01',
    }, null);
    expect(row.is_charity).toBe(false);
  });

  it('maps event types to valid CarsAndCrews types', () => {
    const validTypes = [
      'car_show', 'cars_and_coffee', 'cruise_in', 'cruise',
      'swap_meet', 'track_day', 'auction', 'workshop', 'meetup', 'other',
    ];
    const row1 = buildRow({ name: 'Test', event_type: 'swap_meet' }, null);
    expect(validTypes).toContain(row1.event_type);

    const row2 = buildRow({ name: 'Test', event_type: 'unknown_thing' }, null);
    expect(row2.event_type).toBe('car_show');
  });
});

// ── isDuplicate ─────────────────────────────────────────────────────────────

describe('isDuplicate', () => {
  it('detects duplicate in existing keys set', () => {
    const existing = { keys: new Set(['test show|2026-06-01|portland|OR']), urls: new Set() };
    expect(isDuplicate({ name: 'Test Show', city: 'Portland', state: 'OR', date: '2026-06-01' }, existing)).toBe(true);
  });

  it('returns false for new event', () => {
    const existing = { keys: new Set(['other show|2026-06-01|portland|OR']), urls: new Set() };
    expect(isDuplicate({ name: 'New Show', city: 'Portland', state: 'OR', date: '2026-06-01' }, existing)).toBe(false);
  });

  it('checks series key (no date) as fallback', () => {
    const existing = { keys: new Set(['weekly cruise||portland|OR']), urls: new Set() };
    expect(isDuplicate({ name: 'Weekly Cruise', city: 'Portland', state: 'OR', date: '2026-06-15' }, existing)).toBe(true);
  });

  it('dedupes on normalized source and registration URLs', () => {
    const existing = {
      keys: new Set(),
      urls: new Set(['https://example.com/events/123', 'https://tickets.example.com/signup?id=7']),
    };
    expect(isDuplicate({
      name: 'Fresh Show', city: 'Portland', state: 'OR', date: '2026-07-01',
      source_url: 'https://example.com/events/123/?utm_source=fb',
      registration_url: 'https://tickets.example.com/signup?id=7&fbclid=abc',
    }, existing)).toBe(true);
  });

  it('does not dedupe unrelated events on shared directory organizer websites', () => {
    const existing = {
      keys: new Set(),
      urls: new Set(['https://www.carsandcoffeedirectory.com']),
      locations: new Set(),
    };
    expect(isDuplicate({
      name: 'Fresh Show', city: 'Portland', state: 'OR', date: '2026-07-01',
      organizer_website: 'https://www.carsandcoffeedirectory.com',
    }, existing)).toBe(false);
  });

  it('dedupes on shared address/location fingerprints before insert', () => {
    const existing = {
      keys: new Set(),
      urls: new Set(),
      locations: new Set(['cruise gorge|2026-08-15|OR|123 oak street']),
    };
    expect(isDuplicate({
      name: 'Cruise the Gorge', city: 'Oak Street Hood River', state: 'OR', date: '2026-08-15',
      location_name: '123 Oak Street',
    }, existing)).toBe(true);
  });
});
