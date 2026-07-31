import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as cli from '../src/cli.mjs';

const { cliParseArgs, cmdQuality } = cli;
import { writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// ── cliParseArgs ──────────────────────────────────────────────────────────

describe('cliParseArgs', () => {
  it('parses import command with file', () => {
    const result = cliParseArgs(['import', 'events.json']);
    expect(result.command).toBe('import');
    expect(result.file).toBe('events.json');
    expect(result.dryRun).toBe(false);
  });

  it('parses import command with --dry-run', () => {
    const result = cliParseArgs(['import', 'events.json', '--dry-run']);
    expect(result.command).toBe('import');
    expect(result.file).toBe('events.json');
    expect(result.dryRun).toBe(true);
  });

  it('parses quality command with file', () => {
    const result = cliParseArgs(['quality', 'events.json']);
    expect(result.command).toBe('quality');
    expect(result.file).toBe('events.json');
  });

  it('parses --states flag', () => {
    const result = cliParseArgs(['scrape', '--states', 'WA,OR,CA']);
    expect(result.command).toBe('scrape');
    expect(result.states).toEqual(['WA', 'OR', 'CA']);
  });

  it('parses --limit flag', () => {
    const result = cliParseArgs(['enrich', '--limit', '50']);
    expect(result.limit).toBe(50);
  });

  it('parses --event-id flag', () => {
    const result = cliParseArgs(['enrich', '--event-id', 'abc-123']);
    expect(result.eventId).toBe('abc-123');
  });

  it('parses --help flag', () => {
    const result = cliParseArgs(['--help']);
    expect(result.help).toBe(true);
  });

  it('returns null command when no args', () => {
    const result = cliParseArgs([]);
    expect(result.command).toBeNull();
  });

  it('defaults limit to 200', () => {
    const result = cliParseArgs(['enrich']);
    expect(result.limit).toBe(200);
  });

  it('uppercases state codes', () => {
    const result = cliParseArgs(['scrape', '--states', 'wa,or']);
    expect(result.states).toEqual(['WA', 'OR']);
  });

  it('returns null states when not specified', () => {
    const result = cliParseArgs(['scrape']);
    expect(result.states).toBeNull();
  });

  it('all commands are recognized', () => {
    for (const cmd of ['import', 'quality', 'scrape', 'enrich', 'banners', 'full']) {
      expect(cliParseArgs([cmd]).command).toBe(cmd);
    }
  });

  it('handles all flags together', () => {
    const result = cliParseArgs(['scrape', '--states', 'WA,OR', '--limit', '10', '--dry-run']);
    expect(result.command).toBe('scrape');
    expect(result.states).toEqual(['WA', 'OR']);
    expect(result.limit).toBe(10);
    expect(result.dryRun).toBe(true);
  });

  it('scrape command combines both source scrapers before deduping', async () => {
    const carCruiseFinder = await import('../src/scrapers/car-cruise-finder.mjs');
    const carsAndCoffee = await import('../src/scrapers/cars-and-coffee-directory.mjs');
    const dedupMod = await import('../src/helpers/dedup.mjs');

    vi.spyOn(carCruiseFinder, 'scrapeState').mockResolvedValue([
      { name: 'Shared Event', date: '2026-07-01', city: 'Seattle', state: 'WA' },
    ]);
    vi.spyOn(carsAndCoffee, 'scrapeCarsAndCoffeeDirectoryState').mockResolvedValue([
      { name: 'Shared Event', date: '2026-07-01', city: 'Seattle', state: 'WA' },
      { name: 'Coffee Meet', date: 'recurring', city: 'Bellevue', state: 'WA' },
    ]);
    vi.spyOn(dedupMod, 'dedup').mockImplementation(events => events.filter((event, idx, arr) =>
      idx === arr.findIndex(other => [other.name, other.date, other.city, other.state].join('|') === [event.name, event.date, event.city, event.state].join('|')),
    ));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await cli.run(['scrape', '--states', 'WA']);

    expect(carCruiseFinder.scrapeState).toHaveBeenCalledWith('WA');
    expect(carsAndCoffee.scrapeCarsAndCoffeeDirectoryState).toHaveBeenCalledWith('WA');
    expect(result.events).toHaveLength(2);
  });
});

// ── cmdQuality ────────────────────────────────────────────────────────────

describe('cmdQuality', () => {
  let tmpFile;

  beforeEach(() => {
    tmpFile = join(tmpdir(), `cli-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    vi.restoreAllMocks();
  });

  it('scores events from a JSON file', () => {
    const events = [
      { name: 'Big Show', date: '2026-06-01', city: 'Portland', state: 'OR' },
      { name: 'Small Meet' },
    ];
    writeFileSync(tmpFile, JSON.stringify(events));
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const results = cmdQuality(tmpFile);

    expect(results).toHaveLength(2);
    expect(results[0].name).toBe('Big Show');
    expect(results[0].score).toBeGreaterThan(0);
    expect(results[0].tier).toBeDefined();
    expect(results[1].name).toBe('Small Meet');

    unlinkSync(tmpFile);
  });

  it('handles events wrapped in an object', () => {
    const data = { events: [{ name: 'Wrapped Show', date: '2026-06-01' }] };
    writeFileSync(tmpFile, JSON.stringify(data));
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const results = cmdQuality(tmpFile);

    expect(results).toHaveLength(1);
    expect(results[0].name).toBe('Wrapped Show');

    unlinkSync(tmpFile);
  });

  it('returns empty array when no file provided', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const results = cmdQuality(null);
    expect(results).toEqual([]);
  });

  it('reports average score in summary line', () => {
    const events = [
      { name: 'Show A', date: '2026-06-01', city: 'Portland', state: 'OR' },
      { name: 'Show B', date: '2026-07-01', city: 'Seattle', state: 'WA' },
    ];
    writeFileSync(tmpFile, JSON.stringify(events));

    const logs = [];
    vi.spyOn(console, 'log').mockImplementation(msg => logs.push(msg));

    cmdQuality(tmpFile);

    const summaryLine = logs.find(l => l.includes('average score'));
    expect(summaryLine).toContain('2 events');

    unlinkSync(tmpFile);
  });

  it('identifies high-quality events as good tier', () => {
    const events = [
      {
        name: 'Full Event', date: '2026-06-01', city: 'Portland', state: 'OR',
        address: '123 Main', zip: '97201', start_time: '09:00',
        description: 'A great car show with hundreds of classic vehicles and food trucks for the whole family.',
        banner_url: 'https://example.com/banner.jpg',
        organizer_website: 'https://example.com',
        contact_email: 'info@example.com', event_type: 'car_show',
      },
    ];
    writeFileSync(tmpFile, JSON.stringify(events));
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const results = cmdQuality(tmpFile);

    expect(results[0].tier).toBe('good');
    expect(results[0].score).toBe(100);

    unlinkSync(tmpFile);
  });

  it('lists issues for incomplete events', () => {
    const events = [{ name: 'Bare Minimum' }];
    writeFileSync(tmpFile, JSON.stringify(events));
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const results = cmdQuality(tmpFile);

    expect(results[0].issues.length).toBeGreaterThan(0);
    expect(results[0].issues).toContain('No date');

    unlinkSync(tmpFile);
  });
});
