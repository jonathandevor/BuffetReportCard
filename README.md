# Buffett Financial Report Card

A web application that downloads audited U.S. SEC Form 10-K financial statements for any US-listed public stock ticker and evaluates the company against Warren Buffett's 8 income statement rules from *Warren Buffett and the Interpretation of Financial Statements* (Mary Buffett & David Clark).

## Features

- **Live SEC EDGAR Data**: Searches the official SEC ticker directory and parses audited annual US-GAAP XBRL filings (Form 10-K).
- **8-Rule Diagnostic Report Card**: Plots each rule on a medical-style reference range axis showing `[ ]` S&P 500 typical interquartile ranges, `|` Buffett thresholds, and `★` candidate scores.
- **5-Year Stacked History**: Click any benchmark row to expand up to 5 years of stacked historical plots on a shared axis scale (newest on top, oldest on the bottom).
- **Explain Audit Window**: Inspect the exact formula, plugged-in 10-K dollar amounts, SEC XBRL concept tags, direct `sec.gov` filing links, multi-year history, and rule methodology for each benchmark.
- **Exports**: Download multi-year income statements as CSV/JSON or generate a full multi-page vector PDF report (**Create PDF Report**).

## App Settings (`src/envSettings.ts`)

Non-secret application defaults are stored in `src/envSettings.ts`:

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
