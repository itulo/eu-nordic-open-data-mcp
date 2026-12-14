// Apify actor entry point: UK public procurement feed (Contracts Finder + Find a Tender, OCDS, OGL v3.0).
import { Actor, log } from 'apify';
import { runFeed, toWindow, alertWindow, filterNew, selectBalanced, publicRecord, normaliseCpvPrefix, attributionText, LICENCE, LICENCE_URL } from './lib/ukp.js';
import { chargeSafe, pushCharged } from './lib/charge.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

await Actor.init();
try {
  const input = (await Actor.getInput()) || {};
  const {
    sources = 'both', stage = 'all', cpvPrefixes = [], keywords = [], daysBack = 2, publishedFrom, publishedTo,
    minValue, maxValue, maxResults = 200, maxPagesPerSource = 60, alertMode = false, alertKey = 'default',
  } = input;

  // ---- validate everything before any charge ----
  if (!['both', 'contracts-finder', 'find-a-tender'].includes(sources)) throw new Error('Invalid input: sources must be "both", "contracts-finder" or "find-a-tender" (got "' + sources + '")');
  if (!['all', 'planning', 'tender', 'award'].includes(stage)) throw new Error('Invalid input: stage must be "all", "planning", "tender" or "award" (got "' + stage + '")');
  for (const [k, v] of [['cpvPrefixes', cpvPrefixes], ['keywords', keywords]]) {
    if (!Array.isArray(v)) throw new Error('Invalid input: "' + k + '" must be a list of strings, e.g. ' + (k === 'cpvPrefixes' ? '["72", "48000000"]' : '["software", "cloud"]'));
  }
  try { cpvPrefixes.forEach(normaliseCpvPrefix); } catch (e) { throw new Error('Invalid input: ' + e.message); }
  for (const [k, v] of [['publishedFrom', publishedFrom], ['publishedTo', publishedTo]]) {
    if (v && (!DATE_RE.test(v) || Number.isNaN(Date.parse(v)))) throw new Error('Invalid input: ' + k + ' "' + v + '" is not a valid date (use YYYY-MM-DD)');
  }
  if (publishedFrom && publishedTo && publishedFrom > publishedTo) throw new Error('Invalid input: publishedFrom (' + publishedFrom + ') is after publishedTo (' + publishedTo + ')');
  if (!Number.isInteger(daysBack) || daysBack < 1 || daysBack > 90) throw new Error('Invalid input: daysBack must be an integer 1-90 (got ' + daysBack + ')');
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 5000) throw new Error('Invalid input: maxResults must be an integer 1-5000 (got ' + maxResults + ')');
  if (!Number.isInteger(maxPagesPerSource) || maxPagesPerSource < 1 || maxPagesPerSource > 500) throw new Error('Invalid input: maxPagesPerSource must be an integer 1-500 (got ' + maxPagesPerSource + ')');
  for (const [k, v] of [['minValue', minValue], ['maxValue', maxValue]]) {
    if (v !== undefined && v !== null && (typeof v !== 'number' || v < 0)) throw new Error('Invalid input: ' + k + ' must be a non-negative number');
  }
  if (typeof minValue === 'number' && typeof maxValue === 'number' && minValue > maxValue) throw new Error('Invalid input: minValue is greater than maxValue');

  let window;
  let store, stateKey, state;
  if (alertMode) {
    // Named store persists between runs (the default store is per-run on Apify).
    store = await Actor.openKeyValueStore('uk-procurement-tender-feed-alert-state');
    stateKey = 'STATE-' + String(alertKey).replace(/[^a-zA-Z0-9_-]/g, '_');
    state = (await store.getValue(stateKey)) || {};
    window = publishedFrom || publishedTo ? toWindow({ daysBack, publishedFrom, publishedTo }) : alertWindow(state, new Date(), daysBack);
  } else {
    window = toWindow({ daysBack, publishedFrom, publishedTo });
  }

  await chargeSafe('actor-start');
  const res = await runFeed({ sources, stage, cpvPrefixes, keywords, minValue: minValue ?? undefined, maxValue: maxValue ?? undefined, window, maxResults, maxPagesPerSource, log: (m) => log.info(m) });
  let pool = res.records;
  log.info('Window ' + window.from + '..' + window.to + ': ' + pool.length + ' unique notices after dedupe (' + res.ocidDupes + ' same-ocid updates collapsed, ' + res.crossSourceMatches + ' cross-source matches merged)');

  if (alertMode) {
    const f = filterNew(pool, state);
    pool = f.fresh;
    await store.setValue(stateKey, f.state);
    log.info('Alert mode: ' + pool.length + ' new notices since ' + (state.lastRunAt || 'first run'));
  }
  const out = selectBalanced(pool, maxResults, res.list);
  let written = 0;
  for (const rec of out) {
    const { stop } = await pushCharged({ ...publicRecord(rec), alertMode }, 'tender-notice');
    written++;
    if (stop) { log.warning('Max charge limit reached; stopping.'); break; }
  }
  const bySource = { 'contracts-finder': 0, 'find-a-tender': 0, both: 0 };
  for (const r of out.slice(0, written)) { if (r.sources.length > 1) bySource.both++; else bySource[r.sources[0]]++; }
  await Actor.setValue('OUTPUT_SUMMARY', {
    window: { from: window.from, to: window.to }, sources: res.list, stage, alertMode,
    perSource: res.stats, uniqueAfterDedupe: res.records.length, sameOcidUpdatesCollapsed: res.ocidDupes,
    crossSourceMatchesMerged: res.crossSourceMatches, returned: written, returnedBySource: bySource,
    licence: LICENCE, licenceUrl: LICENCE_URL, attribution: attributionText(res.list),
  });
} catch (err) {
  const msg = String(err?.message || err);
  if (msg.startsWith('Invalid input')) log.error(msg); else log.exception(err, 'Run failed');
  await Actor.fail(msg);
}
await Actor.exit();
