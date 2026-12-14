// Live smoke test against the real Contracts Finder + Find a Tender APIs. Checks dedupe, attribution and
// that no personal contact data (names, emails, phones seen in the raw contact points) leaks into output.
import { runFeed, toWindow, publicRecord, isOrganisation, selectBalanced } from '../src/lib/ukp.js';

const raw = [];
const capFetch = async (url, init) => {
  const res = await fetch(url, init);
  const text = await res.text();
  try { raw.push(JSON.parse(text)); } catch {}
  return new Response(text, { status: res.status, headers: res.headers });
};
const daysBack = Number(process.argv[2] || 2);
const max = Number(process.argv[3] || 20);
const window = toWindow({ daysBack });
const res = await runFeed({ sources: 'both', window, fetchImpl: capFetch, log: console.log });
const out = selectBalanced(res.records, max, res.list).map(publicRecord);
const all = res.records.map(publicRecord);

const ORG = /\b(team|procurement|department|office|unit|services|commercial|contracts|council|trust|ltd|limited|nhs|group|hub|portal|enquiries|admin|support|helpdesk|tender)\b/i;
const emails = new Set(), phones = new Set(), names = new Set(), withheldSuppliers = new Set();
for (const pkg of raw) for (const r of pkg.releases || []) {
  const partyNames = new Set((r.parties || []).map((p) => String(p.name || '').toLowerCase()));
  for (const p of r.parties || []) {
    const cp = p.contactPoint || {};
    if (cp.email) emails.add(String(cp.email).toLowerCase());
    if (cp.telephone && String(cp.telephone).replace(/\D/g, '').length >= 9) phones.add(String(cp.telephone));
    if (cp.name && /\s/.test(cp.name.trim()) && !ORG.test(cp.name) && !partyNames.has(cp.name.toLowerCase())) names.add(cp.name.trim());
    if ((p.roles || []).includes('supplier') && !isOrganisation(p)) withheldSuppliers.add(p.name);
  }
}
const js = JSON.stringify(all).toLowerCase();
const digits = JSON.stringify(all).replace(/[^\d]/g, ' ');
const leaks = [];
for (const e of emails) if (js.includes(e)) leaks.push('email');
for (const n of names) if (js.includes(n.toLowerCase())) leaks.push('name:' + n.length);
const outSup = new Set(all.flatMap((r) => r.supplierNames).map((x) => x.toLowerCase().trim()));
const supLeaks = [];
for (const s of withheldSuppliers) if (s && outSup.has(String(s).toLowerCase().trim())) { leaks.push('supplier'); supLeaks.push(s); }
if (supLeaks.length && process.env.DEBUG_LEAKS) console.error('withheld-yet-output (org elsewhere?):', supLeaks);
let phoneLeaks = 0;
const allText = JSON.stringify(all.map((r) => [r.title, r.description]));
for (const ph of phones) { const d = ph.replace(/\D/g, '').slice(-9); if (allText.replace(/\D/g, '').includes(d)) phoneLeaks++; }
const emailInText = (allText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []).length;
const forbiddenKeys = all.filter((r) => ['parties', 'contactPoint', 'address', 'email', 'telephone'].some((k) => k in r)).length;
const summary = {
  window, perSource: res.stats, uniqueAfterDedupe: all.length, sameOcidUpdatesCollapsed: res.ocidDupes, crossSourceMatches: res.crossSourceMatches,
  bothInAll: all.filter((r) => r.sources.length > 1).length,
  selected: out.length, selectedBySource: { cf: out.filter((r) => r.sources.length === 1 && r.sources[0] === 'contracts-finder').length, fts: out.filter((r) => r.sources.length === 1 && r.sources[0] === 'find-a-tender').length, both: out.filter((r) => r.sources.length > 1).length },
  rawPersonal: { emails: emails.size, phones: phones.size, names: names.size, possibleIndividualSuppliers: withheldSuppliers.size },
  leaks: leaks.length, phoneLeaks, emailInText, forbiddenKeys,
  allAttributed: all.every((r) => /Open Government Licence v3\.0/.test(r.attribution) && /Crown copyright/.test(r.attribution) && r.licenceUrl),
  stages: all.reduce((a, r) => ((a[r.stage] = (a[r.stage] || 0) + 1), a), {}),
  withValue: all.filter((r) => r.valueAmount !== null).length, withCpv: all.filter((r) => r.cpvCodes.length).length, withUrl: all.filter((r) => r.noticeUrl).length,
  supplierWithheldTotal: all.reduce((a, r) => a + r.supplierNamesWithheld, 0),
};
console.log(JSON.stringify(summary, null, 1));
const sample = all.find((r) => r.sources.length > 1) || out[0];
console.log('SAMPLE', JSON.stringify(sample).slice(0, 1500));
if (leaks.length || phoneLeaks || emailInText || forbiddenKeys || !summary.allAttributed) { console.error('PRIVACY/ATTRIBUTION CHECK FAILED', leaks.slice(0, 10)); process.exit(1); }
