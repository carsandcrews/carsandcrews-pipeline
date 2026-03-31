/**
 * R2 upload helper — resize to webp and upload to Cloudflare R2.
 */
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { config } from '../config.mjs';

let s3Client = null;

export function getS3Client() {
  if (s3Client) return s3Client;
  s3Client = new S3Client({
    region: 'auto',
    endpoint: `https://${config.r2.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: config.r2.accessKeyId,
      secretAccessKey: config.r2.secretAccessKey,
    },
  });
  return s3Client;
}

/**
 * Process and upload an image buffer to R2.
 * Returns the public URL of the uploaded image.
 */
export async function uploadBannerToR2(eventId, imgBuf) {
  const webp = await sharp(imgBuf)
    .resize({ width: 1200, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();

  const key = `event-banners/${eventId}-${Date.now()}.webp`;
  const s3 = getS3Client();

  await s3.send(new PutObjectCommand({
    Bucket: config.r2.bucket,
    Key: key,
    Body: webp,
    ContentType: 'image/webp',
  }));

  return `${config.r2.publicUrl}/${key}`;
}

/**
 * Score an image by downloading and analyzing its dimensions/size.
 */
export async function scoreImage(url, { fetchFn } = {}) {
  if (!url) return { url, score: 0, reason: 'no url' };

  const fetchUrl = fetchFn || (await import('../helpers/supabase.mjs')).fetchUrl;

  // Fix Eventbrite hotlinking
  if (/img\.evbuc\.com/i.test(url)) {
    url = url.replace(/img\.evbuc\.com/i, 'cdn.evbuc.com');
  }

  try {
    const buf = await fetchUrl(url, { binary: true, timeout: 15000 });
    if (buf.length < 20000) return { url, score: 5, reason: 'too small', buf };

    const meta = await sharp(buf).metadata();
    if (!meta.width || meta.width < 400) return { url, score: 10, reason: `too narrow (${meta.width}px)`, buf };

    let score = 40;
    if (buf.length > 50000) score += 10;
    if (buf.length > 100000) score += 5;
    if (meta.width >= 600) score += 10;
    if (meta.width >= 1000) score += 5;
    // Aspect ratio bonus (banner-shaped 1.3-2.2)
    const ar = meta.width / meta.height;
    if (ar >= 1.3 && ar <= 2.2) score += 15;
    else if (ar >= 1.0 && ar <= 3.0) score += 5;
    if (meta.height >= 300 && meta.height <= 900) score += 5;

    return { url, score: Math.min(score, 100), width: meta.width, height: meta.height, size: buf.length, buf };
  } catch (e) {
    return { url, score: 0, reason: e.message };
  }
}
