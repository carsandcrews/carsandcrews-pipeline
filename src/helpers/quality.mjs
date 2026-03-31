/**
 * Event quality scoring — 0-100 based on field completeness.
 *
 * Score range: 0–100
 * Tiers:  good >= 80 | fair >= 55 | poor < 55
 * Publish threshold: >= 60
 */

export const PUBLISH_THRESHOLD = 60;

/**
 * Calculate a quality score for an event based on field completeness.
 * Returns { score, issues, tier }.
 */
export function calcQualityScore(event) {
  let score = 0;
  const issues = [];

  if (event.name?.trim()) score += 10;
  else issues.push('Missing name');

  if (event.date) score += 25;
  else issues.push('No date');

  if (event.city && event.state) score += 10;
  else issues.push('Missing city/state');

  if (event.address) score += 5;
  else issues.push('No address');

  if (event.zip) score += 5;
  else issues.push('No zip');

  if (event.start_time) score += 5;
  else issues.push('No start time');

  if (event.description && event.description.trim().length >= 50) score += 10;
  else if (event.description?.trim().length) { score += 5; issues.push('Short description'); }
  else issues.push('No description');

  if (event.banner_url) score += 15;
  else issues.push('No banner');

  if (event.website || event.organizer_website) score += 5;
  else issues.push('No website');

  if (event.contact_email || event.contact_phone) score += 5;
  else issues.push('No contact');

  if (event.event_type) score += 5;
  else issues.push('No event type');

  const tier = score >= 80 ? 'good' : score >= 55 ? 'fair' : 'poor';
  return { score, issues, tier };
}

/**
 * Determine publish status based on quality score.
 */
export function autoPublishStatus(event) {
  return calcQualityScore(event).score >= PUBLISH_THRESHOLD ? 'published' : 'draft';
}
