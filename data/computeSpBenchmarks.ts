/**
 * Reusable SEC EDGAR S&P Benchmark Percentile Calculator
 *
 * Uses the application's own SEC XBRL parser (`generateCompanyReportCard`) to
 * download official Form 10-K filings for a list of non-financial S&P
 * constituents across one or more fiscal years (default: 2022–2026 inclusive).
 *
 * For each fiscal year, writes two human-readable text files into `--out-dir`:
 *   1. `<universe>_fy<year>_benchmarks.txt`       — True 25th–75th percentiles, medians, and included values
 *   2. `<universe>_fy<year>_outliers_errors.txt`  — Log of all constituent errors, FY mismatches, N/A values,
 *                                                   sanity-bound exclusions, and Tukey 1.5xIQR outliers
 *
 * Usage examples:
 *   npx tsx data/computeSpBenchmarks.ts
 *   npx tsx data/computeSpBenchmarks.ts --years=2022-2026 --universe=sp10
 *   npx tsx data/computeSpBenchmarks.ts --fy=2025 --tickers=AAPL,MSFT,GOOGL,AMZN
 *   npx tsx data/computeSpBenchmarks.ts --years=2022-2026 --tickers-file=data/sp500_non_financial.txt
 */

import fs from 'fs';
import path from 'path';
import { generateCompanyReportCard } from '../server/secEdgar.ts';
import type { BenchmarkRuleId, CompanyReportCard } from '../src/types/financials.ts';

// Top 10 non-financial S&P 500 constituents by index weight (single share class
// per issuer; Financials such as BRK-B and JPM excluded because banks/insurers
// do not report standard COGS/Gross Profit lines).
const SP10_NON_FINANCIAL_TICKERS: readonly string[] = [
  'NVDA', // NVIDIA Corp. (Information Technology)
  'AAPL', // Apple Inc. (Information Technology)
  'MSFT', // Microsoft Corp. (Information Technology)
  'AMZN', // Amazon.com Inc. (Consumer Discretionary)
  'GOOGL', // Alphabet Inc. (Communication Services)
  'META', // Meta Platforms Inc. (Communication Services)
  'AVGO', // Broadcom Inc. (Information Technology)
  'TSLA', // Tesla Inc. (Consumer Discretionary)
  'LLY', // Eli Lilly and Co. (Health Care)
  'WMT', // Walmart Inc. (Consumer Staples)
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
  status: 'ok' | 'error' | 'fy_mismatch' | 'financial_sector';
  companyName: string;
  cik: string;
  selectedFiscalYear: number | null;
  availableFiscalYears: number[];
  filingPeriodEnd: string;
  filingDate: string;
  filingForm: string;
  message?: string;
  report?: CompanyReportCard;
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
  outDir: string;
  delayMs: number;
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

function parseCliArgs(argv: string[]): CliOptions {
  let years: number[] = [...DEFAULT_YEARS];
  let universe = 'sp10';
  let tickersArg: string | null = null;
  let tickersFileArg: string | null = null;
  let outDir = 'data';
  let delayMs = 250;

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
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: npx tsx data/computeSpBenchmarks.ts [options]',
          '  --years=2022-2026       Fiscal year range or comma list (default: 2022-2026)',
          '  --fy=<year>             Single fiscal year shorthand (e.g. --fy=2025)',
          '  --universe=sp10         Built-in constituent universe (default: sp10)',
          '  --tickers=AAPL,MSFT     Comma-separated tickers override',
          '  --tickers-file=<path>   Newline/comma-separated tickers file (ignores # comments)',
          '  --out-dir=<dir>         Output directory for all text files (default: data)',
          '  --delay-ms=<ms>         Delay between initial SEC EDGAR requests in ms (default: 250)',
        ].join('\n')
      );
      process.exit(0);
    }
  }

  let tickers: string[];
  let universeName: string;

  if (tickersFileArg) {
    const raw = fs.readFileSync(path.resolve(tickersFileArg), 'utf8');
    tickers = raw
      .split(/\r?\n/)
      .map((line) => line.replace(/#.*$/, '').trim())
      .flatMap((line) => line.split(/[,\s]+/))
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    universeName = path.basename(tickersFileArg, path.extname(tickersFileArg));
  } else if (tickersArg) {
    tickers = tickersArg
      .split(',')
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    universeName = `custom_${tickers.length}`;
  } else if (universe === 'sp10') {
    tickers = [...SP10_NON_FINANCIAL_TICKERS];
    universeName = 'sp10';
  } else {
    throw new Error(
      `Unknown --universe="${universe}". Use --universe=sp10, --tickers=..., or --tickers-file=...`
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
    outDir,
    delayMs,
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

function evaluateRuleSummaries(validConstituents: ConstituentResult[]): RuleSummary[] {
  return RULE_SPECS.map((spec) => {
    const saneObservations: Observation[] = [];
    const excluded: ExcludedObservation[] = [];

    for (const c of validConstituents) {
      const report = c.report!;
      const bench = report.benchmarks.find((b) => b.id === spec.id);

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
  const validConstituents = constituents.filter((c) => c.status === 'ok');
  const excludedConstituents = constituents.filter((c) => c.status !== 'ok');

  const divider = '='.repeat(96);
  const subDivider = '-'.repeat(96);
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
    `Constituents       : ${validConstituents.length} of ${options.tickers.length} loaded cleanly (${excludedConstituents.length} excluded/errored)`
  );
  lines.push(`Tickers Requested  : ${options.tickers.join(', ')}`);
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
    `${padRight('#', 3)} ${padRight('Benchmark Rule', 30)} ${padLeft('n', 3)} ${padLeft('Excl', 4)}   ${padRight('25th–75th Pct (IQR)', 21)} ${padLeft('Median', 8)}   ${padRight('Clean Min–Max', 17)} ${padRight('Buffett Rule', 12)}`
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
      `${padRight(String(r.spec.ruleNumber).padStart(2, '0'), 3)} ${padRight(r.spec.name, 30)} ${padLeft(String(r.included.length), 3)} ${padLeft(String(r.excluded.length), 4)}   ${padRight(iqrRange, 21)} ${padLeft(fmtPct(r.median, signed), 8)}   ${padRight(minMax, 17)} ${padRight(r.spec.buffettThresholdLabel, 12)}`
    );
  }
  lines.push(subDivider);
  lines.push('');

  lines.push('2. INCLUDED CONSTITUENTS (SEC EDGAR FORM 10-K FILINGS)');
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
      const sortedStr = r.included
        .map((o) => `${o.ticker}: ${fmtPct(o.value, signed)}`)
        .join(', ');
      lines.push(`  Included (asc): ${sortedStr}`);
    } else {
      lines.push(`  Included (asc): None`);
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
  const failedConstituents = constituents.filter((c) => c.status !== 'ok');
  const fetchErrors = failedConstituents.filter((c) => c.status === 'error');
  const fyMismatches = failedConstituents.filter((c) => c.status === 'fy_mismatch');
  const financialExclusions = failedConstituents.filter((c) => c.status === 'financial_sector');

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

  const divider = '='.repeat(96);
  const subDivider = '-'.repeat(96);
  const lines: string[] = [];

  lines.push(divider);
  lines.push(
    `OUTLIERS & ERRORS LOG — ${options.universeName.toUpperCase()} (FY${fy})`
  );
  lines.push(divider);
  lines.push(`Generated At             : ${generatedAt}`);
  lines.push(`Target Fiscal Year       : FY${fy}`);
  lines.push(`Tickers Scanned          : ${options.tickers.length} (${options.tickers.join(', ')})`);
  lines.push(`Constituent Exclusions   : ${failedConstituents.length} total (Fetch/Parse Errors: ${fetchErrors.length}, FY${fy} Not Available: ${fyMismatches.length}, Financial Sector: ${financialExclusions.length})`);
  lines.push(`Benchmark Exclusions     : ${totalRuleExclusions} total (Tukey Outliers: ${totalTukeyOutliers}, Sanity Bounds: ${totalSanityBound}, N/A or Missing: ${totalNotApplicable})`);
  lines.push('');

  lines.push('1. CONSTITUENT-LEVEL ERRORS & EXCLUSIONS');
  lines.push(subDivider);
  if (failedConstituents.length === 0) {
    lines.push(`None — all ${options.tickers.length} constituents loaded cleanly for FY${fy}.`);
  } else {
    lines.push(
      `${padRight('Ticker', 8)} ${padRight('Category', 18)} ${padRight('Available FYs', 24)} Details`
    );
    lines.push(subDivider);
    for (const c of failedConstituents) {
      const catLabel =
        c.status === 'fy_mismatch'
          ? 'FY_NOT_AVAILABLE'
          : c.status === 'financial_sector'
            ? 'FINANCIAL_SECTOR'
            : 'FETCH_ERROR';
      const availStr =
        c.availableFiscalYears.length > 0 ? c.availableFiscalYears.join(', ') : 'None';
      lines.push(
        `${padRight(c.ticker, 8)} ${padRight(catLabel, 18)} ${padRight(availStr, 24)} ${c.message || 'Excluded'}`
      );
    }
  }
  lines.push(subDivider);
  lines.push('');

  lines.push('2. BENCHMARK-LEVEL OUTLIERS, SANITY-BOUND EXCLUSIONS & MISSING VALUES');
  lines.push(subDivider);

  for (const r of ruleSummaries) {
    const signed = r.spec.id === 'eps_growth';
    lines.push(
      `\nRule ${String(r.spec.ruleNumber).padStart(2, '0')}: ${r.spec.name}`
    );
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

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const generatedAt = new Date().toISOString();
  const resolvedOutDir = path.resolve(options.outDir);
  fs.mkdirSync(resolvedOutDir, { recursive: true });

  console.log(
    `Scanning ${options.universeName.toUpperCase()} (${options.tickers.length} tickers) across fiscal years: ${options.years.join(', ')}...`
  );

  // Track tickers whose SEC EDGAR facts have already been fetched (secEdgar.ts caches
  // company facts in memory for 30 min) and remember hard fetch errors so we don't
  // redundantly re-request failing tickers across every fiscal year.
  const primedTickers = new Set<string>();
  const hardFetchErrors = new Map<string, string>();
  let totalSecRequests = 0;

  const writtenFiles: string[] = [];

  for (const fy of options.years) {
    console.log(`\n--- Evaluating FY${fy} ---`);
    const constituents: ConstituentResult[] = [];

    for (let i = 0; i < options.tickers.length; i++) {
      const ticker = options.tickers[i];

      if (hardFetchErrors.has(ticker)) {
        const message = hardFetchErrors.get(ticker)!;
        console.log(`  [${i + 1}/${options.tickers.length}] ${ticker}: ERROR (cached) — ${message}`);
        constituents.push({
          ticker,
          status: 'error',
          companyName: 'N/A',
          cik: 'N/A',
          selectedFiscalYear: null,
          availableFiscalYears: [],
          filingPeriodEnd: 'N/A',
          filingDate: 'N/A',
          filingForm: 'N/A',
          message,
        });
        continue;
      }

      if (!primedTickers.has(ticker)) {
        if (totalSecRequests > 0 && options.delayMs > 0) {
          await sleep(options.delayMs);
        }
        totalSecRequests++;
      }

      try {
        const report = await generateCompanyReportCard(ticker, {
          fiscalYearOverride: fy,
          skipBenchmarkFileLookup: true,
        });
        primedTickers.add(ticker);
        const availableFys = report.incomeStatements.map((s) => s.fiscalYear);

        if (report.sectorNote) {
          console.log(`  [${i + 1}/${options.tickers.length}] ${report.ticker}: EXCLUDED (Financial sector)`);
          constituents.push({
            ticker: report.ticker,
            status: 'financial_sector',
            companyName: report.companyName,
            cik: report.cik,
            selectedFiscalYear: report.selectedFiscalYear,
            availableFiscalYears: availableFys,
            filingPeriodEnd: report.filingPeriodEnd,
            filingDate: report.filingDate,
            filingForm: report.filingForm,
            message: 'Excluded: financial-sector filer (no standard COGS/Gross Profit).',
          });
          continue;
        }

        if (report.selectedFiscalYear !== fy) {
          const msg = `FY${fy} 10-K not available (available FYs: ${availableFys.join(', ')})`;
          console.log(`  [${i + 1}/${options.tickers.length}] ${report.ticker}: EXCLUDED (${msg})`);
          constituents.push({
            ticker: report.ticker,
            status: 'fy_mismatch',
            companyName: report.companyName,
            cik: report.cik,
            selectedFiscalYear: report.selectedFiscalYear,
            availableFiscalYears: availableFys,
            filingPeriodEnd: report.filingPeriodEnd,
            filingDate: report.filingDate,
            filingForm: report.filingForm,
            message: msg,
          });
          continue;
        }

        console.log(
          `  [${i + 1}/${options.tickers.length}] ${report.ticker} (${report.companyName}): OK — ${report.filingForm} FY${report.selectedFiscalYear} (period ended ${report.filingPeriodEnd})`
        );
        constituents.push({
          ticker: report.ticker,
          status: 'ok',
          companyName: report.companyName,
          cik: report.cik,
          selectedFiscalYear: report.selectedFiscalYear,
          availableFiscalYears: availableFys,
          filingPeriodEnd: report.filingPeriodEnd,
          filingDate: report.filingDate,
          filingForm: report.filingForm,
          report,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        hardFetchErrors.set(ticker, message);
        console.log(`  [${i + 1}/${options.tickers.length}] ${ticker}: ERROR — ${message}`);
        constituents.push({
          ticker,
          status: 'error',
          companyName: 'N/A',
          cik: 'N/A',
          selectedFiscalYear: null,
          availableFiscalYears: [],
          filingPeriodEnd: 'N/A',
          filingDate: 'N/A',
          filingForm: 'N/A',
          message,
        });
      }
    }

    const validConstituents = constituents.filter((c) => c.status === 'ok' && c.report);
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

    writtenFiles.push(
      path.join(options.outDir, benchFileName),
      path.join(options.outDir, logFileName)
    );
  }

  console.log(`\nCompleted! Wrote ${writtenFiles.length} output text files:`);
  for (const f of writtenFiles) {
    console.log(`  - ${f}`);
  }
}

main().catch((err) => {
  console.error('Benchmark calculation failed:', err);
  process.exit(1);
});
