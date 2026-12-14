// Core library: UK Contracts Finder + Find a Tender (OCDS) -> one normalised, deduplicated, privacy-safe feed.
// Licence: Open Government Licence v3.0 (Crown copyright). Personal data (contact points) is never output.
import { fetchJson, createLimiter, attributionFor, licences, uniq, HttpError } from './common.js';

export const SOURCE_KEYS = ['contracts-finder', 'find-a-tender'];
const REG = { 'contracts-finder': 'uk_contracts_finder', 'find-a-tender': 'uk_find_a_tender' };
const USER_AGENT = 'open-data-tool-factory/uk-procurement-tender-feed (+https://apify.com/itulo/uk-procurement-tender-feed)';
export const LICENCE = 'Open Government Licence v3.0 (Crown copyright)';
export const LICENCE_URL = 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/';

export function attributionText(sources) {
  return uniq(sources).sort().map((s) => attributionFor(REG[s]).attribution).join(' ');
}

/** Build the first page URL for a source and a [from, to] datetime window (YYYY-MM-DDTHH:MM:SS, UTC). */
export function firstPageUrl(source, from, to) {
  if (source === 'contracts-finder') {
    return 'https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search?publishedFrom=' + from + '&publishedTo=' + to + '&limit=100';
  }
  if (source === 'find-a-tender') {
    return 'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?updatedFrom=' + from + '&updatedTo=' + to + '&limit=100';
  }
  throw new Error('Unknown source ' + source);
}
const HOSTS = { 'contracts-finder': 'www.contractsfinder.service.gov.uk', 'find-a-tender': 'www.find-tender.service.gov.uk' };

// ---------- privacy ----------
const EMAIL_RE = /[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const UK_PHONE_RE = /(?<![\w£$€.,])(?:\+44\s?(?:\(0\)\s?)?|0)\d(?:[\s-]?\d){8,9}(?![\d,.]\d)/g;
const INTL_PHONE_RE = /(?<![\w])\+\d{1,3}(?:[\s().-]?\d){7,12}(?!\d)/g;
const escapeRe = (s) => s.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');

/** Remove emails, phone numbers and the release's own contact names from free text. */
export function scrubText(text, contactNames = []) {
  if (text === null || text === undefined) return null;
  let s = String(text).replace(EMAIL_RE, '[redacted]').replace(UK_PHONE_RE, '[redacted]').replace(INTL_PHONE_RE, '[redacted]');
  for (const n of contactNames) {
    const name = String(n || '').trim();
    if (name.length < 3) continue;
    s = s.replace(new RegExp(escapeRe(name), 'gi'), '[redacted]');
  }
  return s;
}

const REGISTERED_SCHEMES = new Set(['GB-COH', 'GB-CHC', 'GB-SC', 'GB-NIC', 'GB-EDU', 'GB-NHS', 'GB-UKPRN', 'GB-LAE', 'GB-LAS', 'GB-PLA', 'GB-GOR', 'GB-MPR', 'GB-REV', 'GB-UKPRN']);
const ORG_RE = /\b(ltd|limited|llp|plc|lp|cic|cio|inc|incorporated|corp|corporation|gmbh|bv|b\.v|sa|s\.a|sas|srl|ag|nv|oy|ab|as|aps|council|trust|university|college|school|academy|nhs|group|holdings|services|solutions|consult\w*|associates|partners|partnership|company|co|agency|studios?|systems|technolog\w*|engineering|construction|research|cars|cabs|taxis?|travel|coaches|design|media|management|logistics|foundation|society|charity|association|federation|authority|board|centre|center|international|uk|gb|europe|global|homes?|housing|improvements|recruit\w*|training|care|health\w*|medical|transport|security|cleaning|electrical|plumbing|builders|contractors|supplies|supply|products|industries|software|digital|communications|marketing|consultancy|partnerships|enterprises?|ventures|labs?|network|energy|power|water|waste|environmental|facilities|maintenance|property|properties|estates|legal|law|solicitors|accountants|insurance|bank|financial|finance|capital|pharma\w*|laboratories|telecom\w*|t\/a|trading)\b/i;

/** true when a supplier party is clearly an organisation (registered company/charity id or an org word in the name). */
export function isOrganisation(party) {
  const scheme = party?.identifier?.scheme;
  if (scheme && REGISTERED_SCHEMES.has(scheme)) return true;
  const name = String(party?.name || party?.identifier?.legalName || '');
  return ORG_RE.test(name) || /\d/.test(name) || /&/.test(name);
}

// ---------- normalisation ----------
const NUTS1 = { UKC: 'North East', UKD: 'North West', UKE: 'Yorkshire and The Humber', UKF: 'East Midlands', UKG: 'West Midlands', UKH: 'East of England', UKI: 'London', UKJ: 'South East', UKK: 'South West', UKL: 'Wales', UKM: 'Scotland', UKN: 'Northern Ireland', TLC: 'North East', TLD: 'North West', TLE: 'Yorkshire and The Humber', TLF: 'East Midlands', TLG: 'West Midlands', TLH: 'East of England', TLI: 'London', TLJ: 'South East', TLK: 'South West', TLL: 'Wales', TLM: 'Scotland', TLN: 'Northern Ireland' };
export function regionName(r) {
  if (!r) return null;
  const s = String(r).trim();
  const m = /^(UK|TL)[A-N]/i.exec(s);
  if (m) return NUTS1[s.slice(0, 3).toUpperCase()] || s;
  return s;
}

export function stageOf(tags = []) {
  const t = tags.map((x) => String(x).toLowerCase());
  if (t.some((x) => x.startsWith('award') || x.startsWith('contract') || x.startsWith('implementation'))) return 'award';
  if (t.some((x) => x.startsWith('tender'))) return 'tender';
  if (t.some((x) => x.startsWith('planning'))) return 'planning';
  return 'other';
}

function cpvFrom(obj, out) {
  if (!obj || typeof obj !== 'object') return;
  const add = (c) => { if (c && String(c.scheme || '').toUpperCase() === 'CPV' && c.id) out.push(String(c.id).replace(/-\d$/, '')); };
  add(obj.classification);
  for (const c of obj.additionalClassifications || []) add(c);
  for (const it of obj.items || []) { add(it.classification); for (const c of it.additionalClassifications || []) add(c); }
  for (const lot of obj.lots || []) cpvFrom(lot, out);
}

function sumValues(vals) {
  const ok = vals.filter((v) => v && typeof v.amount === 'number');
  if (!ok.length) return null;
  const cur = ok[0].currency || null;
  const same = ok.filter((v) => (v.currency || null) === cur);
  return { amount: Math.round(same.reduce((a, v) => a + v.amount, 0) * 100) / 100, currency: cur };
}

function noticeUrlOf(rel, source) {
  const docs = [...(rel.tender?.documents || []), ...(rel.awards || []).flatMap((a) => a.documents || []), ...(rel.contracts || []).flatMap((c) => c.documents || []), ...(rel.planning?.documents || [])];
  const host = HOSTS[source];
  const d = docs.find((x) => typeof x.url === 'string' && x.url.includes(host + '/Notice/'));
  if (d) return d.url;
  if (source === 'find-a-tender' && /^\d{6}-\d{4}$/.test(rel.id || '')) return 'https://www.find-tender.service.gov.uk/Notice/' + rel.id;
  if (source === 'contracts-finder') {
    const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(rel.id || '');
    if (m) return 'https://www.contractsfinder.service.gov.uk/Notice/' + m[1];
  }
  return null;
}

function noticeIdOf(rel, source) {
  if (source === 'contracts-finder') {
    const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(rel.id || '');
    return m ? m[1] : rel.id || null;
  }
  return rel.id || null;
}

function isoOrNull(d) {
  if (!d) return null;
  const t = Date.parse(d);
  return Number.isNaN(t) ? String(d) : new Date(t).toISOString();
}

/** Normalise one OCDS release into the output schema. NEVER copies parties, addresses or contact points. */
export function normaliseRelease(rel, source) {
  const parties = Array.isArray(rel.parties) ? rel.parties : [];
  const partyNames = new Set(parties.map((p) => String(p?.name || '').toLowerCase().trim()));
  const contactNames = parties.map((p) => p?.contactPoint?.name).filter((n) => n && !partyNames.has(String(n).toLowerCase().trim()));
  const tags = Array.isArray(rel.tag) ? rel.tag : [];
  const stage = stageOf(tags);
  const tender = rel.tender || {};
  const buyerParty = parties.find((p) => (p.roles || []).includes('buyer'));
  const buyerName = rel.buyer?.name || buyerParty?.name || null;
  const buyerId = rel.buyer?.id || buyerParty?.id || null;

  // Suppliers: organisation names only (from awards[].suppliers, checked against party records).
  const supplierRefs = (rel.awards || []).flatMap((a) => a.suppliers || []);
  const partyById = new Map(parties.map((p) => [p.id, p]));
  let withheld = 0;
  const supplierNames = [];
  for (const s of supplierRefs) {
    const p = partyById.get(s.id) || s;
    const name = s.name || p.name;
    if (!name) continue;
    if (isOrganisation({ ...p, name })) supplierNames.push(String(name).trim()); else withheld++;
  }

  const cpv = [];
  cpvFrom(tender, cpv);
  for (const a of rel.awards || []) cpvFrom(a, cpv);
  cpvFrom(rel.planning, cpv);

  let value = null;
  if (stage === 'award') value = sumValues((rel.awards || []).map((a) => a.value)) || sumValues((rel.contracts || []).map((c) => c.value));
  if (!value) value = (tender.value && typeof tender.value.amount === 'number') ? { amount: tender.value.amount, currency: tender.value.currency || null } : null;
  if (!value) value = sumValues((tender.lots || []).map((l) => l.value));
  if (!value && rel.planning?.budget?.amount) value = { amount: rel.planning.budget.amount.amount, currency: rel.planning.budget.amount.currency || null };

  const regions = uniq([
    ...(tender.items || []).flatMap((i) => (i.deliveryAddresses || []).map((d) => d.region)),
    ...(rel.awards || []).flatMap((a) => (a.items || []).flatMap((i) => (i.deliveryAddresses || []).map((d) => d.region))),
    ...(tender.lots || []).flatMap((l) => (l.items || []).flatMap((i) => (i.deliveryAddresses || []).map((d) => d.region))),
  ].map(regionName));

  const title = scrubText(tender.title || (rel.contracts || [])[0]?.title || rel.planning?.project?.title || null, contactNames);
  const descriptionRaw = tender.description || rel.description || null;
  const description = descriptionRaw ? scrubText(String(descriptionRaw).slice(0, 4000), contactNames) : null;

  return {
    ocid: rel.ocid || null,
    noticeId: noticeIdOf(rel, source),
    releaseId: rel.id || null,
    source,
    sources: [source],
    stage,
    releaseTags: tags,
    status: tender.status || null,
    title,
    description,
    buyerName,
    buyerId,
    supplierNames: uniq(supplierNames),
    supplierNamesWithheld: withheld,
    cpvCodes: uniq(cpv),
    mainCpv: tender.classification?.scheme === 'CPV' ? String(tender.classification.id).replace(/-\d$/, '') : (uniq(cpv)[0] || null),
    valueAmount: value ? value.amount : null,
    valueCurrency: value ? value.currency : null,
    procurementMethod: tender.procurementMethodDetails || tender.procurementMethod || null,
    publishedDate: isoOrNull(rel.date),
    deadlineDate: stage === 'tender' ? isoOrNull(tender.tenderPeriod?.endDate || (tender.lots || []).map((l) => l?.tenderPeriod?.endDate).filter(Boolean).sort()[0]) : null,
    region: regions[0] || null,
    regions,
    noticeUrl: noticeUrlOf(rel, source),
    noticeUrls: { [source]: noticeUrlOf(rel, source) },
    relatedOcids: [],
    licence: LICENCE,
    licenceUrl: LICENCE_URL,
    attribution: attributionText([source]),
  };
}

// ---------- dedupe ----------
const normKey = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|ltd|limited|plc|llp)\b/g, ' ').replace(/\s+/g, ' ').trim();
export function fingerprint(r) {
  const t = normKey(r.title), b = normKey(r.buyerName);
  if (t.length < 6 || !b) return null;
  return r.stage + '|' + b + '|' + t;
}

function mergeInto(a, b) {
  a.sources = uniq([...a.sources, ...b.sources]).sort();
  a.noticeUrls = { ...b.noticeUrls, ...a.noticeUrls };
  if (b.ocid && b.ocid !== a.ocid) a.relatedOcids = uniq([...a.relatedOcids, b.ocid, ...b.relatedOcids]);
  for (const k of ['description', 'valueAmount', 'valueCurrency', 'deadlineDate', 'region', 'mainCpv', 'procurementMethod', 'buyerId', 'status']) if (a[k] === null || a[k] === undefined) a[k] = b[k];
  a.cpvCodes = uniq([...a.cpvCodes, ...b.cpvCodes]);
  a.regions = uniq([...a.regions, ...b.regions]);
  a.supplierNames = uniq([...a.supplierNames, ...b.supplierNames]);
  a.supplierNamesWithheld = Math.max(a.supplierNamesWithheld, b.supplierNamesWithheld);
  a._keys = uniq([...(a._keys || []), ...(b._keys || [])]);
  a.attribution = attributionText(a.sources);
  return a;
}

/**
 * 1) same ocid -> keep the newest release (amendments supersede);
 * 2) same procurement published on both services (different ocids) -> one record, sources: both.
 * Cross-source match = same stage + normalised buyer name + normalised title.
 */
export function dedupe(records) {
  const byOcid = new Map();
  let ocidDupes = 0;
  for (const r of records) {
    const k = r.ocid ? r.source + '|' + r.ocid : r.source + '|' + r.releaseId;
    r._keys = r._keys || [r.source + ':' + (r.ocid || '') + '#' + (r.releaseId || '')];
    const prev = byOcid.get(k);
    if (!prev) { byOcid.set(k, r); continue; }
    ocidDupes++;
    const newer = (r.publishedDate || '') >= (prev.publishedDate || '') ? r : prev;
    const older = newer === r ? prev : r;
    newer.supplierNames = uniq([...newer.supplierNames, ...older.supplierNames]);
    newer._keys = uniq([...older._keys, ...newer._keys]);
    byOcid.set(k, newer);
  }
  const out = [];
  const byFp = new Map();
  const byTitle = new Map(); // stage|title -> records (secondary match: buyer name contains the other, or equal value)
  let crossSourceMatches = 0;
  // Prefer Find a Tender as primary (richer OCDS), so process it first.
  const list = [...byOcid.values()].sort((x, y) => (x.source === y.source ? 0 : x.source === 'find-a-tender' ? -1 : 1));
  for (const r of list) {
    const fp = fingerprint(r);
    let hit = fp && byFp.get(fp);
    const tk = normKey(r.title).length >= 10 ? r.stage + '|' + normKey(r.title) : null;
    if ((!hit || hit.sources.includes(r.source)) && tk) {
      const b1 = normKey(r.buyerName);
      hit = (byTitle.get(tk) || []).find((c) => {
        if (c.sources.includes(r.source)) return false;
        const b2 = normKey(c.buyerName);
        const buyerLike = b1 && b2 && (b1.includes(b2) || b2.includes(b1));
        const sameValue = typeof r.valueAmount === 'number' && r.valueAmount > 0 && r.valueAmount === c.valueAmount;
        return buyerLike || sameValue;
      });
    }
    if (hit && !hit.sources.includes(r.source)) { mergeInto(hit, r); crossSourceMatches++; continue; }
    if (fp && !byFp.has(fp)) byFp.set(fp, r);
    if (tk) { if (!byTitle.has(tk)) byTitle.set(tk, []); byTitle.get(tk).push(r); }
    out.push(r);
  }
  return { records: out, ocidDupes, crossSourceMatches };
}

// ---------- filters ----------
export function normaliseCpvPrefix(p) {
  const d = String(p ?? '').replace(/-\d$/, '').replace(/\D/g, '');
  if (d.length < 2 || d.length > 8) throw new Error('Invalid CPV prefix "' + p + '" (use 2-8 digits, e.g. "72" or "72000000")');
  const trimmed = d.replace(/0+$/, '');
  return trimmed.length >= 2 ? trimmed : d.slice(0, 2);
}

export function makeFilter({ stage = 'all', cpvPrefixes = [], keywords = [], minValue, maxValue, from, to } = {}) {
  const pre = (cpvPrefixes || []).map(normaliseCpvPrefix);
  const kws = (keywords || []).map((k) => String(k).toLowerCase().trim()).filter(Boolean);
  return (r) => {
    if (stage && stage !== 'all' && r.stage !== stage) return false;
    if (pre.length && !r.cpvCodes.some((c) => pre.some((p) => c.startsWith(p)))) return false;
    if (kws.length) {
      const hay = ((r.title || '') + ' ' + (r.description || '')).toLowerCase();
      if (!kws.some((k) => hay.includes(k))) return false;
    }
    if (typeof minValue === 'number' && !(typeof r.valueAmount === 'number' && r.valueAmount >= minValue)) return false;
    if (typeof maxValue === 'number' && !(typeof r.valueAmount === 'number' && r.valueAmount <= maxValue)) return false;
    if (from && r.publishedDate && r.publishedDate.slice(0, 10) < from) return false;
    if (to && r.publishedDate && r.publishedDate.slice(0, 10) > to) return false;
    return true;
  };
}

// ---------- fetching ----------
/** Page through one source for the window; normalise + filter page by page (raw releases are dropped immediately). */
export async function fetchSource(source, { from, to, filter, maxPages = 60, fetchImpl, limiter, log = () => {} }) {
  let url = firstPageUrl(source, from, to);
  const out = [];
  let pages = 0, releases = 0, truncated = false;
  while (url) {
    if (pages >= maxPages) { truncated = true; break; }
    let pkg;
    try {
      pkg = await fetchJson(url, { fetchImpl, limiter, userAgent: USER_AGENT, timeoutMs: 60000 });
    } catch (e) {
      if (e instanceof HttpError && e.status === 403 && source === 'contracts-finder') {
        throw new Error('Contracts Finder rate limit reached (HTTP 403); its API asks clients to pause 5 minutes. Try again later or narrow the date window.');
      }
      throw e;
    }
    pages++;
    const rels = Array.isArray(pkg?.releases) ? pkg.releases : [];
    releases += rels.length;
    for (const rel of rels) {
      const r = normaliseRelease(rel, source);
      if (!filter || filter(r)) out.push(r);
    }
    const next = pkg?.links?.next;
    url = null;
    if (next && rels.length) {
      try { if (new URL(next).host === HOSTS[source]) url = next; } catch { url = null; }
    }
  }
  log(source + ': ' + pages + ' pages, ' + releases + ' releases, ' + out.length + ' matched' + (truncated ? ' (page cap reached)' : ''));
  return { records: out, pages, releases, truncated };
}

/** Pick maxResults records, newest first, reserving a quarter for each source so a mixed feed stays mixed. */
export function selectBalanced(records, maxResults, sources) {
  const sorted = [...records].sort((a, b) => (b.publishedDate || '').localeCompare(a.publishedDate || ''));
  if (sorted.length <= maxResults || sources.length < 2) return sorted.slice(0, maxResults);
  const quota = Math.floor(maxResults / 4);
  const chosen = new Set();
  for (const s of sources) {
    let n = 0;
    for (const r of sorted) { if (n >= quota) break; if (r.sources.includes(s) && !chosen.has(r)) { chosen.add(r); n++; } }
  }
  for (const r of sorted) { if (chosen.size >= maxResults) break; chosen.add(r); }
  return sorted.filter((r) => chosen.has(r));
}

export function toWindow({ daysBack = 2, publishedFrom, publishedTo, now = new Date() } = {}) {
  const today = now.toISOString().slice(0, 10);
  const to = publishedTo || today;
  const from = publishedFrom || new Date(Date.parse(to + 'T00:00:00Z') - Math.max(0, daysBack - 1) * 864e5).toISOString().slice(0, 10);
  const nowIso = now.toISOString().slice(0, 19);
  const toDt = to >= today ? nowIso : to + 'T23:59:59';
  return { from, to, fromDt: from + 'T00:00:00', toDt };
}

// ---------- alert mode ----------
export function filterNew(records, state = {}, { keepDays = 60, now = new Date() } = {}) {
  const seen = { ...(state.seen || {}) };
  const day = now.toISOString().slice(0, 10);
  const fresh = records.filter((r) => !(r._keys || []).some((k) => seen[k]));
  for (const r of records) for (const k of r._keys || []) seen[k] = seen[k] || day;
  const cutoff = new Date(now.getTime() - keepDays * 864e5).toISOString().slice(0, 10);
  for (const [k, d] of Object.entries(seen)) if (d < cutoff) delete seen[k];
  return { fresh, state: { seen, lastRunAt: now.toISOString() } };
}

export function alertWindow(state, now = new Date(), daysBack = 2) {
  if (state?.lastRunAt) {
    const from = new Date(Date.parse(state.lastRunAt) - 864e5).toISOString().slice(0, 10);
    return toWindow({ publishedFrom: from, now });
  }
  return toWindow({ daysBack, now });
}

export function publicRecord(r) {
  const { _keys, ...rest } = r;
  return rest;
}

export async function runFeed({ sources = 'both', stage = 'all', cpvPrefixes = [], keywords = [], minValue, maxValue, window, maxResults = 200, maxPagesPerSource = 60, fetchImpl, log = () => {} }) {
  const list = sources === 'both' ? SOURCE_KEYS : [sources];
  const filter = makeFilter({ stage, cpvPrefixes, keywords, minValue, maxValue, from: window.from, to: window.to });
  const stats = {};
  const all = [];
  for (const s of list) {
    const limiter = createLimiter(1200);
    const r = await fetchSource(s, { from: window.fromDt, to: window.toDt, filter, maxPages: maxPagesPerSource, fetchImpl, limiter, log });
    stats[s] = { pages: r.pages, releasesScanned: r.releases, matched: r.records.length, pageCapReached: r.truncated };
    all.push(...r.records);
  }
  const d = dedupe(all);
  return { records: d.records, list, stats, ocidDupes: d.ocidDupes, crossSourceMatches: d.crossSourceMatches };
}

export { licences };
