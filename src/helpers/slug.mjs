/**
 * Slug generation for events.
 */

/**
 * Generate a URL-safe slug from a name string.
 */
export function generateSlug(name) {
  if (!name) return '';
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

/**
 * Generate a full event slug including city/state for uniqueness.
 */
export function eventSlug(name, city, state) {
  let slug = generateSlug(name);
  if (city && state) {
    slug = `${slug}-${generateSlug(city)}-${state.toLowerCase()}`;
  } else if (state) {
    slug = `${slug}-${state.toLowerCase()}`;
  }
  return slug;
}
