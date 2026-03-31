import { describe, it, expect, vi } from 'vitest';
import { scoreImage } from '../src/banners/r2-upload.mjs';
import { step1_structuredData, step2_metaTags, step6_templateBanner, processEvent } from '../src/banners/pipeline.mjs';

// ── scoreImage ─────────────────────────────────────────────────────────────

describe('scoreImage', () => {
  it('returns score 0 for null url', async () => {
    const result = await scoreImage(null);
    expect(result.score).toBe(0);
  });

  it('returns score 0 for fetch error', async () => {
    const result = await scoreImage('https://doesnotexist.invalid/img.jpg', {
      fetchFn: async () => { throw new Error('network'); },
    });
    expect(result.score).toBe(0);
    expect(result.reason).toBe('network');
  });

  it('returns low score for tiny images', async () => {
    const tinyBuf = Buffer.alloc(100);
    const result = await scoreImage('https://example.com/tiny.jpg', {
      fetchFn: async () => tinyBuf,
    });
    expect(result.score).toBe(5);
    expect(result.reason).toContain('too small');
  });
});

// ── step1_structuredData ───────────────────────────────────────────────────

describe('step1_structuredData', () => {
  it('returns null for HTML without JSON-LD', async () => {
    const result = await step1_structuredData('<html><body>hello</body></html>');
    expect(result).toBeNull();
  });

  it('returns null for JSON-LD without Event type', async () => {
    const html = '<script type="application/ld+json">{"@type":"Organization","image":"https://example.com/logo.png"}</script>';
    const result = await step1_structuredData(html);
    expect(result).toBeNull();
  });
});

// ── step2_metaTags ─────────────────────────────────────────────────────────

describe('step2_metaTags', () => {
  it('returns null for HTML without meta images', async () => {
    const result = await step2_metaTags('<html><body>hello</body></html>');
    expect(result).toBeNull();
  });
});

// ── step6_templateBanner ───────────────────────────────────────────────────

describe('step6_templateBanner', () => {
  it('generates a template banner', async () => {
    const result = await step6_templateBanner({
      name: 'Test Car Show',
      city: 'Portland',
      state: 'OR',
      event_type: 'car_show',
      date: '2026-06-15',
    });
    expect(result.score).toBe(50);
    expect(result.source).toBe('template');
    expect(result.buf).toBeInstanceOf(Buffer);
    expect(result.buf.length).toBeGreaterThan(0);
  });

  it('handles missing fields gracefully', async () => {
    const result = await step6_templateBanner({ name: 'Minimal' });
    expect(result.score).toBe(50);
    expect(result.buf).toBeInstanceOf(Buffer);
  });
});

// ── processEvent ───────────────────────────────────────────────────────────

describe('processEvent', () => {
  it('falls back to template for event without source_url', async () => {
    const event = { name: 'Local Meet', city: 'Portland', state: 'OR' };
    const result = await processEvent(event, { dryRun: true });
    expect(result.step).toBe('template');
    expect(result.score).toBe(50);
  });
});
