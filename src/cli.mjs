#!/usr/bin/env node
/**
 * CarsAndCrews Pipeline CLI.
 *
 * Commands:
 *   import <file.json> [--dry-run]   Import events from JSON file to Supabase
 *   quality <file.json>              Show quality scores without importing
 *   scrape [--states WA,OR] [--dry-run]  Scrape events from CarCruiseFinder + CarsAndCoffeeDirectory
 *   enrich [--limit N] [--event-id UUID] [--dry-run]  Enrich events
 *   banners [--limit N] [--event-id UUID] [--dry-run]  Find/generate banners
 *   full [--states WA,OR] [--dry-run]    Run all pipeline steps
 */
import { parseArgs as nodeParseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import './config.mjs';
import { calcQualityScore } from './helpers/quality.mjs';

const COMMANDS = ['import', 'quality', 'scrape', 'enrich', 'banners', 'full'];

export function cliParseArgs(argv = process.argv.slice(2)) {
  const { positionals, values } = nodeParseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean', default: false },
      states: { type: 'string' },
      limit: { type: 'string', default: '200' },
      'event-id': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  const command = positionals[0] || null;
  const file = positionals[1] || null;

  return {
    command,
    file,
    dryRun: values['dry-run'],
    states: values.states ? values.states.split(',').map(s => s.trim().toUpperCase()) : null,
    limit: parseInt(values.limit, 10),
    eventId: values['event-id'] || null,
    help: values.help,
  };
}

function readEvents(filePath) {
  const raw = JSON.parse(readFileSync(filePath, 'utf-8'));
  return Array.isArray(raw) ? raw : raw.shows || raw.events || [];
}

function showUsage() {
  console.log(`CarsAndCrews Pipeline CLI

Commands:
  import <file.json> [--dry-run]   Import events from JSON file
  quality <file.json>              Show quality scores without importing
  scrape                           Scrape events from CarCruiseFinder + CarsAndCoffeeDirectory
  enrich                           Enrich events with missing data
  banners                          Find/generate banner images
  full                             Run all pipeline steps

Flags:
  --dry-run            Preview without writing to DB
  --states WA,OR,CA    Filter to specific states (scrape/full)
  --limit N            Limit events to process (default: 200)
  --event-id UUID      Process a single event

Examples:
  node src/cli.mjs import events.json
  node src/cli.mjs import events.json --dry-run
  node src/cli.mjs quality events.json
  node src/cli.mjs scrape --states WA,OR`);
}

// ── Command: import ───────────────────────────────────────────────────────

async function cmdImport(file, dryRun) {
  if (!file) {
    console.error('Error: import requires a file argument');
    console.error('Usage: node src/cli.mjs import <file.json> [--dry-run]');
    process.exitCode = 1;
    return;
  }
  const { importEvents } = await import('./import.mjs');
  return importEvents(file, { dryRun });
}

// ── Command: quality ──────────────────────────────────────────────────────

export function cmdQuality(file) {
  if (!file) {
    console.error('Error: quality requires a file argument');
    console.error('Usage: node src/cli.mjs quality <file.json>');
    process.exitCode = 1;
    return [];
  }
  const events = readEvents(file);
  const results = [];

  for (const ev of events) {
    const { score, tier, issues } = calcQualityScore(ev);
    results.push({ name: ev.name || '(unnamed)', score, tier, issues });
    console.log(`${score.toString().padStart(3)}  ${tier.padEnd(4)}  ${ev.name || '(unnamed)'}`);
    if (issues.length) {
      console.log(`          ${issues.join(', ')}`);
    }
  }

  const avg = events.length
    ? Math.round(results.reduce((s, r) => s + r.score, 0) / results.length)
    : 0;
  console.log(`\n${events.length} events, average score: ${avg}`);
  return results;
}

// ── Command: scrape ───────────────────────────────────────────────────────

async function cmdScrape(flags) {
  const { writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { scrapeState, isValidEvent, ALL_STATES } = await import('./scrapers/car-cruise-finder.mjs');
  const { scrapeCarsAndCoffeeDirectoryState } = await import('./scrapers/cars-and-coffee-directory.mjs');
  const { dedup, collapseRecurringSeries } = await import('./helpers/dedup.mjs');

  const states = flags.states || ALL_STATES;
  const today = new Date().toISOString().split('T')[0];
  console.log(`Scraping ${states.length} states${flags.dryRun ? ' [dry-run]' : ''}...`);

  const allEvents = [];
  for (const stateCode of states) {
    console.log(`  ${stateCode}...`);
    try {
      const carCruiseFinderEvents = await scrapeState(stateCode);
      const carsAndCoffeeEvents = await scrapeCarsAndCoffeeDirectoryState(stateCode);
      allEvents.push(...carCruiseFinderEvents, ...carsAndCoffeeEvents);
      console.log(`  ${stateCode}: ${carCruiseFinderEvents.length} CarCruiseFinder + ${carsAndCoffeeEvents.length} CarsAndCoffeeDirectory`);
    } catch (e) {
      console.error(`  ${stateCode} error: ${e.message}`);
    }
  }

  const filtered = allEvents.filter(ev => isValidEvent(ev, today));
  const deduped = dedup(filtered);
  const seriesCollapsed = collapseRecurringSeries(deduped, today);
  console.log(`Collected: ${allEvents.length} raw, ${filtered.length} valid, ${deduped.length} unique, ${seriesCollapsed.length} after recurring-series collapse`);

  const outFile = join(process.cwd(), `scraped-events-${today}.json`);
  writeFileSync(outFile, JSON.stringify(seriesCollapsed, null, 2));
  console.log(`Written to ${outFile}`);

  return { events: seriesCollapsed, file: outFile };
}

// ── Command: enrich ───────────────────────────────────────────────────────

async function cmdEnrich(flags) {
  const { runEnrichPipeline } = await import('./enrichment/pipeline.mjs');
  return runEnrichPipeline({ dryRun: flags.dryRun, eventId: flags.eventId, limit: flags.limit });
}

// ── Command: banners ──────────────────────────────────────────────────────

async function cmdBanners(flags) {
  const { runBannerPipeline } = await import('./banners/pipeline.mjs');
  return runBannerPipeline({ dryRun: flags.dryRun, eventId: flags.eventId, limit: flags.limit });
}

// ── Command: full ─────────────────────────────────────────────────────────

async function cmdFull(flags) {
  console.log('Running full pipeline...\n');

  console.log('=== SCRAPE ===');
  const { file } = await cmdScrape(flags);

  console.log('\n=== IMPORT ===');
  await cmdImport(file, flags.dryRun);

  console.log('\n=== ENRICH ===');
  await cmdEnrich(flags);

  console.log('\n=== BANNERS ===');
  await cmdBanners(flags);

  console.log('\nFull pipeline complete.');
}

// ── Main ──────────────────────────────────────────────────────────────────

export async function run(argv) {
  const flags = cliParseArgs(argv);

  if (flags.help || !flags.command) {
    showUsage();
    if (!flags.command && !flags.help) process.exitCode = 1;
    return;
  }

  if (!COMMANDS.includes(flags.command)) {
    console.error(`Unknown command: ${flags.command}`);
    showUsage();
    process.exitCode = 1;
    return;
  }

  switch (flags.command) {
    case 'import':
      return cmdImport(flags.file, flags.dryRun);
    case 'quality':
      return cmdQuality(flags.file);
    case 'scrape':
      return cmdScrape(flags);
    case 'enrich':
      return cmdEnrich(flags);
    case 'banners':
      return cmdBanners(flags);
    case 'full':
      return cmdFull(flags);
  }
}

// Run if called directly
const isMain = process.argv[1]?.endsWith('cli.mjs');
if (isMain) {
  run().catch(e => { console.error('Fatal:', e.message); process.exit(1); });
}
