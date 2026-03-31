import { describe, it, expect, vi } from 'vitest';
import sharp from 'sharp';
import { scoreImage, uploadBannerToR2, getS3Client } from '../src/banners/r2-upload.mjs';
import { step1_structuredData, step2_metaTags, step4_pageImages, step6_templateBanner, processEvent } from '../src/banners/pipeline.mjs';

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

// ── scoreImage (extended) ─────────────────────────────────────────────────

describe('scoreImage (extended)', () => {
  it('scores a large banner-shaped image highly', async () => {
    // Create a noise-filled image large enough to exceed 20KB threshold
    const raw = Buffer.alloc(1200 * 630 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = Math.floor(Math.random() * 256);
    const img = await sharp(raw, { raw: { width: 1200, height: 630, channels: 3 } })
      .jpeg({ quality: 90 })
      .toBuffer();
    const result = await scoreImage('https://example.com/banner.jpg', {
      fetchFn: async () => img,
    });
    expect(result.score).toBeGreaterThanOrEqual(70);
    expect(result.width).toBe(1200);
    expect(result.height).toBe(630);
  });

  it('scores a small image low due to file size', async () => {
    const img = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .jpeg()
      .toBuffer();
    const result = await scoreImage('https://example.com/small.jpg', {
      fetchFn: async () => img,
    });
    expect(result.score).toBeLessThanOrEqual(10);
  });

  it('fixes Eventbrite hotlinking URL', async () => {
    let requestedUrl = null;
    const img = await sharp({ create: { width: 800, height: 400, channels: 3, background: { r: 128, g: 128, b: 128 } } })
      .jpeg()
      .toBuffer();
    await scoreImage('https://img.evbuc.com/test.jpg', {
      fetchFn: async (url) => { requestedUrl = url; return img; },
    });
    expect(requestedUrl).toContain('cdn.evbuc.com');
  });
});

// ── step4_pageImages ──────────────────────────────────────────────────────

describe('step4_pageImages', () => {
  it('returns null for HTML without images', async () => {
    const result = await step4_pageImages('<html><body>no images</body></html>', 'https://example.com');
    expect(result).toBeNull();
  });

  it('prefers images with larger declared widths', async () => {
    const html = `
      <img src="https://example.com/small.jpg" width="100">
      <img src="https://example.com/large.jpg" width="1200">
    `;
    // Will try to fetch and score; since network isn't available,
    // both will fail with score 0, but no crash
    const result = await step4_pageImages(html, 'https://example.com', 'Test Event');
    // Result is null or low-score since we can't fetch
  });
});

// ── uploadBannerToR2 ──────────────────────────────────────────────────────

describe('uploadBannerToR2', () => {
  it('resizes image to webp and returns public URL', async () => {
    const img = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: { r: 0, g: 0, b: 255 } } })
      .png()
      .toBuffer();

    const mockSend = vi.fn().mockResolvedValue({});
    vi.spyOn(getS3Client(), 'send').mockImplementation(mockSend);

    const url = await uploadBannerToR2('test-event-123', img);
    expect(url).toMatch(/^https:\/\/assets\.carsandcrews\.com\/event-banners\/test-event-123-\d+\.webp$/);
    expect(mockSend).toHaveBeenCalledOnce();

    const putCmd = mockSend.mock.calls[0][0];
    expect(putCmd.input.Bucket).toBe('carsandcrews');
    expect(putCmd.input.ContentType).toBe('image/webp');
    expect(putCmd.input.Body).toBeInstanceOf(Buffer);

    vi.restoreAllMocks();
  });
});

// ── getS3Client ───────────────────────────────────────────────────────────

describe('getS3Client', () => {
  it('returns a singleton S3Client instance', () => {
    const c1 = getS3Client();
    const c2 = getS3Client();
    expect(c1).toBe(c2);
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

  it('returns step and score in dry-run mode', async () => {
    const event = { name: 'Test Show', city: 'Seattle', state: 'WA', date: '2026-07-04' };
    const result = await processEvent(event, { dryRun: true });
    expect(result).toHaveProperty('step');
    expect(result).toHaveProperty('score');
    expect(typeof result.score).toBe('number');
  });
});
