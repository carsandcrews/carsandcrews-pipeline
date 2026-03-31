/**
 * Step 5: AI-powered structured extraction via Gemini.
 */
import { fetchJson } from '../helpers/supabase.mjs';
import { config } from '../config.mjs';
import { isDirectorySite } from './source-scrape.mjs';

export async function aiExtract(ctx) {
  const { event } = ctx;
  const geminiKey = config.gemini.apiKey;
  if (!geminiKey) return;

  // Only use AI if we're still missing data
  const merged = { ...event, ...Object.fromEntries(Object.entries(ctx.improvements).map(([k, v]) => [k, v.value])) };
  const missing = getMissingFields(merged);
  if (missing.length === 0) return;

  const allText = ctx.pages.map(p => `--- Page: ${p.url} ---\n${p.text}`).join('\n\n').substring(0, 15000);
  if (allText.length < 50) return;

  const prompt = `Extract event details for "${event.name}" from this content. Return JSON only:
{
  "start_time": "HH:MM" or null,
  "end_time": "HH:MM" or null,
  "street_address": "full street address" or null,
  "city": "city" or null,
  "state": "state abbreviation" or null,
  "zip": "zip code" or null,
  "registration_url": "URL" or null,
  "organizer_website": "URL" or null,
  "admission_fee": "text description" or null,
  "description": "improved description under 500 chars" or null
}
Only include fields you're confident about. Return null for uncertain values.

Content:
${allText}`;

  try {
    const resp = await fetchJson(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
      { method: 'POST', body: { contents: [{ parts: [{ text: prompt }] }] } },
    );
    const text = resp?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return;

    const data = JSON.parse(jsonMatch[0]);

    if (data.start_time) ctx.setImprovement('start_time', data.start_time, 'ai');
    if (data.end_time) ctx.setImprovement('end_time', data.end_time, 'ai');
    if (data.street_address?.length > 10) ctx.setImprovement('address', data.street_address, 'ai');
    if (data.city) ctx.setImprovement('city', data.city, 'ai');
    if (data.state) ctx.setImprovement('state', data.state, 'ai');
    if (data.zip) ctx.setImprovement('zip', data.zip, 'ai');
    if (data.registration_url) ctx.setImprovement('registration_url', data.registration_url, 'ai');
    if (data.organizer_website && !isDirectorySite(data.organizer_website))
      ctx.setImprovement('organizer_website', data.organizer_website, 'ai');
    if (data.admission_fee) ctx.setImprovement('admission_fee_text', data.admission_fee, 'ai');
    if (data.description?.length > 100)
      ctx.setImprovement('description', data.description.substring(0, 2000), 'ai');
  } catch { /* skip AI errors */ }
}

function getMissingFields(e) {
  const missing = [];
  if (!e.start_time) missing.push('start_time');
  if (!e.end_time) missing.push('end_time');
  if (!e.address || e.address.length < 10) missing.push('address');
  if (!e.registration_url) missing.push('registration_url');
  if (!e.organizer_website) missing.push('organizer_website');
  if (!e.admission_fee_text) missing.push('admission_fee');
  if (!e.description || e.description.length < 100) missing.push('description');
  if (!e.zip) missing.push('zip');
  return missing;
}
