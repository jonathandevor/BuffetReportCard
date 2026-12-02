# Buffett Financial Report Card

A web application that downloads audited U.S. SEC Form 10-K financial statements for any US-listed public stock ticker and evaluates the company against Warren Buffett's 8 income statement rules from *"Warren Buffett and the Interpretation of Financial Statements"* by Mary Buffett and David Clark (2008).

## Features

- **Live SEC EDGAR Data**: Searches the official SEC ticker directory and parses audited annual US-GAAP XBRL filings (Form 10-K).
- **8-Rule Diagnostic Report Card**: Plots each rule on a medical-style reference range axis showing `[ ]` empirical S&P interquartile ranges (25th–75th percentile), `|` Buffett thresholds, and `★` candidate scores.
- **5-Year Stacked History**: Click any benchmark row to expand up to 5 years of stacked historical plots on a shared axis scale (newest on top, oldest on the bottom).
- **Explain Audit Window**: Inspect the exact formula, plugged-in 10-K dollar amounts, SEC XBRL concept tags, direct `sec.gov` filing links, multi-year history, empirical reference-range provenance, and rule methodology for each benchmark.
- **Exports**: Download multi-year income statements as CSV/JSON or generate a full multi-page vector PDF report (**PDF Report**).

## Empirical Benchmark Reference Ranges (`data/`)

Rather than using hardcoded or estimated ranges, the server loads the `[ ]` reference ranges directly from precomputed human-readable text files in the `data/` directory (`server/spBenchmarkRanges.ts`).

For each fiscal year (**FY2022–FY2026**, scanned across the S&P 500 non-financial constituents listed in `data/sp500_constituents.csv`; earlier S&P 10 runs are preserved in `data/Archive/`), `data/` contains two text files:

- `data/<universe>_fy<year>_benchmarks.txt` — Empirical 25th–75th percentile (interquartile) ranges, medians, cleaned min–max bounds, constituent filing audits, and per-company values for all 8 Buffett rules.
- `data/<universe>_fy<year>_outliers_errors.txt` — Detailed log of every excluded constituent (financial-sector firms, duplicate share classes, fetch errors, unfiled fiscal years) and every excluded benchmark observation (missing/N/A tags, metric sanity bounds, and Tukey `1.5 × IQR` statistical outliers).

At runtime, the server matches each fiscal year to its corresponding `data/*_fy<year>_benchmarks.txt` file (or the nearest available year file if an older fiscal year is needed). If multiple universe snapshots exist for the same year (for example, `sp10` and `sp500`), the loader automatically prefers the larger S&P universe and updates the UI labels accordingly.

### Regenerating or Expanding Benchmark Ranges

Run the reusable script in `data/computeSpBenchmarks.ts` using the app's own SEC EDGAR XBRL parser:

```bash
# Default: scan S&P 500 non-financial constituents for FY2022–FY2026
npx tsx data/computeSpBenchmarks.ts

# Refresh the S&P 500 constituent list before scanning
npx tsx data/computeSpBenchmarks.ts --refresh-constituents

# Scan a custom year range, single fiscal year, or smaller built-in universe
npx tsx data/computeSpBenchmarks.ts --years=2022-2026 --universe=sp500
npx tsx data/computeSpBenchmarks.ts --fy=2025 --universe=sp10
```

Because `server/spBenchmarkRanges.ts` checks file modification times, regenerating or adding `data/*_fy<year>_benchmarks.txt` files takes effect automatically.

## App Settings (`src/envSettings.ts`)

Non-secret application defaults are stored in `src/envSettings.ts` and validated once on startup (`validateEnvSettings()`):

| Setting | Default | Description |
| --- | --- | --- |
| `DEFAULT_TICKER` | `"AAPL"` | The initial US stock ticker symbol that the application automatically loads and analyzes on startup (and uses for the error recovery action). |
| `VERSION` | `"0.1"` | The application version string displayed in the page footer (e.g., `v0.1`). |

## Environment Variables (`.env.example`)

Secrets and deployment-specific overrides live in `.env` (documented in `.env.example`):

| Variable | Description |
| --- | --- |
| `APP_URL` | Optional hosting URL where the application is deployed. |
| `GEMINI_API_KEY` | Optional starter template placeholder; not required for SEC EDGAR financial analysis. |

## Development

```bash
npm install
npm run dev
```

The server listens on port `3000`.
