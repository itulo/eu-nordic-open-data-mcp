#!/usr/bin/env node
// MCP server (stdio) for the UK procurement feed: Contracts Finder + Find a Tender (OCDS), Open Government Licence v3.0.
// Shares src/lib/ukp.js with the Apify actor (itulo/uk-procurement-tender-feed). Organisation-level data only.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { runFeed, toWindow, alertWindow, filterNew, selectBalanced, publicRecord, normaliseCpvPrefix, attributionText, LICENCE, LICENCE_URL } from './lib/ukp.js';
import { jsonResult, errorResult, stateFile } from './lib/mcp-util.js';
import { licences } from './lib/common.js';

const server = new McpServer({ name: 'uk-procurement-tender-feed', version: '0.1.1' });
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const filterShape = {
  sources: z.enum(['both', 'contracts-finder', 'find-a-tender']).default('both').describe('Which UK service(s): both (merged and deduplicated), contracts-finder or find-a-tender'),
  stage: z.enum(['all', 'planning', 'tender', 'award']).default('all').describe('planning = pipeline/market engagement, tender = open opportunities, award = contract awards'),
  cpvPrefixes: z.array(z.string()).default([]).describe('CPV code prefixes, 2-8 digits (e.g. "72" IT services, "48" software, "45" construction). Full codes work too.'),
  keywords: z.array(z.string()).default([]).describe('Any of these words in title or description (case-insensitive)'),
  minValue: z.number().min(0).optional().describe('Minimum notice value in GBP (notices without a value are dropped when set)'),
  maxValue: z.number().min(0).optional().describe('Maximum notice value in GBP'),
  maxResults: z.number().int().min(1).max(500).default(50),
  maxPagesPerSource: z.number().int().min(1).max(60).default(20).describe('Safety cap on upstream pages (100 releases each); each page is rate-limited to 1 request per 1.2 s'),
};

function validate({ cpvPrefixes = [], publishedFrom, publishedTo, minValue, maxValue }) {
  cpvPrefixes.forEach(normaliseCpvPrefix);
  if (publishedFrom && publishedTo && publishedFrom > publishedTo) throw new Error('publishedFrom is after publishedTo');
  if (typeof minValue === 'number' && typeof maxValue === 'number' && minValue > maxValue) throw new Error('minValue is greater than maxValue');
}

const summary = (res, window, written) => ({
  window: { from: window.from, to: window.to }, sources: res.list, perSource: res.stats,
  uniqueAfterDedupe: res.records.length, sameOcidUpdatesCollapsed: res.ocidDupes, crossSourceMatchesMerged: res.crossSourceMatches, returned: written,
});
const attribution = (list) => ({ attribution: attributionText(list), licence: LICENCE, licenceUrl: LICENCE_URL });

server.registerTool('uk_procurement_search_notices', {
  title: 'Search UK public procurement notices (Contracts Finder + Find a Tender)',
  description: 'Search UK government procurement notices (planning, tender, award) from Contracts Finder and the Find a Tender Service by CPV prefix, keyword, value and publication date. One deduplicated, organisation-level feed with the official notice link, buyer, awarded supplier organisations, CPV codes and value (GBP). Open Government Licence v3.0; contact officers are never returned.',
  inputSchema: { ...filterShape, daysBack: z.number().int().min(1).max(90).default(2).describe('Publication window in days (1 = today, UTC) when no dates are given'), publishedFrom: DATE.optional().describe('YYYY-MM-DD (UTC)'), publishedTo: DATE.optional().describe('YYYY-MM-DD (UTC)') },
}, async ({ daysBack, publishedFrom, publishedTo, maxResults, ...f }) => {
  try {
    validate({ ...f, publishedFrom, publishedTo });
    const window = toWindow({ daysBack, publishedFrom, publishedTo });
    const res = await runFeed({ ...f, window, maxResults });
    const out = selectBalanced(res.records, maxResults, res.list).map(publicRecord);
    return jsonResult('uk_find_a_tender', { ...summary(res, window, out.length), records: out }, attribution(res.list));
  } catch (e) { return errorResult('uk_find_a_tender', e); }
});

server.registerTool('uk_procurement_new_notices_alert', {
  title: 'New UK procurement notices since last check (alert)',
  description: 'Returns only UK procurement notices not returned by a previous call with the same alertName (state is kept in a local file). Amendments published later come back as new notices. Call it daily with the same filters.',
  inputSchema: { ...filterShape, daysBack: z.number().int().min(1).max(90).default(2).describe('Window for the first call only; later calls start from the previous check'), alertName: z.string().default('default') },
}, async ({ alertName, daysBack, maxResults, ...f }) => {
  try {
    validate(f);
    const sf = stateFile('uk-procurement-alert-' + alertName.replace(/[^a-zA-Z0-9_-]/g, '_'));
    const state = sf.read();
    const window = alertWindow(state, new Date(), daysBack);
    const res = await runFeed({ ...f, window, maxResults });
    // Only notices actually returned are marked as seen, so a small maxResults never silently drops the rest.
    const unseen = filterNew(res.records, state).fresh;
    const chosen = selectBalanced(unseen, maxResults, res.list);
    const next = filterNew(chosen, state).state;
    sf.write(next);
    return jsonResult('uk_find_a_tender', { ...summary(res, window, chosen.length), previousCheck: state.lastRunAt || null, newCount: unseen.length, notReturnedYet: unseen.length - chosen.length, records: chosen.map(publicRecord) }, attribution(res.list));
  } catch (e) { return errorResult('uk_find_a_tender', e); }
});

server.registerTool('uk_procurement_licence_info', {
  title: 'Licence and attribution for UK procurement data',
  description: 'Licence (Open Government Licence v3.0), attribution statements, rate limits and restrictions for Contracts Finder and Find a Tender data used by this server.',
  inputSchema: {},
}, async () => jsonResult('uk_find_a_tender', { register: { uk_contracts_finder: licences().sources.uk_contracts_finder, uk_find_a_tender: licences().sources.uk_find_a_tender } }, attribution(['contracts-finder', 'find-a-tender'])));

await server.connect(new StdioServerTransport());
