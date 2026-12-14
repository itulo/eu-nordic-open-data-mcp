import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normaliseRelease, dedupe, runFeed, makeFilter, scrubText, isOrganisation, filterNew, selectBalanced, toWindow, normaliseCpvPrefix, publicRecord, stageOf, LICENCE_URL } from '../src/lib/ukp.js';
import { fixtureFetch } from '../src/lib/common.js';

const fx = (f) => path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', f);
const CF = JSON.parse(readFileSync(fx('cf_package.json'), 'utf8'));
const FTS = JSON.parse(readFileSync(fx('fts_package.json'), 'utf8'));
const fetchImpl = fixtureFetch([
  { match: /contractsfinder\.service\.gov\.uk/, file: fx('cf_package.json') },
  { match: /find-tender\.service\.gov\.uk/, file: fx('fts_package.json') },
]);
const window = toWindow({ publishedFrom: '2026-12-10', publishedTo: '2026-12-10', now: new Date('2026-12-12T10:00:00Z') });

function personalStrings(pkgs) {
  const s = new Set();
  for (const p of pkgs) for (const r of p.releases) for (const party of r.parties || []) {
    const cp = party.contactPoint || {};
    for (const v of [cp.name, cp.email, cp.telephone]) if (v) s.add(String(v));
    if (party.address?.streetAddress) s.add(party.address.streetAddress);
  }
  return [...s];
}

test('stage mapping', () => {
  assert.equal(stageOf(['award', 'contract']), 'award');
  assert.equal(stageOf(['tenderAmendment']), 'tender');
  assert.equal(stageOf(['planningUpdate']), 'planning');
  assert.equal(stageOf(['contractTermination']), 'award');
});

test('normaliseRelease: organisation-level fields, attribution, no personal data', () => {
  const r = normaliseRelease(CF.releases[0], 'contracts-finder');
  assert.equal(r.ocid, 'ocds-b5fd17-aaaa');
  assert.equal(r.noticeId, '11111111-2222-3333-4444-555555555555');
  assert.equal(r.stage, 'award');
  assert.deepEqual(r.supplierNames, ['WILLMOTT DIXON CONSTRUCTION LIMITED']);
  assert.equal(r.supplierNamesWithheld, 1);
  assert.deepEqual(r.cpvCodes, ['45214000']);
  assert.equal(r.valueAmount, 1534489.03);
  assert.equal(r.region, 'South East');
  assert.equal(r.licenceUrl, LICENCE_URL);
  assert.match(r.attribution, /Open Government Licence v3\.0/);
  assert.match(r.attribution, /Crown copyright/);
  assert.match(r.attribution, /Contracts Finder/);
  assert.equal(r.noticeUrl, 'https://www.contractsfinder.service.gov.uk/Notice/11111111-2222-3333-4444-555555555555');
  assert.ok(!('parties' in r));
  const js = JSON.stringify(r);
  for (const p of ['Jane Doe', 'jane.doe@citb.co.uk', '01733 123456', '+443004567000', 'John Smith', '4 Cyrus Way']) assert.ok(!js.includes(p), 'leak ' + p);
});

test('scrubText removes emails/phones but keeps CPV codes and money', () => {
  const s = scrubText('Ring 07700 900123 or +44 (0)20 7946 0958, mail a.b@x.gov.uk. CPV 03000000, value £1,000,000.', []);
  assert.ok(!/07700|7946|a\.b@/.test(s), s);
  assert.match(s, /03000000/);
  assert.match(s, /£1,000,000/);
});

test('isOrganisation heuristics', () => {
  assert.ok(isOrganisation({ name: 'Fast Cabs Ipswich LTD' }));
  assert.ok(isOrganisation({ name: 'All Day Cars' }));
  assert.ok(isOrganisation({ name: 'Epaton', identifier: { scheme: 'GB-COH' } }));
  assert.ok(!isOrganisation({ name: 'John Smith' }));
  assert.ok(!isOrganisation({ name: 'Epaton' }));
});

test('dedupe: same-ocid amendment collapses; cross-source duplicate merges with both sources', () => {
  const recs = [...CF.releases.map((r) => normaliseRelease(r, 'contracts-finder')), ...FTS.releases.map((r) => normaliseRelease(r, 'find-a-tender'))];
  const d = dedupe(recs);
  assert.equal(d.ocidDupes, 1);
  assert.equal(d.crossSourceMatches, 1);
  assert.equal(d.records.length, 3);
  const erith = d.records.find((r) => r.title === 'Erith Refurbishment');
  assert.deepEqual(erith.sources, ['contracts-finder', 'find-a-tender']);
  assert.equal(erith.source, 'find-a-tender');
  assert.deepEqual(erith.relatedOcids, ['ocds-b5fd17-aaaa']);
  assert.match(erith.attribution, /Contracts Finder/);
  assert.match(erith.attribution, /Find a Tender/);
  assert.ok(erith.noticeUrls['contracts-finder'] && erith.noticeUrls['find-a-tender']);
  const cloud = d.records.find((r) => r.title === 'Cloud hosting services');
  assert.equal(cloud.deadlineDate, '2027-01-12T12:00:00.000Z');
});

test('dedupe secondary match: buyer name variant with same title', () => {
  const base = { stage: 'award', cpvCodes: [], regions: [], supplierNames: [], supplierNamesWithheld: 0, relatedOcids: [], noticeUrls: {} };
  const a = { ...base, ocid: 'ocds-h6vhtk-1', releaseId: '1', source: 'find-a-tender', sources: ['find-a-tender'], title: 'Energy advice service 2027', buyerName: 'DESNZ / DSIT Group Commercial', valueAmount: 1000000, publishedDate: '2026-12-10' };
  const b = { ...base, ocid: 'ocds-b5fd17-1', releaseId: '2', source: 'contracts-finder', sources: ['contracts-finder'], title: 'Energy Advice Service 2027', buyerName: 'DESNZ', valueAmount: 1000000, publishedDate: '2026-12-10' };
  const c = { ...base, ocid: 'ocds-b5fd17-2', releaseId: '3', source: 'contracts-finder', sources: ['contracts-finder'], title: 'Energy advice service 2027', buyerName: 'Kent County Council', valueAmount: 5, publishedDate: '2026-12-10' };
  const d = dedupe([b, c, a]);
  assert.equal(d.crossSourceMatches, 1);
  assert.equal(d.records.length, 2);
});

test('runFeed end to end with filters, zero personal-data leaks', async () => {
  const all = await runFeed({ sources: 'both', window, fetchImpl });
  assert.equal(all.records.length, 3);
  const js = JSON.stringify(all.records.map(publicRecord));
  for (const p of personalStrings([CF, FTS])) assert.ok(!js.includes(p), 'leak ' + p);
  assert.ok(all.records.every((r) => r.attribution && r.licenceUrl === LICENCE_URL));
  const t = await runFeed({ sources: 'both', stage: 'tender', window, fetchImpl });
  assert.deepEqual(t.records.map((r) => r.title), ['Cloud hosting services']);
  const c = await runFeed({ sources: 'both', cpvPrefixes: ['48000000'], window, fetchImpl });
  assert.deepEqual(c.records.map((r) => r.title), ['Software licences framework 2027']);
  const k = await runFeed({ sources: 'contracts-finder', keywords: ['HOSTING'], minValue: 10000, maxValue: 60000, window, fetchImpl });
  assert.deepEqual(k.records.map((r) => r.title), ['Cloud hosting services']);
});

test('alert mode returns only unseen notices', async () => {
  const { records } = await runFeed({ sources: 'both', window, fetchImpl });
  const a = filterNew(records, {});
  assert.equal(a.fresh.length, 3);
  const { records: again } = await runFeed({ sources: 'both', window, fetchImpl });
  const b = filterNew(again, a.state);
  assert.equal(b.fresh.length, 0);
  assert.ok(a.state.lastRunAt);
});

test('selectBalanced keeps both sources', () => {
  const mk = (s, i) => ({ sources: [s], publishedDate: '2026-12-10T' + String(10 + i).padStart(2, '0') + ':00:00Z' });
  const recs = [...Array.from({ length: 10 }, (_, i) => mk('find-a-tender', i)), mk('contracts-finder', 0), mk('contracts-finder', 1)];
  const out = selectBalanced(recs, 8, ['contracts-finder', 'find-a-tender']);
  assert.equal(out.length, 8);
  assert.equal(out.filter((r) => r.sources[0] === 'contracts-finder').length, 2);
});

test('input helpers', () => {
  assert.equal(normaliseCpvPrefix('72000000'), '72');
  assert.equal(normaliseCpvPrefix('72400000-4'), '724');
  assert.throws(() => normaliseCpvPrefix('7'), /Invalid CPV/);
  const w = toWindow({ daysBack: 2, now: new Date('2026-12-12T10:00:00Z') });
  assert.equal(w.from, '2026-12-11');
  assert.equal(w.toDt, '2026-12-12T10:00:00');
  assert.ok(makeFilter({ stage: 'award' })({ stage: 'award', cpvCodes: [] }));
});
