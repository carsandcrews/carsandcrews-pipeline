/**
 * CarCruiseFinder.com HTML parser.
 * Extracts event listings from carcruisefinder.com listing pages.
 */

// ── All 50 US States ───────────────────────────────────────────────────────

export const ALL_STATES = [
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA',
  'HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
  'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
  'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC',
  'SD','TN','TX','UT','VT','VA','WA','WV','WI','WY',
];

export const STATE_SLUG = {
  AL: 'alabama', AK: 'alaska', AZ: 'arizona', AR: 'arkansas', CA: 'california',
  CO: 'colorado', CT: 'connecticut', DE: 'delaware', FL: 'florida', GA: 'georgia',
  HI: 'hawaii', ID: 'idaho', IL: 'illinois', IN: 'indiana', IA: 'iowa',
  KS: 'kansas', KY: 'kentucky', LA: 'louisiana', ME: 'maine', MD: 'maryland',
  MA: 'massachusetts', MI: 'michigan', MN: 'minnesota', MS: 'mississippi', MO: 'missouri',
  MT: 'montana', NE: 'nebraska', NV: 'nevada', NH: 'new-hampshire', NJ: 'new-jersey',
  NM: 'new-mexico', NY: 'new-york', NC: 'north-carolina', ND: 'north-dakota', OH: 'ohio',
  OK: 'oklahoma', OR: 'oregon', PA: 'pennsylvania', RI: 'rhode-island', SC: 'south-carolina',
  SD: 'south-dakota', TN: 'tennessee', TX: 'texas', UT: 'utah', VT: 'vermont',
  VA: 'virginia', WA: 'washington', WV: 'west-virginia', WI: 'wisconsin', WY: 'wyoming',
};

export const STATE_FULL = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
  MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

// ── HTML Entity Decoding ───────────────────────────────────────────────────

export function decodeHtmlEntities(str) {
  if (str == null) return null;
  if (str === '') return '';
  return str
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#8211;/g, '\u2013')
    .replace(/&#8212;/g, '\u2014')
    .replace(/&#038;/g, '&')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

// ── Date Parsing ───────────────────────────────────────────────────────────

const MONTH_MAP = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function pad(n) { return String(n).padStart(2, '0'); }

function stripNonContentHtml(html) {
  return (html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ');
}

function normalizeAddressText(text) {
  return decodeHtmlEntities(text || '')
    .replace(/<br\s*\/?>/gi, ', ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\+\s*google\s*map/gi, '')
    .replace(/\b(?:United States|USA|US)\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/,{2,}/g, ',')
    .replace(/^,|,$/g, '')
    .trim();
}

function normalizeTextBlock(text) {
  return decodeHtmlEntities(text || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GENERIC_DESCRIPTION_PATTERNS = [
  /get full details for .*carcruisefinder\.com/i,
  /we'?ll send you weekly updates about events in your area/i,
  /you can find registration\/show info at the link below/i,
  /find more car shows on carcruisefinder\.com/i,
];

function cleanDescription(text) {
  return decodeHtmlEntities(text || '')
    .replace(/^CarCruiseFinder\.com does not sell tickets or collect payments for this event\.\s*/i, '')
    .replace(/^Get full details for .*?carcruisefinder\.com\.?\s*/i, '')
    .trim();
}

function isGenericDescription(text) {
  const cleaned = cleanDescription(text);
  return !cleaned || GENERIC_DESCRIPTION_PATTERNS.some(pattern => pattern.test(cleaned));
}

function extractBodyDescription(html) {
  const eventSection = (html || '').match(/<div id="tribe-events-content"[\s\S]*?(?:<div id="tribe-events-footer"|<footer\b|<section id="comments"|$)/i)?.[0]
    || html
    || '';
  const paragraphs = [];

  for (const match of eventSection.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const text = cleanDescription(normalizeTextBlock(match[1]));
    if (!text || text.length < 50) continue;
    if (/^(?:«\s*)?back to listings$/i.test(text)) continue;
    if (/^this event has passed\.?$/i.test(text)) continue;
    if (/^(?:date|time|cost|venue|organizer|phone|email|website):/i.test(text)) continue;
    if (isGenericDescription(text)) continue;
    if (!paragraphs.includes(text)) paragraphs.push(text);
    if (paragraphs.join(' ').length >= 500) break;
  }

  if (paragraphs.length === 0) return null;
  return paragraphs.join(' ').substring(0, 2000);
}

function parseLooseAddress(raw) {
  const normalized = normalizeAddressText(raw);
  if (!normalized) return {};

  const match = normalized.match(/^(.*?)(?:,\s*)?([A-Za-z .'-]+),\s*([A-Z]{2})(?:\s+(\d{5}(?:-\d{4})?))?$/i);
  if (!match) return {};

  const [, leading, city, stateCode, zip] = match;
  const prefix = (leading || '').trim().replace(/,$/, '');
  const hasStreet = /^\d/.test(prefix) || /\b(?:suite|ste|unit|building|bldg|lot|hwy|highway|road|rd|street|st|avenue|ave|boulevard|blvd|drive|dr|lane|ln|way|parkway|pkwy|circle|cir|court|ct|place|pl|terrace|ter)\b/i.test(prefix);

  return {
    address: hasStreet ? prefix : null,
    city: city?.trim() || null,
    state: stateCode?.toUpperCase() || null,
    zip: zip || null,
  };
}

async function mapConcurrent(items, limit, worker) {
  const results = [];
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  }

  const workerCount = Math.max(1, Math.min(limit || 1, items.length || 1));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results.filter(Boolean);
}

export function parseDate(str) {
  if (!str) return null;
  str = str.trim().replace(/\s+/g, ' ');

  // ISO: 2026-06-15
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);

  // "Month DD, YYYY" or "Mon DD, YYYY" — also handles "Day, Month DD, YYYY"
  const m1 = str.match(
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/i,
  );
  if (m1) {
    const mon = MONTH_MAP[m1[1].toLowerCase()];
    if (mon) return `${m1[3]}-${pad(mon)}-${pad(parseInt(m1[2]))}`;
  }

  // "DD Month YYYY"
  const m2 = str.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/i,
  );
  if (m2) {
    const mon = MONTH_MAP[m2[2].toLowerCase()];
    if (mon) return `${m2[3]}-${pad(mon)}-${pad(parseInt(m2[1]))}`;
  }

  // MM/DD/YYYY
  const m3 = str.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/);
  if (m3) return `${m3[3]}-${pad(parseInt(m3[1]))}-${pad(parseInt(m3[2]))}`;

  return null;
}

// ── Event Validation ───────────────────────────────────────────────────────

const BAD_KEYWORDS = /\b(dog show|rc show|bicycle show|boat show|air show|gun show|home show|craft show|art show|quilt show|flower show|garden show|livestock show|horse show|cancelled|canceled)\b/i;
const PAGE_TITLE_PATTERNS = /^(welcome to|browse|search|home page|car shows? in|car shows &|car shows and cruise|results for|\d+ car shows)/i;

export function isValidEvent(ev, today) {
  if (!ev.name || ev.name.length < 5) return false;
  if (!ev.date) return false;
  if (today && ev.date < today) return false;
  if (BAD_KEYWORDS.test(ev.name)) return false;
  if (PAGE_TITLE_PATTERNS.test(ev.name)) return false;
  return true;
}

// ── Event Factory ──────────────────────────────────────────────────────────

export function makeEvent(overrides) {
  return {
    name: null, date: null, end_date: null, city: null, state: null,
    zip: null, address: null, location_name: null, description: null,
    event_type: 'car_show', source_url: null, organizer_name: null,
    organizer_website: null, registration_fee: null, admission_fee_text: null,
    ...overrides,
  };
}

// ── Event Type Classification ──────────────────────────────────────────────

const EVENT_TYPE_PATTERNS = [
  [/\bcars?\s*(?:&|and)\s*coffee\b/i, 'cars_and_coffee'],
  [/\bcruise[\s-]?in\b/i, 'cruise_in'],
  [/\bcruise\b|\bcruisin/i, 'cruise'],
  [/\bswap\s*meet\b/i, 'swap_meet'],
  [/\btrack\s*day\b|\bautocross\b|\bdrag\s*race\b/i, 'track_day'],
  [/\bauction\b/i, 'auction'],
  [/\bworkshop\b|\btech\s*session\b/i, 'workshop'],
  [/\bmeet\s*(?:up|&\s*greet)\b/i, 'meetup'],
];

export function classifyEventType(name) {
  if (!name) return 'car_show';
  for (const [pattern, type] of EVENT_TYPE_PATTERNS) {
    if (pattern.test(name)) return type;
  }
  return 'car_show';
}

export function parseDetailDateTime(text) {
  if (!text) return { date: null, time: null };
  const date = parseDate(text);
  const timeMatch = text.match(/\b(\d{1,2}):(\d{2})\s*(AM|PM)\b/i);

  let time = null;
  if (timeMatch) {
    let hour = parseInt(timeMatch[1], 10);
    const minute = timeMatch[2];
    const meridiem = timeMatch[3].toUpperCase();
    if (meridiem === 'PM' && hour < 12) hour += 12;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    time = `${pad(hour)}:${minute}`;
  }

  return { date, time };
}

export function parseEventDetailPage(html, fallbackEvent = {}) {
  const contentHtml = stripNonContentHtml(html);
  const updates = {};
  const firstMatch = regex => contentHtml.match(regex)?.[1] || null;

  const title = contentHtml.match(/<h1[^>]*tribe-events-single-event-title[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  if (title) updates.name = decodeHtmlEntities(title.replace(/<[^>]+>/g, '').trim());

  const startText = contentHtml.match(/tribe-events-start-datetime[^>]*>\s*([^<]+?)\s*<\/abbr>/i)?.[1]
    || contentHtml.match(/tribe-event-date-start[^>]*>\s*([^<]+?)\s*<\/span>/i)?.[1];
  const endText = contentHtml.match(/tribe-events-end-datetime[^>]*>\s*([^<]+?)\s*<\/abbr>/i)?.[1]
    || contentHtml.match(/tribe-event-date-end[^>]*>\s*([^<]+?)\s*<\/span>/i)?.[1];

  const start = parseDetailDateTime(decodeHtmlEntities(startText || ''));
  const end = parseDetailDateTime(decodeHtmlEntities(endText || ''));
  const effectiveStartDate = start.date || fallbackEvent.date || null;
  if (start.date) updates.date = start.date;
  if (start.time) updates.start_time = start.time;
  if (end.date && end.date !== effectiveStartDate && (!effectiveStartDate || end.date >= effectiveStartDate)) {
    updates.end_date = end.date;
  }
  if (end.time) updates.end_time = end.time;

  const venue = contentHtml.match(/tribe-events-calendar-list__event-venue-title[^>]*>\s*([\s\S]*?)\s*<\/span>/i)
    || contentHtml.match(/tribe-venue[^>]*>\s*([\s\S]*?)\s*<\//i);
  if (venue?.[1]) updates.location_name = decodeHtmlEntities(venue[1].replace(/<[^>]+>/g, '').trim());

  const addressBlock = contentHtml.match(/<address[^>]*class="[^"]*tribe-events-address[^"]*"[^>]*>([\s\S]*?)<\/address>/i)
    || contentHtml.match(/<address[^>]*>([\s\S]*?)<\/address>/i);
  if (addressBlock?.[1]) {
    const block = addressBlock[1];
    const street = decodeHtmlEntities(block.match(/tribe-street-address[^>]*>\s*([\s\S]*?)\s*<\//i)?.[1]?.replace(/<[^>]+>/g, '').trim() || '');
    const city = decodeHtmlEntities(block.match(/tribe-locality[^>]*>\s*([\s\S]*?)\s*<\//i)?.[1]?.replace(/<[^>]+>/g, '').trim() || '');
    const stateCode = block.match(/tribe-region[^>]*>\s*([A-Z]{2})\s*<\//i)?.[1];
    const zip = block.match(/tribe-postal-code[^>]*>\s*(\d{5}(?:-\d{4})?)\s*<\//i)?.[1];

    if (street) updates.address = street;
    if (city) updates.city = city;
    if (stateCode) updates.state = stateCode.toUpperCase();
    if (zip) updates.zip = zip;

    if (!street || !city || !stateCode) {
      const parsed = parseLooseAddress(block);
      if (!updates.address && parsed.address) updates.address = parsed.address;
      if (!updates.city && parsed.city) updates.city = parsed.city;
      if (!updates.state && parsed.state) updates.state = parsed.state;
      if (!updates.zip && parsed.zip) updates.zip = parsed.zip;
    }
  }

  const anchorUrls = [...new Set([...contentHtml.matchAll(/<a[^>]+href="(https?:\/\/[^"#]+)"/gi)].map(match => match[1]))];
  const externalUrls = anchorUrls.filter(url => !/carcruisefinder\.com/i.test(url));
  const isNoiseUrl = url => /gmpg\.org\/xfn|googletagmanager\.com|google-analytics\.com|googlesyndication\.com|pagead2\.googlesyndication\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|google\.com\/maps|shortpixel\.ai|schema\.org|w3\.org|gravatar\.com|facebook\.com\/sharer|facebook\.com\/carcruisefinder|instagram\.com\/carcruisefinder|twitter\.com\/carcruisefinder|x\.com\/carcruisefinder|creator-spring\.com/i.test(url);
  const contactEmail = decodeHtmlEntities(firstMatch(/href="mailto:([^"?#]+)[^">]*"/i) || firstMatch(/(?:email|contact)[:\s]+([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/i));
  const contactPhone = decodeHtmlEntities(
    firstMatch(/href="tel:([^"?#]+)[^">]*"/i)
    || firstMatch(/(?:phone|call|text)[:\s]+([2-9]\d{2}[\s.-]*[2-9]\d{2}[\s.-]*\d{4})\b/i),
  )?.replace(/^1(?=\d{10}$)/, '');

  if (contactEmail) updates.contact_email = contactEmail;
  if (contactPhone) updates.contact_phone = contactPhone.replace(/\s+/g, ' ').trim();

  const registrationUrl = contentHtml.match(/id="noThanksLink"[^>]*href="([^"]+)"/i)?.[1]
    || externalUrls.find(url => /facebook\.com\/events|eventbrite\.com|forms\.gle|google\.com\/forms|jotform\.com|motorsportreg\.com/i.test(url));
  if (registrationUrl) updates.registration_url = registrationUrl;

  const organizerWebsite = externalUrls.find(url =>
    !/facebook\.com\/events|eventbrite\.com|forms\.gle|google\.com\/forms|jotform\.com|motorsportreg\.com/i.test(url)
    && !isNoiseUrl(url),
  );
  if (organizerWebsite) updates.organizer_website = organizerWebsite;

  const descMatch = contentHtml.match(/<meta[^>]*(?:property|name)="description"[^>]*content="([^"]+)"/i)
    || contentHtml.match(/<meta[^>]*content="([^"]+)"[^>]*(?:property|name)="description"/i)
    || contentHtml.match(/<meta[^>]*(?:property|name)="og:description"[^>]*content="([^"]+)"/i)
    || contentHtml.match(/<meta[^>]*content="([^"]+)"[^>]*(?:property|name)="og:description"/i);
  const description = cleanDescription(descMatch?.[1] || '');
  if (description && !isGenericDescription(description)) {
    updates.description = description;
  } else {
    const bodyDescription = extractBodyDescription(contentHtml);
    if (bodyDescription) updates.description = bodyDescription;
  }

  return Object.fromEntries(Object.entries(updates).filter(([, v]) => v != null && v !== ''));
}

// ── Street Suffixes (for city extraction) ──────────────────────────────────

const STREET_SUFFIXES = /^(st|street|ave|avenue|blvd|boulevard|dr|drive|rd|road|ln|lane|way|ct|court|pl|place|cir|circle|ter|terrace|hwy|highway|pkwy|parkway)$/i;

// ── HTML Page Parser ───────────────────────────────────────────────────────

export function parseCarCruiseFinderPage(html, stateCode) {
  const events = [];
  const articleRx = /<article[^>]*tribe_events[^>]*>([\s\S]*?)<\/article>/gi;

  for (const artMatch of html.matchAll(articleRx)) {
    const art = artMatch[1];

    // Date from <time datetime="YYYY-MM-DD">
    const allDates = [...art.matchAll(/datetime="(\d{4}-\d{2}-\d{2})"/g)];
    if (allDates.length === 0) continue;
    const date = allDates[0][1];

    // End date: second datetime if different from start
    let end_date = null;
    if (allDates.length >= 2 && allDates[1][1] !== date) {
      end_date = allDates[1][1];
    }

    // Event title from the title link
    const titleMatch = art.match(
      /class="tribe-events-calendar-list__event-title-link[^"]*"[^>]*>\s*([\s\S]*?)\s*<\/a>/i,
    );
    if (!titleMatch) continue;
    const name = decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '').trim());
    if (!name || name.length < 3) continue;

    // Source URL
    const linkMatch = art.match(/href="(https?:\/\/carcruisefinder\.com\/car-show\/[^"]+)"/i);
    const source_url = linkMatch
      ? linkMatch[1]
      : `https://carcruisefinder.com/car-shows/category/${STATE_SLUG[stateCode]}/`;

    // Venue name
    const venueMatch = art.match(
      /class="tribe-events-calendar-list__event-venue-title"[^>]*>\s*([\s\S]*?)\s*<\/span>/i,
    );
    const location_name = venueMatch
      ? decodeHtmlEntities(venueMatch[1].replace(/<[^>]+>/g, '').trim())
      : null;

    // City/State/Address from <address> block
    const addrBlock = art.match(/<address[^>]*>([\s\S]*?)<\/address>/i);
    let city = null, state = stateCode, address = null;

    if (addrBlock) {
      const addrText = addrBlock[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const cityStateMatch = addrText.match(/(.+?)\s*,\s*([A-Z]{2})\s*,?\s*(?:United States|US|USA)/i);
      if (cityStateMatch) {
        const beforeState = cityStateMatch[1].trim();
        state = cityStateMatch[2].toUpperCase();

        // Split into words and separate street address from city
        const parts = beforeState.split(/\s+/);
        if (/^\d/.test(parts[0]) && parts.length > 1) {
          // Starts with a number — likely has a street address prefix
          const suffixIdx = parts.findIndex(
            (p, i) => i > 0 && STREET_SUFFIXES.test(p),
          );
          if (suffixIdx >= 0 && suffixIdx < parts.length - 1) {
            city = parts.slice(suffixIdx + 1).join(' ');
            address = parts.slice(0, suffixIdx + 1).join(' ');
          } else {
            city = parts[parts.length - 1];
          }
        } else {
          city = beforeState;
        }
      }
    }

    const event_type = classifyEventType(name);
    events.push(makeEvent({ name, date, end_date, city, state, address, location_name, source_url, event_type }));
  }

  return events;
}

// ── Scrape a State ─────────────────────────────────────────────────────────

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

export async function scrapeState(stateCode, { fetchPage, maxPages = 15, delayMs = 500, detailConcurrency = 6 } = {}) {
  const slug = STATE_SLUG[stateCode];
  if (!slug) throw new Error(`Unknown state: ${stateCode}`);
  const baseUrl = `https://carcruisefinder.com/car-shows/category/${slug}/`;

  const fetchFn = fetchPage || (await import('../helpers/supabase.mjs')).fetchUrl;
  const events = [];
  let page = 1;

  while (page <= maxPages) {
    const url = page === 1 ? baseUrl : `${baseUrl}page/${page}/`;
    let html;
    try { html = await fetchFn(url); } catch { break; }
    if (!html || !html.includes('tribe_events')) break;

    const pageEvents = parseCarCruiseFinderPage(html, stateCode);
    if (pageEvents.length === 0) break;

    const enrichedEvents = await mapConcurrent(pageEvents, detailConcurrency, async event => {
      if (event.source_url && /\/car-show\//i.test(event.source_url)) {
        try {
          const detailHtml = await fetchFn(event.source_url);
          Object.assign(event, parseEventDetailPage(detailHtml, event));
        } catch { /* fall back to list-page-only data */ }
      }
      return event;
    });

    events.push(...enrichedEvents);

    if (!html.includes(`page/${page + 1}/`) && !html.includes('tribe-events-nav-next')) break;
    page++;
    if (delayMs > 0) await sleep(delayMs);
  }

  return events;
}
