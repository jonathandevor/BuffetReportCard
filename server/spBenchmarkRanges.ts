import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { BenchmarkRangeSource, BenchmarkRuleId } from '../src/types/financials.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');

const RULE_NUMBER_TO_ID: Record<number, BenchmarkRuleId> = {
  1: 'gross_margin',
  2: 'sga_margin',
  3: 'rd_margin',
  4: 'depreciation_margin',
  5: 'interest_margin',
  6: 'income_tax_rate',
  7: 'net_profit_margin',
  8: 'eps_growth',
};

export interface ParsedRuleRange {
  range: [number, number];
  label: string;
  sampleSize: number;
  excludedCount: number;
}

export interface SpBenchmarkDataset {
  source: BenchmarkRangeSource;
  rules: Record<BenchmarkRuleId, ParsedRuleRange>;
}

interface CachedFileEntry {
  mtimeMs: number;
  dataset: SpBenchmarkDataset;
}

const fileParseCache = new Map<string, CachedFileEntry>();

function formatUniverseLabel(rawUniverse: string): string {
  const spMatch = /^sp(\d+)$/i.exec(rawUniverse.trim());
  if (spMatch) {
    return `S&P ${spMatch[1]}`;
  }
  return rawUniverse.toUpperCase();
}

function universePriority(rawUniverse: string): number {
  const spMatch = /^sp(\d+)$/i.exec(rawUniverse.trim());
  if (spMatch) {
    return parseInt(spMatch[1], 10);
  }
  return 0;
}

function formatRangeLabel(ruleId: BenchmarkRuleId, low: number, high: number): string {
  const signed = ruleId === 'eps_growth';
  const fmt = (n: number) => `${signed && n > 0 ? '+' : ''}${n.toFixed(1)}%`;
  return `${fmt(low)} – ${fmt(high)}`;
}

function parseBenchmarkTextFile(
  absolutePath: string,
  universeRaw: string,
  fiscalYearFromName: number
): SpBenchmarkDataset {
  const stat = fs.statSync(absolutePath);
  const cached = fileParseCache.get(absolutePath);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return cached.dataset;
  }

  const content = fs.readFileSync(absolutePath, 'utf8');
  const lines = content.split(/\r?\n/);

  let fiscalYear = fiscalYearFromName;
  let constituentsLoaded = 0;
  let constituentsTotal = 0;

  for (const line of lines) {
    const fyMatch = /^Target Fiscal Year\s*:\s*FY(\d{4})/i.exec(line);
    if (fyMatch) {
      fiscalYear = parseInt(fyMatch[1], 10);
    }
    const constMatch = /^Constituents\s*:\s*(\d+)\s+of\s+(\d+)/i.exec(line);
    if (constMatch) {
      constituentsLoaded = parseInt(constMatch[1], 10);
      constituentsTotal = parseInt(constMatch[2], 10);
    }
  }

  const rules = {} as Record<BenchmarkRuleId, ParsedRuleRange>;

  // Parse summary table rows such as:
  // 01  Gross Profit Margin             10    0   47.8% – 73.4%            63.7%   18.0% – 83.0%     >= 40%
  const rowRegex =
    /^(\d{2})\s+.+?\s+(\d+)\s+(\d+)\s+([+-]?\d+(?:\.\d+)?)%\s*[–-]\s*([+-]?\d+(?:\.\d+)?)%/;

  for (const line of lines) {
    const match = rowRegex.exec(line.trim());
    if (!match) continue;

    const ruleNumber = parseInt(match[1], 10);
    const ruleId = RULE_NUMBER_TO_ID[ruleNumber];
    if (!ruleId) continue;

    const sampleSize = parseInt(match[2], 10);
    const excludedCount = parseInt(match[3], 10);
    const low = parseFloat(match[4]);
    const high = parseFloat(match[5]);

    if (!Number.isFinite(low) || !Number.isFinite(high)) continue;

    rules[ruleId] = {
      range: [low, high],
      label: formatRangeLabel(ruleId, low, high),
      sampleSize,
      excludedCount,
    };
  }

  const missingRules = (Object.values(RULE_NUMBER_TO_ID) as BenchmarkRuleId[]).filter(
    (id) => !rules[id]
  );
  if (missingRules.length > 0) {
    throw new Error(
      `Benchmark text file "${path.basename(absolutePath)}" is missing parsed ranges for: ${missingRules.join(', ')}`
    );
  }

  const dataset: SpBenchmarkDataset = {
    source: {
      universeLabel: formatUniverseLabel(universeRaw),
      fiscalYear,
      fileName: `data/${path.basename(absolutePath)}`,
      constituentsLoaded,
      constituentsTotal,
    },
    rules,
  };

  fileParseCache.set(absolutePath, { mtimeMs: stat.mtimeMs, dataset });
  return dataset;
}

interface DiscoveredBenchmarkFile {
  fileName: string;
  absolutePath: string;
  universeRaw: string;
  fiscalYear: number;
  priority: number;
}

function discoverBenchmarkFiles(): DiscoveredBenchmarkFile[] {
  if (!fs.existsSync(DATA_DIR)) {
    return [];
  }

  const entries = fs.readdirSync(DATA_DIR);
  const discovered: DiscoveredBenchmarkFile[] = [];
  const filePattern = /^([a-z0-9_-]+)_fy(\d{4})_benchmarks\.txt$/i;

  for (const entry of entries) {
    const match = filePattern.exec(entry);
    if (!match) continue;
    const universeRaw = match[1];
    const fiscalYear = parseInt(match[2], 10);
    discovered.push({
      fileName: entry,
      absolutePath: path.join(DATA_DIR, entry),
      universeRaw,
      fiscalYear,
      priority: universePriority(universeRaw),
    });
  }

  return discovered;
}

/**
 * Loads empirical 25th–75th percentile benchmark ranges from the generated
 * `data/*_fy<year>_benchmarks.txt` text files for the requested fiscal year.
 *
 * When multiple universes exist for the same year (e.g., sp10 and sp500),
 * prefers the larger S&P universe. If the requested fiscal year has no direct
 * file (e.g., an older year like FY2021), selects the closest available year
 * file in `data/` and reports that file's actual fiscal year in `source`.
 */
export function getSpBenchmarkDataset(requestedFiscalYear: number): SpBenchmarkDataset {
  const files = discoverBenchmarkFiles();
  if (files.length === 0) {
    throw new Error(
      'No benchmark text files found in data/ (expected files like data/sp10_fy2025_benchmarks.txt). Run `npx tsx data/computeSpBenchmarks.ts` to generate them.'
    );
  }

  // Group by fiscal year, picking highest-priority universe per year
  const bestByYear = new Map<number, DiscoveredBenchmarkFile>();
  for (const file of files) {
    const existing = bestByYear.get(file.fiscalYear);
    if (!existing || file.priority > existing.priority) {
      bestByYear.set(file.fiscalYear, file);
    }
  }

  const exact = bestByYear.get(requestedFiscalYear);
  if (exact) {
    return parseBenchmarkTextFile(exact.absolutePath, exact.universeRaw, exact.fiscalYear);
  }

  // Otherwise choose the closest available fiscal year present in data/
  const sortedYears = Array.from(bestByYear.keys()).sort((a, b) => {
    const diffA = Math.abs(a - requestedFiscalYear);
    const diffB = Math.abs(b - requestedFiscalYear);
    if (diffA !== diffB) return diffA - diffB;
    return b - a; // tie-break toward more recent year
  });

  const nearest = bestByYear.get(sortedYears[0])!;
  return parseBenchmarkTextFile(nearest.absolutePath, nearest.universeRaw, nearest.fiscalYear);
}
