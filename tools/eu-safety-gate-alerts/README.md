# EU Safety Gate Recall Alerts & GTIN Recall Check (`itulo/eu-safety-gate-alerts`)

**What it does:** turns the European Commission's official **Safety Gate** (ex-RAPEX) weekly reports into a clean feed of dangerous non-food product alerts, and screens your own catalogue by **GTIN/EAN barcode** or brand + model against recent alerts, for GPSR due diligence and recall checks. Data is CC0 1.0, no key needed, no web scraping.

**What you get per alert:** `caseNumber`, `alertUrl`, `reportDate`, `category`, `product`, `brand`, `name`, `model`, `batchNumber`, `barcodes`, `riskType`, `riskLevel`, `danger`, `measures` (recall, withdrawal, import rejection), `notifyingCountry`, `countryOfOrigin`, `pictureUrls`, plus attribution and licence fields. **Match mode** returns one record per checked item: `matched`, `matchCount`, `bestMatchType` and the matching alerts.

**Price:** **$0.0015 per alert** ($1.50 per 1,000) and **$0.0005 per catalogue item checked** ($0.50 per 1,000) on the Free plan, plus $0.01 per run. Paid plans: alerts Bronze $0.00138 · Silver $0.00128 · Gold $0.00115; checks Bronze $0.00046 · Silver $0.000425 · Gold $0.000385. A weekly run with about 100 alerts costs roughly $0.16.

**Try it free:** Apify's Free plan includes $5 of monthly platform credit, enough for about **3,000 alerts or 9,000 catalogue checks**.

**Typical jobs:** weekly Safety Gate recall alerts (`onlyNew: true`) · GTIN recall check for a product catalogue · GPSR and retailer product-compliance monitoring · recall feeds for n8n, Slack or AI agents.

**For AI agents:** also ships an open-source MCP server (`src/mcp-server.js`) and works through Apify's hosted MCP server.

## What you get
- **alerts mode** — every alert in the latest N weekly reports: case number, alert link, report date, category, product, brand, name, model, batch, **GTIN/EAN barcodes**, risk type and level, danger description, measures taken (recall, withdrawal, import rejection…), notifying country, country of origin, marketplace channels and reference numbers (fields `marketplaceChannels`, `marketplaceReferences`), photo links.
  Filter by notifying country, origin, category, risk type, risk level, free text or report date.
- **Monitor (`onlyNew: true`)** — schedule it weekly and get only alerts you have not seen before.
- **match mode** — screen your catalogue (`gtin`, `listingId`, `brand` + `model`, or `brand` + `name`) against the last 1–52 weeks. One record per product checked: `matched`, `matchCount`, `bestMatchType` (gtin › listing_id › brand_model › brand_name › brand_only) and the matching alerts. Useful for GPSR due diligence, marketplace compliance and recall checks.

```json
{ "mode": "alerts", "weeks": 4, "category": "Toys", "riskLevel": "Serious" }
```
```json
{ "mode": "match", "weeks": 12, "products": [{ "gtin": "5901234123457" }, { "brand": "Example", "model": "X-100" }] }
```

## Pricing (pay per event)
- `actor-start`: **$0.01** per run (flat)
- `alert-record`: **$0.0015** per alert on the Free plan ($1.50 per 1,000); Bronze $0.00138 · Silver $0.00128 · Gold $0.00115
- `product-match`: **$0.0005** per catalogue item checked on the Free plan ($0.50 per 1,000); Bronze $0.00046 · Silver $0.000425 · Gold $0.000385

A typical weekly report has a few dozen to a few hundred alerts.

## Data, licence and personal data
- Source: European Commission, Safety Gate weekly reports (`ec.europa.eu/safety-gate-alerts`), CC0 1.0 (data.europa.eu distribution). © European Union. Every record carries the attribution.
- **Product-level only.** Seller free text is reduced to channel names and reference numbers; photos are linked, not re-hosted.
- Requests are spaced ≥ 1 s; published weekly reports are cached in memory.
- Informational only, not legal advice. Brand/model matches can be false positives — always check the official alert. Not affiliated with or endorsed by the European Commission.
