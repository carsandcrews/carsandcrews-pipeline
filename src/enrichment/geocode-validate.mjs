/**
 * Step 6: Validate and fix geocoding via Nominatim.
 * Also attempts reverse geocoding for venue name.
 */
import { geocode, reverseGeocode } from '../helpers/geocode.mjs';

export async function geocodeValidate(ctx) {
  const { event } = ctx;
  const city = ctx.improvements.city?.value || event.city;
  const state = ctx.improvements.state?.value || event.state;

  // Forward geocode if missing lat/lng
  if (!event.lat && !event.lng && city) {
    const geo = await geocode(city, state);
    if (geo) {
      ctx.setImprovement('lat', geo.lat, 'geocode');
      ctx.setImprovement('lng', geo.lng, 'geocode');
    }
  }

  // Reverse geocode for venue name
  const lat = ctx.improvements.lat?.value || event.lat;
  const lng = ctx.improvements.lng?.value || event.lng;
  const locationName = ctx.improvements.location_name?.value || event.location_name;

  if (lat && lng && !locationName) {
    const venueName = await reverseGeocode(lat, lng);
    if (venueName) ctx.setImprovement('location_name', venueName, 'reverse-geocode');
  }
}
