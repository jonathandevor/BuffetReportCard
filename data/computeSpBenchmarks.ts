/**
 * Reusable SEC EDGAR S&P Benchmark Percentile Calculator
 *
 * Uses the application's own SEC XBRL parser (`generateCompanyReportCard`) to
 * download official Form 10-K filings for non-financial S&P constituents across
 * one or more fiscal years (default: S&P 500 across FY2022–FY2026 inclusive).
 *
 * For each fiscal year, writes two human-readable text files into `--out-dir`:
 *   1. `<universe>_fy<year>_benchmarks.txt`       — True 25th–75th percentiles, medians, and included values
 *   2. `<universe>_fy<year>_outliers_errors.txt`  — Log of all constituent exclusions/errors, FY mismatches,
 *                                                   N/A values, sanity-bound exclusions, and Tukey 1.5xIQR outliers
 *
 * Usage examples:
 *   npx tsx data/computeSpBenchmarks.ts
 *   npx tsx data/computeSpBenchmarks.ts --years=2022-2026 --universe=sp500
 *   npx tsx data/computeSpBenchmarks.ts --years=2022-2026 --universe=sp10
 *   npx tsx data/computeSpBenchmarks.ts --fy=2025 --tickers=AAPL,MSFT,GOOGL,AMZN
 *   npx tsx data/computeSpBenchmarks.ts --refresh-constituents
 */

import fs from 'fs';
import path from 'path';
import { generateCompanyReportCard, loadTickerDirectory } from '../server/secEdgar.ts';
import type { BenchmarkRuleId, BenchmarkStatus } from '../src/types/financials.ts';

const SP500_CSV_URL =
  'https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv';
const DEFAULT_SP500_CSV_PATH = path.resolve('data/sp500_constituents.csv');

// Top 10 non-financial S&P 500 constituents by index weight (kept for --universe=sp10)
const SP10_NON_FINANCIAL_TICKERS: readonly string[] = [
  'NVDA',
  'AAPL',
  'MSFT',
  'AMZN',
  'GOOGL',
  'META',
  'AVGO',
  'TSLA',
  'LLY',
  'WMT',
];

const DEFAULT_YEARS: readonly number[] = [2022, 2023, 2024, 2025, 2026];

interface RuleSanitySpec {
  id: BenchmarkRuleId;
  ruleNumber: number;
  name: string;
  buffettThresholdLabel: string;
  minPlausible: number;
  maxPlausible: number;
  rationale: string;
}

// Plausibility bounds catch near-zero denominator distortions, negative tax
// credits, or XBRL tag anomalies before Tukey statistical outlier filtering.
const RULE_SPECS: readonly RuleSanitySpec[] = [
  {
    id: 'gross_margin',
    ruleNumber: 1,
    name: 'Gross Profit Margin',
    buffettThresholdLabel: '>= 40%',
    minPlausible: -20,
    maxPlausible: 100,
    rationale: 'GAAP gross margin cannot exceed 100%; values below -20% indicate revenue/COGS distortion.',
  },
  {
    id: 'sga_margin',
    ruleNumber: 2,
    name: 'SG&A Margin',
    buffettThresholdLabel: '<= 30%',
    minPlausible: 0,
    maxPlausible: 300,
    rationale: 'Negative SG&A or SG&A > 300% of gross profit indicates accounting credit or tiny gross profit.',
  },
  {
    id: 'rd_margin',
    ruleNumber: 3,
    name: 'R&D Margin',
    buffettThresholdLabel: '<= 30%',
    minPlausible: 0,
    maxPlausible: 300,
    rationale: 'Negative R&D or R&D > 300% of gross profit indicates anomaly or tiny gross profit.',
  },
  {
    id: 'depreciation_margin',
    ruleNumber: 4,
    name: 'Depreciation Margin',
    buffettThresholdLabel: '<= 10%',
    minPlausible: 0,
    maxPlausible: 200,
    rationale: 'Negative depreciation or > 200% of gross profit indicates distortion.',
  },
  {
    id: 'interest_margin',
    ruleNumber: 5,
    name: 'Interest Expense Margin',
    buffettThresholdLabel: '<= 15%',
    minPlausible: 0,
    maxPlausible: 300,
    rationale: 'Negative interest or > 300% of operating income indicates near-zero operating income spike.',
  },
  {
    id: 'income_tax_rate',
    ruleNumber: 6,
    name: 'Effective Income Tax Rate',
    buffettThresholdLabel: '15% - 28%',
    minPlausible: 0,
    maxPlausible: 65,
    rationale: 'Excludes net tax benefits (< 0%) and one-off tax spikes (> 65% of pretax income).',
  },
  {
    id: 'net_profit_margin',
    ruleNumber: 7,
    name: 'Net Profit Margin',
    buffettThresholdLabel: '>= 20%',
    minPlausible: -50,
    maxPlausible: 100,
    rationale: 'Net margin > 100% reflects non-operating windfalls; < -50% reflects severe loss distortion.',
  },
  {
    id: 'eps_growth',
    ruleNumber: 8,
    name: 'Multi-Year EPS Growth (CAGR)',
    buffettThresholdLabel: '>= 10% CAGR',
    minPlausible: -80,
    maxPlausible: 200,
    rationale: 'Excludes extreme base-effect CAGR spikes from near-zero starting EPS.',
  },
];

interface BenchmarkSnapshot {
  id: BenchmarkRuleId;
  status: BenchmarkStatus;
  value: number | null;
  summaryNote: string;
}

interface Observation {
  ticker: string;
  companyName: string;
  value: number;
}

type ExclusionCategory = 'not_applicable' | 'sanity_bound' | 'tukey_outlier';

interface ExcludedObservation {
  ticker: string;
  category: ExclusionCategory;
  value: number | null;
  reason: string;
}

interface ConstituentResult {
  ticker: string;
  status: 'ok' | 'error' | 'fy_mismatch' | 'financial_sector' | 'duplicate_share_class';
  companyName: string;
  cik: string;
  selectedFiscalYear: number | null;
  availableFiscalYears: number[];
  filingPeriodEnd: string;
  filingDate: string;
  filingForm: string;
  message?: string;
  benchmarks?: BenchmarkSnapshot[];
}

interface PreExcludedConstituent {
  ticker: string;
  companyName: string;
  cik: string;
  status: 'financial_sector' | 'duplicate_share_class';
  message: string;
}

interface RuleSummary {
  spec: RuleSanitySpec;
  included: Observation[];
  excluded: ExcludedObservation[];
  rawCount: number;
  tukeyApplied: boolean;
  tukeyLowerFence: number | null;
  tukeyUpperFence: number | null;
  q1: number | null;
  median: number | null;
  q3: number | null;
  min: number | null;
  max: number | null;
  avg: number | null;
}

interface CliOptions {
  years: number[];
  universeName: string;
  tickers: string[];
  preExcluded: PreExcludedConstituent[];
  totalIndexRows: number;
  outDir: string;
  delayMs: number;
  concurrency: number;
}

function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cols.push(current.trim());
  return cols;
}

async function loadSp500Constituents(refresh: boolean): Promise<{
  tickers: string[];
  preExcluded: PreExcludedConstituent[];
  totalIndexRows: number;
}> {
  let csvText: string | null = null;

  if (!refresh && fs.existsSync(DEFAULT_SP500_CSV_PATH)) {
    csvText = fs.readFileSync(DEFAULT_SP500_CSV_PATH, 'utf8');
  } else {
    console.log(`Downloading S&P 500 constituent list from ${SP500_CSV_URL}...`);
    const res = await fetch(SP500_CSV_URL, {
      headers: {
        'User-Agent': 'BuffettReportCard/1.0 (financial-analysis@buffettreportcard.app)',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      if (fs.existsSync(DEFAULT_SP500_CSV_PATH)) {
        console.warn(`Download failed (HTTP ${res.status}); falling back to cached ${DEFAULT_SP500_CSV_PATH}.`);
        csvText = fs.readFileSync(DEFAULT_SP500_CSV_PATH, 'utf8');
      } else {
        throw new Error(`Failed to download S&P 500 constituents CSV: HTTP ${res.status}`);
      }
    } else {
      csvText = await res.text();
      fs.mkdirSync(path.dirname(DEFAULT_SP500_CSV_PATH), { recursive: true });
      fs.writeFileSync(DEFAULT_SP500_CSV_PATH, csvText, 'utf8');
    }
  }

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new Error('S&P 500 constituents CSV is empty or malformed.');
  }

  const tickers: string[] = [];
  const preExcluded: PreExcludedConstituent[] = [];
  const seenCiks = new Map<string, string>();
  let totalIndexRows = 0;

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 3) continue;
    const symbol = cols[0].toUpperCase();
    const security = cols[1] || symbol;
    const gicsSector = cols[2] || '';
    const rawCik = (cols[6] || '').replace(/\D/g, '');
    const paddedCik = rawCik ? rawCik.padStart(10, '0') : 'N/A';

    if (!symbol) continue;
    totalIndexRows++;

    if (gicsSector.toLowerCase() === 'financials') {
      preExcluded.push({
        ticker: symbol,
        companyName: security,
        cik: paddedCik,
        status: 'financial_sector',
        message: 'Excluded (GICS Financials): banks/insurers do not report standard COGS/Gross Profit.',
      });
      continue;
    }

    if (rawCik && seenCiks.has(paddedCik)) {
      const primaryTicker = seenCiks.get(paddedCik)!;
      preExcluded.push({
        ticker: symbol,
        companyName: security,
        cik: paddedCik,
        status: 'duplicate_share_class',
        message: `Excluded: duplicate share class for CIK ${paddedCik} (already counted via ${primaryTicker}).`,
      });
      continue;
    }

    if (rawCik) {
      seenCiks.set(paddedCik, symbol);
    }
    tickers.push(symbol);
  }

  return { tickers, preExcluded, totalIndexRows };
}

function parseYearsSpec(spec: string): number[] {
  const result: number[] = [];
  for (const part of spec.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const rangeMatch = /^(\d{4})-(\d{4})$/.exec(trimmed);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (start > end || start < 2012 || end > 2030) {
        throw new Error(`Invalid year range "${trimmed}". Use years between 2012 and 2030.`);
      }
      for (let y = start; y <= end; y++) {
        result.push(y);
      }
    } else if (/^\d{4}$/.test(trimmed)) {
      const y = parseInt(trimmed, 10);
      if (y < 2012 || y > 2030) {
        throw new Error(`Invalid year "${trimmed}". Use years between 2012 and 2030.`);
      }
      result.push(y);
    } else {
      throw new Error(`Invalid --years token: "${trimmed}".`);
    }
  }
  const uniqueSorted = Array.from(new Set(result)).sort((a, b) => a - b);
  if (uniqueSorted.length === 0) {
    throw new Error('No valid fiscal years specified.');
  }
  return uniqueSorted;
}

async function parseCliArgs(argv: string[]): Promise<CliOptions> {
  let years: number[] = [...DEFAULT_YEARS];
  let universe = 'sp500';
  let tickersArg: string | null = null;
  let tickersFileArg: string | null = null;
  let outDir = 'data';
  let delayMs = 150;
  let concurrency = 3;
  let refreshConstituents = false;

  for (const arg of argv) {
    if (arg.startsWith('--years=')) {
      years = parseYearsSpec(arg.slice('--years='.length));
    } else if (arg.startsWith('--fy=')) {
      years = parseYearsSpec(arg.slice('--fy='.length));
    } else if (arg.startsWith('--universe=')) {
      universe = arg.slice('--universe='.length).trim().toLowerCase();
    } else if (arg.startsWith('--tickers=')) {
      tickersArg = arg.slice('--tickers='.length).trim();
    } else if (arg.startsWith('--tickers-file=')) {
      tickersFileArg = arg.slice('--tickers-file='.length).trim();
    } else if (arg.startsWith('--out-dir=')) {
      outDir = arg.slice('--out-dir='.length).trim();
    } else if (arg.startsWith('--delay-ms=')) {
      const parsed = parseInt(arg.slice('--delay-ms='.length), 10);
      if (Number.isInteger(parsed) && parsed >= 0) {
        delayMs = parsed;
      }
    } else if (arg.startsWith('--concurrency=')) {
      const parsed = parseInt(arg.slice('--concurrency='.length), 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 8) {
        concurrency = parsed;
      }
    } else if (arg === '--refresh-constituents') {
      refreshConstituents = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: npx tsx data/computeSpBenchmarks.ts [options]',
          '  --years=2022-2026       Fiscal year range or comma list (default: 2022-2026)',
          '  --fy=<year>             Single fiscal year shorthand (e.g. --fy=2025)',
          '  --universe=sp500        Built-in constituent universe: sp500 (default) or sp10',
          '  --tickers=AAPL,MSFT     Comma-separated tickers override',
          '  --tickers-file=<path>   Newline/comma-separated tickers file (ignores # comments)',
          '  --out-dir=<dir>         Output directory for all text files (default: data)',
          '  --delay-ms=<ms>         Minimum spacing between SEC EDGAR requests in ms (default: 150)',
          '  --concurrency=<1-8>     Concurrent SEC worker count (default: 3)',
          '  --refresh-constituents  Re-download data/sp500_constituents.csv before scanning',
        ].join('\n')
      );
      process.exit(0);
    }
  }

  let tickers: string[];
  let universeName: string;
  let preExcluded: PreExcludedConstituent[] = [];
  let totalIndexRows = 0;

  if (tickersFileArg) {
    const raw = fs.readFileSync(path.resolve(tickersFileArg), 'utf8');
    tickers = raw
      .split(/\r?\n/)
      .map((line) => line.replace(/#.*$/, '').trim())
      .flatMap((line) => line.split(/[,\s]+/))
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    universeName = path.basename(tickersFileArg, path.extname(tickersFileArg));
    totalIndexRows = tickers.length;
  } else if (tickersArg) {
    tickers = tickersArg
      .split(',')
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    universeName = `custom_${tickers.length}`;
    totalIndexRows = tickers.length;
  } else if (universe === 'sp500') {
    const loaded = await loadSp500Constituents(refreshConstituents);
    tickers = loaded.tickers;
    preExcluded = loaded.preExcluded;
    totalIndexRows = loaded.totalIndexRows;
    universeName = 'sp500';
  } else if (universe === 'sp10') {
    tickers = [...SP10_NON_FINANCIAL_TICKERS];
    universeName = 'sp10';
    totalIndexRows = tickers.length;
  } else {
    throw new Error(
      `Unknown --universe="${universe}". Use --universe=sp500, --universe=sp10, --tickers=..., or --tickers-file=...`
    );
  }

  const uniqueTickers = Array.from(new Set(tickers));
  if (uniqueTickers.length === 0) {
    throw new Error('No tickers provided.');
  }

  return {
    years,
    universeName,
    tickers: uniqueTickers,
    preExcluded,
    totalIndexRows,
    outDir,
    delayMs,
    concurrency,
  };
}

/**
 * Computes percentile using standard R-7 / Excel PERCENTILE.INC linear interpolation.
 * Expects `sorted` to be non-empty and sorted in ascending order.
 */
function percentileLinear(sorted: number[], p: number): number {
  if (sorted.length === 0) {
    throw new Error('Cannot compute percentile of an empty array.');
  }
  if (sorted.length === 1) {
    return sorted[0];
  }
  const index = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) {
    return sorted[lower];
  }
  const weight = index - lower;
  return sorted[lower] + weight * (sorted[upper] - sorted[lower]);
}

function mean(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function fmtPct(value: number | null, signed = false): string {
  if (value === null || !Number.isFinite(value)) return 'N/A';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
}

function padRight(str: string, width: number): string {
  return str.length >= width ? str : str + ' '.repeat(width - str.length);
}

function padLeft(str: string, width: number): string {
  return str.length >= width ? str : ' '.repeat(width - str.length) + str;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function wrapCommaList(items: string[], indent: string, maxLen = 96): string[] {
  if (items.length === 0) return [`${indent}None`];
  const lines: string[] = [];
  let current = indent;
  for (let i = 0; i < items.length; i++) {
    const token = i < items.length - 1 ? `${items[i]}, ` : items[i];
    if (current.length > indent.length && current.length + token.length > maxLen) {
      lines.push(current.trimEnd());
      current = indent + token;
    } else {
      current += token;
    }
  }
  if (current.trim().length > 0) {
    lines.push(current.trimEnd());
  }
  return lines;
}

function evaluateRuleSummaries(validConstituents: ConstituentResult[]): RuleSummary[] {
  return RULE_SPECS.map((spec) => {
    const saneObservations: Observation[] = [];
    const excluded: ExcludedObservation[] = [];

    for (const c of validConstituents) {
      const bench = c.benchmarks?.find((b) => b.id === spec.id);

      if (
        !bench ||
        bench.status === 'not_applicable' ||
        bench.value === null ||
        !Number.isFinite(bench.value)
      ) {
        excluded.push({
          ticker: c.ticker,
          category: 'not_applicable',
          value: null,
          reason: bench?.summaryNote
            ? `Not Applicable / Missing (${bench.summaryNote})`
            : 'Not Applicable / Missing in SEC XBRL',
        });
        continue;
      }

      if (bench.value < spec.minPlausible || bench.value > spec.maxPlausible) {
        excluded.push({
          ticker: c.ticker,
          category: 'sanity_bound',
          value: bench.value,
          reason: `Sanity bound excluded (outside [${spec.minPlausible}%, ${spec.maxPlausible}%])`,
        });
        continue;
      }

      saneObservations.push({
        ticker: c.ticker,
        companyName: c.companyName,
        value: bench.value,
      });
    }

    saneObservations.sort((a, b) => a.value - b.value);
    const rawValues = saneObservations.map((o) => o.value);

    let included = [...saneObservations];
    let tukeyApplied = false;
    let tukeyLowerFence: number | null = null;
    let tukeyUpperFence: number | null = null;

    if (rawValues.length >= 4) {
      const rawQ1 = percentileLinear(rawValues, 25);
      const rawQ3 = percentileLinear(rawValues, 75);
      const iqr = rawQ3 - rawQ1;
      if (iqr > 0) {
        tukeyApplied = true;
        tukeyLowerFence = rawQ1 - 1.5 * iqr;
        tukeyUpperFence = rawQ3 + 1.5 * iqr;

        const filtered: Observation[] = [];
        for (const obs of saneObservations) {
          if (obs.value < tukeyLowerFence || obs.value > tukeyUpperFence) {
            excluded.push({
              ticker: obs.ticker,
              category: 'tukey_outlier',
              value: obs.value,
              reason: `Statistical outlier (Tukey 1.5xIQR fence: [${tukeyLowerFence.toFixed(1)}%, ${tukeyUpperFence.toFixed(1)}%])`,
            });
          } else {
            filtered.push(obs);
          }
        }
        included = filtered;
      }
    }

    const finalValues = included.map((o) => o.value).sort((a, b) => a - b);

    return {
      spec,
      included,
      excluded,
      rawCount: saneObservations.length,
      tukeyApplied,
      tukeyLowerFence,
      tukeyUpperFence,
      q1: finalValues.length > 0 ? percentileLinear(finalValues, 25) : null,
      median: finalValues.length > 0 ? percentileLinear(finalValues, 50) : null,
      q3: finalValues.length > 0 ? percentileLinear(finalValues, 75) : null,
      min: finalValues.length > 0 ? finalValues[0] : null,
      max: finalValues.length > 0 ? finalValues[finalValues.length - 1] : null,
      avg: finalValues.length > 0 ? mean(finalValues) : null,
    };
  });
}

function buildBenchmarksText(
  fy: number,
  options: CliOptions,
  generatedAt: string,
  constituents: ConstituentResult[],
  ruleSummaries: RuleSummary[],
  logFileName: string
): string {
  const validConstituents = constituents
    .filter((c) => c.status === 'ok')
    .sort((a, b) => a.ticker.localeCompare(b.ticker));
  const nonFinExcludedCount = constituents.filter(
    (c) =>
      c.status !== 'ok' &&
      c.status !== 'financial_sector' &&
      c.status !== 'duplicate_share_class'
  ).length;
  const finAndDupCount = constituents.filter(
    (c) => c.status === 'financial_sector' || c.status === 'duplicate_share_class'
  ).length;

  const divider = '='.repeat(100);
  const subDivider = '-'.repeat(100);
  const lines: string[] = [];

  lines.push(divider);
  lines.push(
    `S&P NON-FINANCIAL BENCHMARK PERCENTILES — ${options.universeName.toUpperCase()} (FY${fy})`
  );
  lines.push(divider);
  lines.push(`Generated At       : ${generatedAt}`);
  lines.push(`Data Source        : Official U.S. SEC EDGAR XBRL Company Facts (Form 10-K via server/secEdgar.ts)`);
  lines.push(`Target Fiscal Year : FY${fy}`);
  lines.push(
    `Constituents       : ${validConstituents.length} of ${options.tickers.length} non-financial issuers loaded cleanly (${nonFinExcludedCount} unavailable/errored; ${finAndDupCount} financials/duplicate share classes excluded from ${options.totalIndexRows} index rows)`
  );
  lines.push(
    `Percentile Method  : Linear interpolation (R-7 / Excel PERCENTILE.INC) for 25th (Q1), 50th (Median), 75th (Q3)`
  );
  lines.push(
    `Outlier Filtering  : (1) Exclude N/A & filing errors, (2) Metric plausibility bounds, (3) Tukey 1.5xIQR fences`
  );
  lines.push(`Outliers/Error Log : ${logFileName}`);
  lines.push('');

  lines.push('1. SUMMARY TABLE — TRUE 25TH–75TH PERCENTILE (INTERQUARTILE) RANGES');
  lines.push(subDivider);
  lines.push(
    `${padRight('#', 3)} ${padRight('Benchmark Rule', 30)} ${padLeft('n', 4)} ${padLeft('Excl', 4)}   ${padRight('25th–75th Pct (IQR)', 21)} ${padLeft('Median', 8)}   ${padRight('Clean Min–Max', 18)} ${padRight('Buffett Rule', 12)}`
  );
  lines.push(subDivider);

  for (const r of ruleSummaries) {
    const signed = r.spec.id === 'eps_growth';
    const iqrRange =
      r.q1 !== null && r.q3 !== null
        ? `${fmtPct(r.q1, signed)} – ${fmtPct(r.q3, signed)}`
        : 'N/A';
    const minMax =
      r.min !== null && r.max !== null
        ? `${fmtPct(r.min, signed)} – ${fmtPct(r.max, signed)}`
        : 'N/A';
    lines.push(
      `${padRight(String(r.spec.ruleNumber).padStart(2, '0'), 3)} ${padRight(r.spec.name, 30)} ${padLeft(String(r.included.length), 4)} ${padLeft(String(r.excluded.length), 4)}   ${padRight(iqrRange, 21)} ${padLeft(fmtPct(r.median, signed), 8)}   ${padRight(minMax, 18)} ${padRight(r.spec.buffettThresholdLabel, 12)}`
    );
  }
  lines.push(subDivider);
  lines.push('');

  lines.push(`2. INCLUDED CONSTITUENTS (${validConstituents.length} SEC EDGAR FORM 10-K FILINGS)`);
  lines.push(subDivider);
  lines.push(
    `${padRight('Ticker', 8)} ${padRight('CIK', 12)} ${padRight('Form', 6)} ${padRight('Period End', 12)} ${padRight('Filed', 12)} Company Name`
  );
  lines.push(subDivider);
  if (validConstituents.length === 0) {
    lines.push(`No constituents had an audited FY${fy} Form 10-K filing available.`);
  } else {
    for (const c of validConstituents) {
      lines.push(
        `${padRight(c.ticker, 8)} ${padRight(c.cik, 12)} ${padRight(c.filingForm, 6)} ${padRight(c.filingPeriodEnd, 12)} ${padRight(c.filingDate, 12)} ${c.companyName}`
      );
    }
  }
  lines.push(subDivider);
  lines.push('');

  lines.push('3. PER-BENCHMARK INCLUDED OBSERVATIONS (CLEANED SAMPLE)');
  lines.push(subDivider);

  for (const r of ruleSummaries) {
    const signed = r.spec.id === 'eps_growth';
    lines.push(
      `\nRule ${String(r.spec.ruleNumber).padStart(2, '0')}: ${r.spec.name} (Buffett Rule: ${r.spec.buffettThresholdLabel})`
    );
    if (r.q1 !== null && r.q3 !== null && r.median !== null && r.avg !== null) {
      lines.push(
        `  Cleaned Stats : n=${r.included.length} | Q1 (25th)=${fmtPct(r.q1, signed)} | Median (50th)=${fmtPct(r.median, signed)} | Q3 (75th)=${fmtPct(r.q3, signed)} | Mean=${fmtPct(r.avg, signed)}`
      );
    } else {
      lines.push(`  Cleaned Stats : Insufficient data (n=0)`);
    }

    if (r.included.length > 0) {
      lines.push('  Included (asc):');
      const entries = r.included.map((o) => `${o.ticker}: ${fmtPct(o.value, signed)}`);
      lines.push(...wrapCommaList(entries, '    ', 100));
    } else {
      lines.push('  Included (asc): None');
    }

    lines.push(
      `  Excluded Count: ${r.excluded.length} (see ${logFileName} for outlier & error details)`
    );
  }

  lines.push('');
  lines.push(divider);
  lines.push('End of benchmark report.');
  lines.push(divider);
  lines.push('');

  return lines.join('\n');
}

function buildOutliersErrorsLogText(
  fy: number,
  options: CliOptions,
  generatedAt: string,
  constituents: ConstituentResult[],
  ruleSummaries: RuleSummary[]
): string {
  const failedConstituents = constituents
    .filter((c) => c.status !== 'ok')
    .sort((a, b) => a.status.localeCompare(b.status) || a.ticker.localeCompare(b.ticker));
  const fetchErrors = failedConstituents.filter((c) => c.status === 'error');
  const fyMismatches = failedConstituents.filter((c) => c.status === 'fy_mismatch');
  const financialExclusions = failedConstituents.filter((c) => c.status === 'financial_sector');
  const dupExclusions = failedConstituents.filter((c) => c.status === 'duplicate_share_class');

  let totalNotApplicable = 0;
  let totalSanityBound = 0;
  let totalTukeyOutliers = 0;
  for (const r of ruleSummaries) {
    for (const ex of r.excluded) {
      if (ex.category === 'not_applicable') totalNotApplicable++;
      else if (ex.category === 'sanity_bound') totalSanityBound++;
      else if (ex.category === 'tukey_outlier') totalTukeyOutliers++;
    }
  }
  const totalRuleExclusions = totalNotApplicable + totalSanityBound + totalTukeyOutliers;

  const divider = '='.repeat(100);
  const subDivider = '-'.repeat(100);
  const lines: string[] = [];

  lines.push(divider);
  lines.push(`OUTLIERS & ERRORS LOG — ${options.universeName.toUpperCase()} (FY${fy})`);
  lines.push(divider);
  lines.push(`Generated At             : ${generatedAt}`);
  lines.push(`Target Fiscal Year       : FY${fy}`);
  lines.push(
    `Index Rows / Scanned     : ${options.totalIndexRows} index rows (${options.tickers.length} unique non-financial issuers queried via SEC EDGAR)`
  );
  lines.push(
    `Constituent Exclusions   : ${failedConstituents.length} total (Fetch/Parse Errors: ${fetchErrors.length}, FY${fy} Not Available: ${fyMismatches.length}, Financial Sector: ${financialExclusions.length}, Duplicate Share Class: ${dupExclusions.length})`
  );
  lines.push(
    `Benchmark Exclusions     : ${totalRuleExclusions} total (Tukey Outliers: ${totalTukeyOutliers}, Sanity Bounds: ${totalSanityBound}, N/A or Missing: ${totalNotApplicable})`
  );
  lines.push('');

  lines.push('1. CONSTITUENT-LEVEL ERRORS & EXCLUSIONS');
  lines.push(subDivider);
  if (failedConstituents.length === 0) {
    lines.push(`None — all ${options.tickers.length} constituents loaded cleanly for FY${fy}.`);
  } else {
    lines.push(
      `${padRight('Ticker', 8)} ${padRight('Category', 22)} ${padRight('Available FYs', 26)} Details`
    );
    lines.push(subDivider);
    for (const c of failedConstituents) {
      const catLabel =
        c.status === 'fy_mismatch'
          ? 'FY_NOT_AVAILABLE'
          : c.status === 'financial_sector'
            ? 'FINANCIAL_SECTOR'
            : c.status === 'duplicate_share_class'
              ? 'DUPLICATE_SHARE_CLASS'
              : 'FETCH_ERROR';
      const availStr =
        c.availableFiscalYears.length > 0 ? c.availableFiscalYears.join(', ') : 'None';
      lines.push(
        `${padRight(c.ticker, 8)} ${padRight(catLabel, 22)} ${padRight(availStr, 26)} ${c.message || 'Excluded'}`
      );
    }
  }
  lines.push(subDivider);
  lines.push('');

  lines.push('2. BENCHMARK-LEVEL OUTLIERS, SANITY-BOUND EXCLUSIONS & MISSING VALUES');
  lines.push(subDivider);

  for (const r of ruleSummaries) {
    const signed = r.spec.id === 'eps_growth';
    lines.push(`\nRule ${String(r.spec.ruleNumber).padStart(2, '0')}: ${r.spec.name}`);
    lines.push(
      `  Sanity Bounds : [${r.spec.minPlausible}%, ${r.spec.maxPlausible}%] — ${r.spec.rationale}`
    );
    if (r.tukeyApplied && r.tukeyLowerFence !== null && r.tukeyUpperFence !== null) {
      lines.push(
        `  Tukey Fence   : [${r.tukeyLowerFence.toFixed(1)}%, ${r.tukeyUpperFence.toFixed(1)}%] (1.5 * IQR on n=${r.rawCount} sane observations)`
      );
    } else {
      lines.push(`  Tukey Fence   : Not applied (n < 4 or zero IQR spread)`);
    }

    if (r.excluded.length === 0) {
      lines.push(`  Excluded (0)  : None`);
    } else {
      lines.push(`  Excluded (${r.excluded.length})  :`);
      for (const ex of r.excluded) {
        const tag =
          ex.category === 'tukey_outlier'
            ? 'OUTLIER'
            : ex.category === 'sanity_bound'
              ? 'SANITY '
              : 'MISSING';
        const valPart = ex.value !== null ? `${fmtPct(ex.value, signed)} — ` : '';
        lines.push(`    - [${tag}] ${padRight(ex.ticker, 6)} ${valPart}${ex.reason}`);
      }
    }
  }

  lines.push('');
  lines.push(divider);
  lines.push('End of outliers & errors log.');
  lines.push(divider);
  lines.push('');

  return lines.join('\n');
}

/**
 * Simple global rate-limiter queue so concurrent workers stay well below
 * SEC EDGAR's 10 requests/second fair-access ceiling.
 */
function createRateLimiter(minIntervalMs: number) {
  let nextSlotMs = 0;
  return async function acquireSlot(): Promise<void> {
    if (minIntervalMs <= 0) return;
    const now = Date.now();
    const waitMs = Math.max(0, nextSlotMs - now);
    nextSlotMs = Math.max(now, nextSlotMs) + minIntervalMs;
    if (waitMs > 0) {
      await sleep(waitMs);
    }
  };
}

async function fetchReportWithRetry(
  ticker: string,
  fy: number,
  acquireSlot: () => Promise<void>,
  isFirstFetchForTicker: boolean
) {
  const maxAttempts = 3;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (isFirstFetchForTicker || attempt > 1) {
      await acquireSlot();
    }
    try {
      return await generateCompanyReportCard(ticker, {
        fiscalYearOverride: fy,
        skipBenchmarkFileLookup: true,
      });
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('HTTP 429') ||
        msg.includes('HTTP 500') ||
        msg.includes('HTTP 502') ||
        msg.includes('HTTP 503') ||
        msg.includes('HTTP 504') ||
        msg.includes('timeout') ||
        msg.includes('aborted') ||
        msg.includes('ECONNRESET') ||
        msg.includes('fetch failed');
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await sleep(1000 * attempt * attempt);
    }
  }
  throw lastErr;
}

async function main() {
  const options = await parseCliArgs(process.argv.slice(2));
  const generatedAt = new Date().toISOString();
  const resolvedOutDir = path.resolve(options.outDir);
  fs.mkdirSync(resolvedOutDir, { recursive: true });

  console.log(
    `Scanning ${options.universeName.toUpperCase()} (${options.tickers.length} unique non-financial issuers from ${options.totalIndexRows} index rows) across fiscal years: ${options.years.join(', ')}...`
  );
  console.log(
    `Rate limiting: concurrency=${options.concurrency}, min spacing=${options.delayMs}ms (~${(1000 / Math.max(1, options.delayMs)).toFixed(1)} req/s max)`
  );

  // Preload SEC ticker->CIK directory once before spawning workers
  await loadTickerDirectory();

  const resultsByYear = new Map<number, ConstituentResult[]>();
  for (const fy of options.years) {
    resultsByYear.set(
      fy,
      options.preExcluded.map((p) => ({
        ticker: p.ticker,
        status: p.status,
        companyName: p.companyName,
        cik: p.cik,
        selectedFiscalYear: null,
        availableFiscalYears: [],
        filingPeriodEnd: 'N/A',
        filingDate: 'N/A',
        filingForm: 'N/A',
        message: p.message,
      }))
    );
  }

  const acquireSlot = createRateLimiter(options.delayMs);
  let nextIdx = 0;
  let completedTickers = 0;
  let errorTickers = 0;
  const startedAt = Date.now();

  async function processTicker(ticker: string) {
    // Evaluate ticker-first across all target fiscal years while this issuer's
    // SEC Company Facts JSON is hot in secEdgar.ts's in-memory cache (only 1
    // SEC HTTP request per company across all 5 fiscal years).
    let hardError: string | null = null;

    for (let yIdx = 0; yIdx < options.years.length; yIdx++) {
      const fy = options.years[yIdx];
      const bucket = resultsByYear.get(fy)!;

      if (hardError) {
        bucket.push({
          ticker,
          status: 'error',
          companyName: 'N/A',
          cik: 'N/A',
          selectedFiscalYear: null,
          availableFiscalYears: [],
          filingPeriodEnd: 'N/A',
          filingDate: 'N/A',
          filingForm: 'N/A',
          message: hardError,
        });
        continue;
      }

      try {
        const report = await fetchReportWithRetry(ticker, fy, acquireSlot, yIdx === 0);
        const availableFys = report.incomeStatements.map((s) => s.fiscalYear);

        if (report.sectorNote) {
          bucket.push({
            ticker: report.ticker,
            status: 'financial_sector',
            companyName: report.companyName,
            cik: report.cik,
            selectedFiscalYear: report.selectedFiscalYear,
            availableFiscalYears: availableFys,
            filingPeriodEnd: report.filingPeriodEnd,
            filingDate: report.filingDate,
            filingForm: report.filingForm,
            message: 'Excluded (SEC XBRL): financial-sector filer (no standard COGS/Gross Profit).',
          });
          continue;
        }

        if (report.selectedFiscalYear !== fy) {
          bucket.push({
            ticker: report.ticker,
            status: 'fy_mismatch',
            companyName: report.companyName,
            cik: report.cik,
            selectedFiscalYear: report.selectedFiscalYear,
            availableFiscalYears: availableFys,
            filingPeriodEnd: report.filingPeriodEnd,
            filingDate: report.filingDate,
            filingForm: report.filingForm,
            message: `FY${fy} 10-K not available (available FYs: ${availableFys.join(', ')})`,
          });
          continue;
        }

        bucket.push({
          ticker: report.ticker,
          status: 'ok',
          companyName: report.companyName,
          cik: report.cik,
          selectedFiscalYear: report.selectedFiscalYear,
          availableFiscalYears: availableFys,
          filingPeriodEnd: report.filingPeriodEnd,
          filingDate: report.filingDate,
          filingForm: report.filingForm,
          benchmarks: report.benchmarks.map((b) => ({
            id: b.id,
            status: b.status,
            value: b.value,
            summaryNote: b.summaryNote,
          })),
        });
      } catch (err) {
        hardError = err instanceof Error ? err.message : String(err);
        errorTickers++;
        bucket.push({
          ticker,
          status: 'error',
          companyName: 'N/A',
          cik: 'N/A',
          selectedFiscalYear: null,
          availableFiscalYears: [],
          filingPeriodEnd: 'N/A',
          filingDate: 'N/A',
          filingForm: 'N/A',
          message: hardError,
        });
      }
    }

    completedTickers++;
    if (
      completedTickers % 25 === 0 ||
      completedTickers === options.tickers.length
    ) {
      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
      console.log(
        `  Progress: ${completedTickers}/${options.tickers.length} issuers scanned (${elapsedSec}s elapsed, ${errorTickers} fetch errors)`
      );
    }
  }

  const workers = Array.from({ length: options.concurrency }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= options.tickers.length) break;
      await processTicker(options.tickers[idx]);
    }
  });

  await Promise.all(workers);

  const writtenFiles: string[] = [];

  for (const fy of options.years) {
    const constituents = resultsByYear.get(fy)!;
    const validConstituents = constituents.filter((c) => c.status === 'ok' && c.benchmarks);
    const ruleSummaries = evaluateRuleSummaries(validConstituents);

    const benchFileName = `${options.universeName}_fy${fy}_benchmarks.txt`;
    const logFileName = `${options.universeName}_fy${fy}_outliers_errors.txt`;

    const benchFilePath = path.join(resolvedOutDir, benchFileName);
    const logFilePath = path.join(resolvedOutDir, logFileName);

    fs.writeFileSync(
      benchFilePath,
      buildBenchmarksText(fy, options, generatedAt, constituents, ruleSummaries, logFileName),
      'utf8'
    );
    fs.writeFileSync(
      logFilePath,
      buildOutliersErrorsLogText(fy, options, generatedAt, constituents, ruleSummaries),
      'utf8'
    );

    console.log(
      `  FY${fy}: ${validConstituents.length} issuers loaded cleanly -> ${path.join(options.outDir, benchFileName)}`
    );

    writtenFiles.push(
      path.join(options.outDir, benchFileName),
      path.join(options.outDir, logFileName)
    );
  }

  const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`\nCompleted in ${totalSec}s! Wrote ${writtenFiles.length} output text files:`);
  for (const f of writtenFiles) {
    console.log(`  - ${f}`);
  }
}

main().catch((err) => {
  console.error('Benchmark calculation failed:', err);
  process.exit(1);
});
