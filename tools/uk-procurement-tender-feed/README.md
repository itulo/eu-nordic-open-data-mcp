# UK Tenders & Contract Awards Feed — Contracts Finder + Find a Tender (`itulo/uk-procurement-tender-feed`)

**What it does:** pulls UK public procurement notices from the two official government services — **Contracts Finder** (mostly below-threshold contracts) and the **Find a Tender Service (FTS)** (above-threshold and Procurement Act 2023 notices) — through their open OCDS APIs, merges them into **one deduplicated feed**, and can send you **only the new notices** each day. No browser, no API key, no login.

**What you get per notice:** `ocid`, `noticeId`, `source` + `sources` (contracts-finder, find-a-tender or both), `stage` (planning / tender / award), `title`, `description`, `buyerName`, `buyerId`, `supplierNames` (awarded organisations), `cpvCodes`, `valueAmount` + `valueCurrency`, `publishedDate`, `deadlineDate`, `region`, the official `noticeUrl`, plus `licence` and `attribution` on every record.

**Price:** **$0.005 per notice** ($5 per 1,000) plus **$0.01 per run** on the Apify Free plan. Paid Apify plans get tier prices per notice: Bronze $0.0046 · Silver $0.00425 · Gold $0.00385. A daily alert with 20 new notices costs about $0.11, roughly $3.30 per month.

**Try it free:** Apify's Free plan includes $5 of monthly platform credit, which covers about **45 daily 20-notice alerts** or roughly **990 notices** in one run.

**Typical jobs:**
- **Daily UK procurement alerts by CPV code** — e.g. `cpvPrefixes: ["72", "48"]` for IT and software, `alertMode: true`, scheduled every morning, straight into Slack, Google Sheets or your CRM.
- **One deduplicated Contracts Finder + Find a Tender feed** — the same procurement published on both services comes back once, with `sources: ["contracts-finder", "find-a-tender"]` and both notice links.
- **Contract-award tracking** — `stage: "award"` for who won what, at what value (supplier organisations only).
- **Pipeline watch** — `stage: "planning"` for preliminary market engagement and pipeline notices before the tender opens.
- **Procurement data for AI agents, n8n and Make.**

**Use it from an AI agent (MCP):** add `https://mcp.apify.com/?actors=itulo/uk-procurement-tender-feed` to Claude, Cursor or any MCP client and ask for "new UK IT tenders from the last 2 days".

> **Independent tool:** not affiliated with or endorsed by the Cabinet Office, Crown Commercial Service or GOV.UK; uses no government logos or crests.

---

## Quick start

Example input (open IT and software tenders, new ones only, scheduled daily):

```json
{
  "sources": "both",
  "stage": "tender",
  "cpvPrefixes": ["72", "48"],
  "keywords": [],
  "daysBack": 2,
  "minValue": 25000,
  "maxResults": 200,
  "alertMode": true,
  "alertKey": "uk-it-tenders"
}
```

## Input

| Field | What it does | Default |
|---|---|---|
| `sources` | `both` (merged, deduplicated), `contracts-finder` or `find-a-tender` | `both` |
| `stage` | `all`, `planning`, `tender` (open opportunities) or `award` | `all` |
| `cpvPrefixes` | CPV code prefixes: `72` = IT services, `48` = software, `45` = construction works, `79` = business services. Full codes like `72000000` work too. | all |
| `keywords` | Any of these words in the title or description (case-insensitive) | none |
| `daysBack` | Publication window when no dates are set (1 = today, UTC) | 2 |
| `publishedFrom` / `publishedTo` | Exact window (YYYY-MM-DD, UTC) | – |
| `minValue` / `maxValue` | Value range in GBP (notices without a value are dropped when set) | – |
| `maxResults` | Max notices written per run — your spending cap | 200 |
| `alertMode` + `alertKey` | Only notices not returned before for this key; keep one key per saved watch | off |
| `maxPagesPerSource` | Safety cap on upstream pages (100 notices each) for long windows | 60 |

## Output example

```json
{
  "ocid": "ocds-h6vhtk-07cffb",
  "noticeId": "117000-2026",
  "source": "find-a-tender",
  "sources": ["contracts-finder", "find-a-tender"],
  "stage": "award",
  "title": "Erith Refurbishment",
  "buyerName": "Construction Industry Training Board",
  "supplierNames": ["WILLMOTT DIXON CONSTRUCTION LIMITED"],
  "cpvCodes": ["45214000"],
  "valueAmount": 1534489.03,
  "valueCurrency": "GBP",
  "publishedDate": "2026-12-10T17:42:28.000Z",
  "deadlineDate": null,
  "region": "South East",
  "noticeUrl": "https://www.find-tender.service.gov.uk/Notice/117000-2026",
  "noticeUrls": {
    "find-a-tender": "https://www.find-tender.service.gov.uk/Notice/117000-2026",
    "contracts-finder": "https://www.contractsfinder.service.gov.uk/Notice/..."
  },
  "relatedOcids": ["ocds-b5fd17-a16b19b7-b10a-4da3-bd0f-882cca37bee2"],
  "licence": "Open Government Licence v3.0 (Crown copyright)",
  "attribution": "Contains public sector information licensed under the Open Government Licence v3.0 (Crown copyright). Source: Contracts Finder, UK Government ..."
}
```

A run summary (per-source counts, dedupe statistics, attribution) is saved as `OUTPUT_SUMMARY` in the run's key-value store.

## How deduplication works

1. Updates of the same procurement (same `ocid`, e.g. a tender amendment with a new deadline) collapse into the newest version.
2. The same procurement published on **both** services (different ids in each) is matched on stage + buyer + title and returned once, with both sources, both links and `relatedOcids`.
3. In alert mode, a notice is returned once per alert key; an amendment published later comes back as a new notice so you see the change.

## Privacy: organisation-level data only

The upstream notices contain named contact officers with emails and phone numbers. This actor **never outputs contact points, addresses or person names**: emails and phone numbers inside titles and descriptions are replaced with `[redacted]`, contact officers' names are removed from free text, and supplier names that may identify an individual (no company/charity identifier and no organisation word) are withheld and counted in `supplierNamesWithheld`. The OGL does not license personal data, so it stays out.

## Data sources and licence

- **Contracts Finder** (www.contractsfinder.service.gov.uk) and **Find a Tender Service** (www.find-tender.service.gov.uk), UK Government, via their open OCDS APIs.
- Licence: **Open Government Licence v3.0** — https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/ — Crown copyright. Every record carries the attribution statement: *"Contains public sector information licensed under the Open Government Licence v3.0."* with the source named. Changes: fields selected, normalised and deduplicated; personal contact details removed.
- Polite use: at most one upstream request per 1.2 seconds per source; Contracts Finder rate-limit responses stop the run with a clear message instead of retrying.

## FAQ

**Is this the full UK picture?** It covers Contracts Finder (England and UK-wide central government bodies) and UK-wide Find a Tender. Scotland (Public Contracts Scotland), Wales (Sell2Wales) and Northern Ireland portals are not included yet.

**Why do some tenders have no deadline?** Some notices (for example preliminary market engagement or some competitive flexible procedures) publish no tender deadline in the open data; `deadlineDate` is then `null` — open the `noticeUrl` for details.

**How fresh is it?** Both services publish continuously; a daily scheduled run with `alertMode: true` gives you each new notice once.

**Related:** EU tenders from TED — [itulo/ted-tender-feed](https://apify.com/itulo/ted-tender-feed).
