import { describe, it, expect } from 'vitest';
import {
  parseCarCruiseFinderPage, parseEventDetailPage, parseDetailDateTime, scrapeState,
  isValidEvent, makeEvent, parseDate, decodeHtmlEntities,
  STATE_SLUG, STATE_FULL, ALL_STATES,
} from '../src/scrapers/car-cruise-finder.mjs';
import {
  extractEventJsonLdFromFlight,
  parseCarsAndCoffeeDirectoryStatePage,
  parseCarsAndCoffeeDirectoryStateCards,
  parseCarsAndCoffeeDirectoryEventPage,
  scrapeCarsAndCoffeeDirectoryState,
} from '../src/scrapers/cars-and-coffee-directory.mjs';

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

  it('decodes hex and apostrophe entities', () => {
    expect(decodeHtmlEntities('Coeur d&#x27;Alene &apos;Cruise&apos;')).toBe("Coeur d'Alene 'Cruise'");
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

describe('parseDetailDateTime', () => {
  it('extracts both date and 24-hour time', () => {
    expect(parseDetailDateTime('April 10, 2026 @ 12:00 pm')).toEqual({ date: '2026-04-10', time: '12:00' });
    expect(parseDetailDateTime('April 10, 2026 @ 5:30 am')).toEqual({ date: '2026-04-10', time: '05:30' });
  });

  it('returns nulls for missing input', () => {
    expect(parseDetailDateTime(null)).toEqual({ date: null, time: null });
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

describe('parseEventDetailPage', () => {
  const detailHtml = `
    <h1 class="tribe-events-single-event-title">Downtown Cruise Night</h1>
    <abbr class="tribe-events-abbr tribe-events-start-datetime">April 10, 2026 @ 6:00 pm</abbr>
    <abbr class="tribe-events-abbr tribe-events-end-datetime">April 10, 2026 @ 9:30 pm</abbr>
    <span class="tribe-events-calendar-list__event-venue-title">Main Street Plaza</span>
    <address class="tribe-events-address">
      <span class="tribe-street-address">123 Main St</span><br>
      <span class="tribe-locality">Springfield</span><span class="tribe-delimiter">,</span>
      <abbr class="tribe-region tribe-events-abbr" title="Illinois">IL</abbr>
      <span class="tribe-postal-code">62701</span>
      <span class="tribe-country-name">United States</span>
      <a class="tribe-events-gmap" href="https://www.google.com/maps/search/?api=1&query=123"></a>
    </address>
    <div class="website_link">
      <a id="noThanksLink" href="https://www.facebook.com/events/123456789/"></a>
    </div>
    <a href="https://downtowncruise.example.com"></a>
    <a href="mailto:info@downtowncruise.example.com">Email</a>
    <a href="tel:+15551234567">Call</a>
  `;

  it('extracts richer fields from a detail page', () => {
    const parsed = parseEventDetailPage(detailHtml, { date: '2026-04-10' });
    expect(parsed).toMatchObject({
      name: 'Downtown Cruise Night',
      start_time: '18:00',
      end_time: '21:30',
      location_name: 'Main Street Plaza',
      address: '123 Main St',
      city: 'Springfield',
      state: 'IL',
      zip: '62701',
      registration_url: 'https://www.facebook.com/events/123456789/',
      organizer_website: 'https://downtowncruise.example.com',
      contact_email: 'info@downtowncruise.example.com',
      contact_phone: '+15551234567',
    });
  });

  it('ignores end dates that are earlier than the event instance date', () => {
    const html = `
      <abbr class="tribe-events-abbr tribe-events-start-datetime">April 17, 2026 @ 5:00 pm</abbr>
      <abbr class="tribe-events-abbr tribe-events-end-datetime">April 12, 2026 @ 8:00 pm</abbr>
    `;
    const parsed = parseEventDetailPage(html, { date: '2026-04-17' });
    expect(parsed.end_date).toBeUndefined();
    expect(parsed.end_time).toBe('20:00');
  });

  it('ignores style-script junk and CarCruiseFinder socials', () => {
    const html = `
      <style>.tribe-events-calendar-list__event-venue-title{font-size:12px}.foo{content:"1018070266"}</style>
      <script>window.x = "https://www.facebook.com/CarCruiseFinder/";</script>
      <span class="tribe-events-calendar-list__event-venue-title">Real Venue</span>
      <a href="https://www.facebook.com/CarCruiseFinder/"></a>
      <a href="https://real-organizer.example.com"></a>
    `;
    const parsed = parseEventDetailPage(html);
    expect(parsed.location_name).toBe('Real Venue');
    expect(parsed.organizer_website).toBe('https://real-organizer.example.com');
    expect(parsed).not.toHaveProperty('contact_phone');
  });

  it('does not keep generic CarCruiseFinder meta descriptions', () => {
    const html = '<meta name="description" content="Get full details for Sample Show — date, location, and updates. Find more car shows on CarCruiseFinder.com.">';
    expect(parseEventDetailPage(html)).not.toHaveProperty('description');
  });

  it('does not keep newsletter-style og descriptions', () => {
    const html = '<meta property="og:description" content="We\'ll send you weekly updates about events in your area. You can find registration/show info at the link below.">';
    expect(parseEventDetailPage(html)).not.toHaveProperty('description');
  });

  it('falls back to event-body paragraphs for description when meta is generic', () => {
    const html = `
      <div id="tribe-events-content" class="tribe-events-single">
        <div class="tribe-events-notices"><ul><li>This event has passed.</li></ul></div>
        <p>Downtown Cruise Nights occur every second Saturday. The event features cruising on Central Avenue, starting at Lenny's Burger and ending at Indian School. All vehicles are welcome.</p>
        <p>Attendees are encouraged to pick up their trash and respect neighboring businesses.</p>
      </div>
      <meta name="description" content="Get full details for Sample Show — date, location, and updates. Find more car shows on CarCruiseFinder.com.">
    `;
    expect(parseEventDetailPage(html).description).toContain('Downtown Cruise Nights occur every second Saturday');
  });

  it('reads og:description when standard meta description is absent', () => {
    const html = '<meta property="og:description" content="Bring your classics and modern muscle for an evening cruise-in with food trucks and live music.">';
    expect(parseEventDetailPage(html).description).toContain('evening cruise-in');
  });

  it('strips CarCruiseFinder payment boilerplate from descriptions', () => {
    const html = '<meta property="og:description" content="CarCruiseFinder.com does not sell tickets or collect payments for this event. Bring your classics and modern muscle for an evening cruise-in with food trucks and live music.">';
    expect(parseEventDetailPage(html).description).toBe('Bring your classics and modern muscle for an evening cruise-in with food trucks and live music.');
  });

  it('does not treat city-state-only address blocks as street addresses', () => {
    const html = `
      <address class="tribe-events-address">
        <span class="tribe-address">
          <span class="tribe-locality">Union Gap</span><span class="tribe-delimiter">,</span>
          <abbr class="tribe-region tribe-events-abbr" title="Washington">WA</abbr>
          <span class="tribe-country-name">United States</span>
        </span>
      </address>
    `;
    const parsed = parseEventDetailPage(html);
    expect(parsed).toMatchObject({ city: 'Union Gap', state: 'WA' });
    expect(parsed.address).toBeUndefined();
  });
});

describe('CarsAndCoffeeDirectory scraper', () => {
  it('extracts event links from a state page', () => {
    const html = `
      <a href="/events/exotics-at-redmond-town-center">Event 1</a>
      <a href="/events/exotics-at-redmond-town-center">Duplicate</a>
      <a href="/events/tacoma-cars-coffee">Event 2</a>
    `;
    expect(parseCarsAndCoffeeDirectoryStatePage(html, 'WA')).toEqual([
      'https://www.carsandcoffeedirectory.com/events/exotics-at-redmond-town-center',
      'https://www.carsandcoffeedirectory.com/events/tacoma-cars-coffee',
    ]);
  });

  it('extracts card metadata from a state page', () => {
    const html = `
      <div class="bg-gray-50 rounded-lg p-4 border border-gray-200">
        <h3 class="font-bold text-lg mb-2">Highline Autos Cars and Coffee (Desert Ridge)</h3>
        <p class="text-gray-600 mb-2">Phoenix<!-- -->, <!-- -->AZ</p>
        <p class="text-gray-600 mb-4">First Saturday<!-- --> • <!-- -->7:30 AM - 10:00 AM</p>
        <a href="/events/highline-autos-cars-coffee-desert-ridge">View Details</a>
      </div>
    `;

    expect(parseCarsAndCoffeeDirectoryStateCards(html, 'AZ')).toEqual([
      {
        source_url: 'https://www.carsandcoffeedirectory.com/events/highline-autos-cars-coffee-desert-ridge',
        name: 'Highline Autos Cars and Coffee (Desert Ridge)',
        city: 'Phoenix',
        state: 'AZ',
        recurring_schedule: 'First Saturday',
        start_time: '07:30',
        end_time: '10:00',
      },
    ]);
  });

  it('extracts event JSON-LD from Next.js flight payloads', () => {
    const html = `<script>self.__next_f.push([1,"{\\"@context\\":\\"https://schema.org\\",\\"@type\\":\\"Event\\",\\"name\\":\\"Exotics at Redmond Town Center\\"}"])</script>`;
    expect(extractEventJsonLdFromFlight(html)).toMatchObject({
      '@type': 'Event',
      name: 'Exotics at Redmond Town Center',
    });
  });

  it('parses recurring event details from event page flight data', () => {
    const html = `<script>self.__next_f.push([1,"{\\"@context\\":\\"https://schema.org\\",\\"@type\\":\\"Event\\",\\"name\\":\\"Exotics at Redmond Town Center\\",\\"description\\":\\"The largest weekly gathering.\\",\\"startDate\\":\\"2024-01-01T9:00 AM:00\\",\\"endDate\\":\\"2024-01-01T11:00 AM:00\\",\\"location\\":{\\"@type\\":\\"Place\\",\\"name\\":\\"Redmond Town Center\\",\\"address\\":{\\"@type\\":\\"PostalAddress\\",\\"streetAddress\\":\\"7525 166th Ave NE\\",\\"addressLocality\\":\\"Redmond\\",\\"addressRegion\\":\\"WA\\"}},\\"organizer\\":{\\"@type\\":\\"Organization\\",\\"name\\":\\"Cars & Coffee Community\\",\\"url\\":\\"https://www.carsandcoffeedirectory.com\\"},\\"offers\\":{\\"@type\\":\\"Offer\\",\\"url\\":\\"https://www.carsandcoffeedirectory.com/events/exotics-at-redmond-town-center\\"},\\"url\\":\\"https://www.carsandcoffeedirectory.com/events/exotics-at-redmond-town-center\\",\\"recurringEvent\\":{\\"@type\\":\\"Event\\",\\"description\\":\\"Weekly Saturday Cars & Coffee event\\"}}"])</script>`;
    expect(parseCarsAndCoffeeDirectoryEventPage(html, { state: 'WA' })).toMatchObject({
      name: 'Exotics at Redmond Town Center',
      date: 'recurring',
      city: 'Redmond',
      state: 'WA',
      address: '7525 166th Ave NE',
      location_name: 'Redmond Town Center',
      start_time: '09:00',
      end_time: '11:00',
      recurring_schedule: 'Weekly Saturday Cars & Coffee event',
      event_type: 'cars_and_coffee',
      organizer_website: null,
      registration_url: null,
    });
  });

  it('drops placeholder location fields and directory self-links from event page data', () => {
    const html = `<script>self.__next_f.push([1,"{\\"@context\\":\\"https://schema.org\\",\\"@type\\":\\"Event\\",\\"name\\":\\"Cars & Coffee Seattle Shoreline\\",\\"description\\":\\"Morning meetup\\",\\"startDate\\":\\"2024-01-01T8:00 AM:00\\",\\"endDate\\":\\"2024-01-01T11:00 AM:00\\",\\"location\\":{\\"@type\\":\\"Place\\",\\"name\\":\\", \\",\\"address\\":{\\"@type\\":\\"PostalAddress\\",\\"streetAddress\\":\\"\\",\\"addressLocality\\":\\"\\",\\"addressRegion\\":\\"\\"}},\\"organizer\\":{\\"@type\\":\\"Organization\\",\\"name\\":\\"Cars & Coffee Community\\",\\"url\\":\\"https://www.carsandcoffeedirectory.com\\"},\\"offers\\":{\\"@type\\":\\"Offer\\",\\"url\\":\\"https://www.carsandcoffeedirectory.com/events/cars-coffee-seattle-shoreline\\"},\\"url\\":\\"https://www.carsandcoffeedirectory.com/events/cars-coffee-seattle-shoreline\\"}"])</script>`;
    expect(parseCarsAndCoffeeDirectoryEventPage(html, { state: 'WA' })).toMatchObject({
      name: 'Cars & Coffee Seattle Shoreline',
      state: 'WA',
      city: 'Shoreline',
      address: null,
      location_name: 'Seattle Shoreline',
      organizer_website: null,
      registration_url: null,
    });
  });

  it('uses state-card fallback metadata when event JSON-LD is incomplete', () => {
    const html = `<script>self.__next_f.push([1,"{\\"@context\\":\\"https://schema.org\\",\\"@type\\":\\"Event\\",\\"name\\":\\"Highline Autos Cars & Coffee Desert Ridge\\",\\"description\\":\\"Morning meetup\\",\\"startDate\\":\\"2024-01-01T8:00 AM:00\\",\\"endDate\\":\\"2024-01-01T11:00 AM:00\\",\\"location\\":{\\"@type\\":\\"Place\\",\\"name\\":\\", \\",\\"address\\":{\\"@type\\":\\"PostalAddress\\",\\"streetAddress\\":\\"\\",\\"addressLocality\\":\\"\\",\\"addressRegion\\":\\"\\"}},\\"url\\":\\"https://www.carsandcoffeedirectory.com/events/highline-autos-cars-coffee-desert-ridge\\"}"])</script>`;
    expect(parseCarsAndCoffeeDirectoryEventPage(html, {
      state: 'AZ',
      city: 'Phoenix',
      start_time: '07:30',
      end_time: '10:00',
      recurring_schedule: 'First Saturday',
      source_url: 'https://www.carsandcoffeedirectory.com/events/highline-autos-cars-coffee-desert-ridge',
    })).toMatchObject({
      name: 'Highline Autos Cars & Coffee Desert Ridge',
      state: 'AZ',
      city: 'Phoenix',
      start_time: '08:00',
      end_time: '11:00',
      recurring_schedule: 'First Saturday',
    });
  });

  it('scrapes a state page plus event pages', async () => {
    const stateHtml = `
      <div class="bg-gray-50 rounded-lg p-4 border border-gray-200">
        <h3 class="font-bold text-lg mb-2">Exotics at Redmond Town Center</h3>
        <p class="text-gray-600 mb-2">Redmond<!-- -->, <!-- -->WA</p>
        <p class="text-gray-600 mb-4">Saturday<!-- --> • <!-- -->8:00 AM - 10:00 AM</p>
        <a href="/events/exotics-at-redmond-town-center">View Details</a>
      </div>
      <div class="bg-gray-50 rounded-lg p-4 border border-gray-200">
        <h3 class="font-bold text-lg mb-2">Tacoma Cars &amp; Coffee</h3>
        <p class="text-gray-600 mb-2">Tacoma<!-- -->, <!-- -->WA</p>
        <p class="text-gray-600 mb-4">Saturday<!-- --> • <!-- -->8:00 AM - 10:00 AM</p>
        <a href="/events/tacoma-cars-coffee">View Details</a>
      </div>
    `;
    const eventHtml = (name, city) => `<script>self.__next_f.push([1,"{\\"@context\\":\\"https://schema.org\\",\\"@type\\":\\"Event\\",\\"name\\":\\"${name}\\",\\"description\\":\\"Monthly meetup\\",\\"startDate\\":\\"2024-01-01T8:00 AM:00\\",\\"endDate\\":\\"2024-01-01T10:00 AM:00\\",\\"location\\":{\\"@type\\":\\"Place\\",\\"name\\":\\"${city} Town Center\\",\\"address\\":{\\"@type\\":\\"PostalAddress\\",\\"streetAddress\\":\\"123 Main St\\",\\"addressLocality\\":\\"${city}\\",\\"addressRegion\\":\\"WA\\"}},\\"offers\\":{\\"@type\\":\\"Offer\\",\\"url\\":\\"https://www.carsandcoffeedirectory.com/events/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}\\"},\\"url\\":\\"https://www.carsandcoffeedirectory.com/events/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}\\",\\"recurringEvent\\":{\\"@type\\":\\"Event\\",\\"description\\":\\"Monthly meetup\\"}}"])</script>`;
    const fetchPage = async (url) => {
      if (url.endsWith('/states/WA')) return stateHtml;
      if (url.endsWith('/events/exotics-at-redmond-town-center')) return eventHtml('Exotics at Redmond Town Center', 'Redmond');
      if (url.endsWith('/events/tacoma-cars-coffee')) return eventHtml('Tacoma Cars & Coffee', 'Tacoma');
      throw new Error(`unexpected url: ${url}`);
    };

    const events = await scrapeCarsAndCoffeeDirectoryState('WA', { fetchPage });
    expect(events).toHaveLength(2);
    expect(events.map(event => event.name)).toEqual([
      'Exotics at Redmond Town Center',
      'Tacoma Cars & Coffee',
    ]);
    expect(events[0]).toMatchObject({ city: 'Redmond', recurring_schedule: 'Monthly meetup' });
  });
});

describe('scrapeState', () => {
  it('enriches listing events with detail-page fields', async () => {
    const listingHtml = `
      <article class="tribe_events type-tribe_events">
        <time datetime="2026-07-04">July 4, 2026</time>
        <a class="tribe-events-calendar-list__event-title-link" href="https://carcruisefinder.com/car-show/downtown-cruise-night/">Downtown Cruise Night</a>
        <address>123 Main St Springfield, IL, United States</address>
      </article>
    `;

    const detailHtml = `
      <h1 class="tribe-events-single-event-title">Downtown Cruise Night</h1>
      <abbr class="tribe-events-abbr tribe-events-start-datetime">July 4, 2026 @ 6:00 pm</abbr>
      <abbr class="tribe-events-abbr tribe-events-end-datetime">July 4, 2026 @ 9:00 pm</abbr>
      <span class="tribe-events-calendar-list__event-venue-title">Main Street Plaza</span>
      <address class="tribe-events-address">
        <span class="tribe-street-address">123 Main St</span><br>
        <span class="tribe-locality">Springfield</span><span>,</span>
        <abbr class="tribe-region">IL</abbr>
        <span class="tribe-postal-code">62701</span>
      </address>
      <a id="noThanksLink" href="https://www.facebook.com/events/123456789/"></a>
      <a href="https://downtowncruise.example.com"></a>
    `;

    const fetchPage = async (url) => {
      if (url.endsWith('/illinois/')) return listingHtml;
      if (url.includes('/downtown-cruise-night/')) return detailHtml;
      throw new Error(`unexpected url: ${url}`);
    };

    const events = await scrapeState('IL', { fetchPage, maxPages: 1, delayMs: 0 });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      name: 'Downtown Cruise Night',
      date: '2026-07-04',
      start_time: '18:00',
      end_time: '21:00',
      location_name: 'Main Street Plaza',
      city: 'Springfield',
      state: 'IL',
      zip: '62701',
      registration_url: 'https://www.facebook.com/events/123456789/',
      organizer_website: 'https://downtowncruise.example.com',
    });
  });

  it('fetches detail pages concurrently', async () => {
    const fetchTimes = [];
    const listingHtml = `
      <article class="tribe_events type-tribe_events">
        <time datetime="2026-07-04">July 4, 2026</time>
        <a class="tribe-events-calendar-list__event-title-link" href="https://carcruisefinder.com/car-show/one/">One</a>
      </article>
      <article class="tribe_events type-tribe_events">
        <time datetime="2026-07-05">July 5, 2026</time>
        <a class="tribe-events-calendar-list__event-title-link" href="https://carcruisefinder.com/car-show/two/">Two</a>
      </article>
    `;

    const fetchPage = async (url) => {
      if (url.endsWith('/washington/')) return listingHtml;
      fetchTimes.push(Date.now());
      await new Promise(resolve => setTimeout(resolve, 30));
      return '<h1 class="tribe-events-single-event-title">Detail</h1>';
    };

    await scrapeState('WA', { fetchPage, maxPages: 1, delayMs: 0, detailConcurrency: 2 });
    expect(fetchTimes).toHaveLength(2);
    expect(Math.abs(fetchTimes[0] - fetchTimes[1])).toBeLessThan(25);
  });
});
