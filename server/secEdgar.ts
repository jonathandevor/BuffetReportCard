import type {
  AnnualIncomeStatement,
  BenchmarkEvaluation,
  BenchmarkHistoryPoint,
  BenchmarkRuleId,
  BenchmarkStatus,
  CompanyReportCard,
  FilingComponent,
  TickerSuggestion,
} from '../src/types/financials.ts';
import { getSpBenchmarkDataset, type SpBenchmarkDataset } from './spBenchmarkRanges.ts';

const SEC_USER_AGENT = 'BuffettReportCard/1.0 (financial-analysis@buffettreportcard.app)';
const TICKER_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const REPORT_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_REPORT_CACHE_ENTRIES = 100;

interface RawSecTickerEntry {
  cik_str: number | string;
  ticker: string;
  title: string;
}

interface RawSecFactItem {
  start?: string;
  end?: string;
  val?: number;
  accn?: string;
  fy?: number;
  fp?: string;
  form?: string;
  filed?: string;
  frame?: string;
}

interface RawSecCompanyFacts {
  cik: number | string;
  entityName: string;
  facts?: {
    'us-gaap'?: Record<
      string,
      {
        label?: string;
        units?: Record<string, RawSecFactItem[]>;
      }
    >;
    'ifrs-full'?: Record<
      string,
      {
        label?: string;
        units?: Record<string, RawSecFactItem[]>;
      }
    >;
  };
}

let tickerDirectoryCache: {
  fetchedAt: number;
  byTicker: Map<string, TickerSuggestion>;
  list: TickerSuggestion[];
} | null = null;

const factsCache = new Map<
  string,
  {
    fetchedAt: number;
    data: RawSecCompanyFacts;
  }
>();

function formatUsd(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e9) {
    return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  }
  if (abs >= 1e6) {
    return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  }
  if (abs >= 1e3) {
    return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  }
  return `${sign}$${abs.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function formatExactUsd(value: number): string {
  const sign = value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function formatPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'N/A';
  return `${value.toFixed(1)}%`;
}

function buildSecFilingUrl(cikPadded: string, accn: string | null): string | null {
  if (!accn || !/^\d{10}-\d{2}-\d{6}$/.test(accn)) return null;
  const cikNum = String(parseInt(cikPadded, 10));
  const accnNoDashes = accn.replace(/-/g, '');
  return `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accnNoDashes}/`;
}

function daysBetween(startIso: string, endIso: string): number {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.round((end - start) / (1000 * 60 * 60 * 24));
}

function fiscalYearFromEndDate(endIso: string): number {
  const year = parseInt(endIso.slice(0, 4), 10);
  const month = parseInt(endIso.slice(5, 7), 10);
  const day = parseInt(endIso.slice(8, 10), 10);
  // 52/53-week calendars ending Jan 1–7 belong to the prior calendar fiscal year
  if (month === 1 && day <= 7) {
    return year - 1;
  }
  return year;
}

async function fetchSecJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      'User-Agent': SEC_USER_AGENT,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`SEC EDGAR returned HTTP ${response.status} for request.`);
  }
  return (await response.json()) as T;
}

export async function loadTickerDirectory(): Promise<{
  byTicker: Map<string, TickerSuggestion>;
  list: TickerSuggestion[];
}> {
  if (tickerDirectoryCache && Date.now() - tickerDirectoryCache.fetchedAt < TICKER_CACHE_TTL_MS) {
    return tickerDirectoryCache;
  }

  const raw = await fetchSecJson<Record<string, RawSecTickerEntry>>(
    'https://www.sec.gov/files/company_tickers.json'
  );

  const byTicker = new Map<string, TickerSuggestion>();
  const list: TickerSuggestion[] = [];

  for (const entry of Object.values(raw)) {
    if (!entry || typeof entry.ticker !== 'string') continue;
    const ticker = entry.ticker.toUpperCase().trim();
    const cik = String(entry.cik_str).replace(/\D/g, '').padStart(10, '0');
    if (!ticker || !/^\d{10}$/.test(cik)) continue;
    const item: TickerSuggestion = {
      ticker,
      name: String(entry.title || ticker).trim(),
      cik,
    };
    if (!byTicker.has(ticker)) {
      byTicker.set(ticker, item);
      list.push(item);
    }
  }

  tickerDirectoryCache = {
    fetchedAt: Date.now(),
    byTicker,
    list,
  };

  return tickerDirectoryCache;
}

export async function searchTickers(query: string): Promise<TickerSuggestion[]> {
  const cleaned = query.trim().toUpperCase();
  if (!cleaned) return [];
  const { list } = await loadTickerDirectory();

  const exactMatches: TickerSuggestion[] = [];
  const prefixMatches: TickerSuggestion[] = [];
  const nameMatches: TickerSuggestion[] = [];

  for (const item of list) {
    if (item.ticker === cleaned) {
      exactMatches.push(item);
    } else if (item.ticker.startsWith(cleaned)) {
      prefixMatches.push(item);
    } else if (item.name.toUpperCase().includes(cleaned)) {
      nameMatches.push(item);
    }
    if (exactMatches.length + prefixMatches.length + nameMatches.length >= 25) {
      // Keep scanning a bit more if we haven't found exact match yet
      if (exactMatches.length > 0 && prefixMatches.length >= 8) break;
    }
  }

  return [...exactMatches, ...prefixMatches, ...nameMatches].slice(0, 8);
}

async function fetchCompanyFacts(cikPadded: string): Promise<RawSecCompanyFacts> {
  if (!/^\d{10}$/.test(cikPadded)) {
    throw new Error('Invalid CIK format.');
  }

  const cached = factsCache.get(cikPadded);
  if (cached && Date.now() - cached.fetchedAt < REPORT_CACHE_TTL_MS) {
    return cached.data;
  }

  const data = await fetchSecJson<RawSecCompanyFacts>(
    `https://data.sec.gov/api/xbrl/companyfacts/CIK${cikPadded}.json`
  );

  if (factsCache.size >= MAX_REPORT_CACHE_ENTRIES) {
    const oldestKey = factsCache.keys().next().value;
    if (oldestKey) factsCache.delete(oldestKey);
  }
  factsCache.set(cikPadded, { fetchedAt: Date.now(), data });
  return data;
}

interface ExtractedAnnualFact {
  tag: string;
  taxonomy: 'us-gaap' | 'ifrs-full';
  value: number;
  unit: 'USD' | 'USD/shares';
  start: string;
  end: string;
  filed: string;
  form: string;
  accn: string | null;
}

const ANNUAL_FORMS = new Set(['10-K', '10-K/A', '20-F', '20-F/A', '40-F']);

function extractAnnualFactsForTags(
  factsRoot: RawSecCompanyFacts['facts'],
  tags: string[],
  unitKey: 'USD' | 'USD/shares',
  taxonomy: 'us-gaap' | 'ifrs-full' = 'us-gaap'
): ExtractedAnnualFact[] {
  const namespace = factsRoot?.[taxonomy];
  if (!namespace) return [];

  const results: ExtractedAnnualFact[] = [];
  for (const tag of tags) {
    const concept = namespace[tag];
    if (!concept?.units) continue;
    const series = concept.units[unitKey];
    if (!Array.isArray(series)) continue;

    for (const item of series) {
      if (
        typeof item.val !== 'number' ||
        !Number.isFinite(item.val) ||
        !item.start ||
        !item.end ||
        !item.form ||
        !ANNUAL_FORMS.has(item.form)
      ) {
        continue;
      }
      const duration = daysBetween(item.start, item.end);
      if (duration < 325 || duration > 395) continue;

      results.push({
        tag,
        taxonomy,
        value: item.val,
        unit: unitKey,
        start: item.start,
        end: item.end,
        filed: item.filed || '',
        form: item.form,
        accn: item.accn || null,
      });
    }
  }
  return results;
}

function pickFactForPeriod(
  factsRoot: RawSecCompanyFacts['facts'],
  tags: string[],
  unitKey: 'USD' | 'USD/shares',
  targetEndDate: string,
  cikPadded: string,
  label: string
): FilingComponent | null {
  const candidates = extractAnnualFactsForTags(factsRoot, tags, unitKey, 'us-gaap');
  const tagOrder = new Map(tags.map((t, idx) => [t, idx]));

  // Match facts whose period end is within 12 days of targetEndDate
  const matched = candidates.filter((c) => Math.abs(daysBetween(c.end, targetEndDate)) <= 12);
  if (matched.length === 0) return null;

  matched.sort((a, b) => {
    const orderDiff = (tagOrder.get(a.tag) ?? 999) - (tagOrder.get(b.tag) ?? 999);
    if (orderDiff !== 0) return orderDiff;
    const distA = Math.abs(daysBetween(a.end, targetEndDate));
    const distB = Math.abs(daysBetween(b.end, targetEndDate));
    if (distA !== distB) return distA - distB;
    return b.filed.localeCompare(a.filed);
  });

  const best = matched[0];
  return {
    label,
    xbrlTag: `${best.taxonomy}:${best.tag}`,
    value: best.value,
    unit: best.unit,
    periodStart: best.start,
    periodEnd: best.end,
    filedDate: best.filed,
    form: best.form,
    accessionNumber: best.accn,
    secFilingUrl: buildSecFilingUrl(cikPadded, best.accn),
  };
}

const REVENUE_TAGS = [
  'RevenueFromContractWithCustomerExcludingAssessedTax',
  'Revenues',
  'SalesRevenueNet',
  'RevenueFromContractWithCustomerIncludingAssessedTax',
  'SalesRevenueGoodsNet',
  'SalesRevenueServicesNet',
  'RevenuesNetOfInterestExpense',
  'InterestAndDividendIncomeOperating',
];

const COGS_TAGS = [
  'CostOfGoodsAndServicesSold',
  'CostOfRevenue',
  'CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization',
  'CostOfGoodsSold',
  'CostOfServices',
];

const GROSS_PROFIT_TAGS = ['GrossProfit'];

const SGA_COMBINED_TAGS = [
  'SellingGeneralAndAdministrativeExpense',
  'OtherSellingGeneralAndAdministrativeExpense',
];

const SELLING_TAGS = ['SellingAndMarketingExpense', 'SellingExpense', 'MarketingAndAdvertisingExpense'];
const GNA_TAGS = ['GeneralAndAdministrativeExpense'];

const RD_TAGS = [
  'ResearchAndDevelopmentExpense',
  'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost',
  'ResearchAndDevelopmentExpenseSoftwareExcludingAcquiredInProcessCost',
];

const DEPRECIATION_TAGS = [
  'DepreciationDepletionAndAmortization',
  'DepreciationAndAmortization',
  'Depreciation',
  'DepreciationAmortizationAndAccretionNet',
  'CostOfGoodsAndServicesSoldDepreciation',
  'PropertyPlantAndEquipmentDepreciation',
];

const OPERATING_INCOME_TAGS = ['OperatingIncomeLoss'];

const INTEREST_EXPENSE_TAGS = [
  'InterestExpense',
  'InterestExpenseNonoperating',
  'InterestExpenseDebt',
  'InterestAndDebtExpense',
  'InterestExpenseOperating',
];

const PRETAX_INCOME_TAGS = [
  'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
  'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments',
];

const INCOME_TAX_TAGS = [
  'IncomeTaxExpenseBenefit',
  'IncomeTaxExpenseBenefitContinuingOperations',
];

const NET_INCOME_TAGS = [
  'NetIncomeLoss',
  'ProfitLoss',
  'NetIncomeLossAvailableToCommonStockholdersBasic',
];

const EPS_TAGS = ['EarningsPerShareDiluted', 'EarningsPerShareBasic'];

function buildAnnualStatements(
  factsRoot: RawSecCompanyFacts['facts'],
  cikPadded: string
): { statements: AnnualIncomeStatement[]; isFinancialSector: boolean } {
  // Discover distinct annual period end dates from Revenue + Net Income
  const anchorFacts = [
    ...extractAnnualFactsForTags(factsRoot, REVENUE_TAGS, 'USD', 'us-gaap'),
    ...extractAnnualFactsForTags(factsRoot, NET_INCOME_TAGS, 'USD', 'us-gaap'),
  ];

  // Cluster period end dates by fiscalYearFromEndDate, picking the most recent endDate per FY
  const periodByFy = new Map<
    number,
    { end: string; start: string; filed: string; form: string; accn: string | null }
  >();

  for (const f of anchorFacts) {
    const fy = fiscalYearFromEndDate(f.end);
    if (fy < 2012 || fy > 2030) continue;
    const existing = periodByFy.get(fy);
    if (!existing || f.filed > existing.filed || (f.filed === existing.filed && f.end > existing.end)) {
      periodByFy.set(fy, {
        end: f.end,
        start: f.start,
        filed: f.filed,
        form: f.form,
        accn: f.accn,
      });
    }
  }

  const sortedFiscalYears = Array.from(periodByFy.keys())
    .sort((a, b) => b - a)
    .slice(0, 8);

  let isFinancialSector = false;
  const statements: AnnualIncomeStatement[] = [];

  for (const fy of sortedFiscalYears) {
    const anchor = periodByFy.get(fy)!;
    const revenue = pickFactForPeriod(factsRoot, REVENUE_TAGS, 'USD', anchor.end, cikPadded, 'Total Revenue');
    const costOfRevenue = pickFactForPeriod(factsRoot, COGS_TAGS, 'USD', anchor.end, cikPadded, 'Cost of Revenue');
    let grossProfit = pickFactForPeriod(factsRoot, GROSS_PROFIT_TAGS, 'USD', anchor.end, cikPadded, 'Gross Profit');

    if (
      revenue &&
      (revenue.xbrlTag.includes('RevenuesNetOfInterestExpense') ||
        revenue.xbrlTag.includes('InterestAndDividendIncomeOperating'))
    ) {
      isFinancialSector = true;
    }

    // Derive Gross Profit if company reports Revenue and COGS separately (e.g., AMZN, airlines)
    if (!grossProfit && revenue && costOfRevenue) {
      grossProfit = {
        label: 'Gross Profit (Derived)',
        xbrlTag: 'derived:Revenue - CostOfRevenue',
        value: revenue.value - costOfRevenue.value,
        unit: 'derived',
        periodStart: revenue.periodStart,
        periodEnd: revenue.periodEnd,
        filedDate: revenue.filedDate,
        form: revenue.form,
        accessionNumber: revenue.accessionNumber,
        secFilingUrl: revenue.secFilingUrl,
        note: `Computed from ${revenue.xbrlTag} minus ${costOfRevenue.xbrlTag}.`,
      };
    }

    // SG&A: Combined tag first, otherwise sum Selling & Marketing + General & Administrative
    let sgaExpense = pickFactForPeriod(
      factsRoot,
      SGA_COMBINED_TAGS,
      'USD',
      anchor.end,
      cikPadded,
      'Selling, General & Administrative Expense'
    );
    let sgaSubComponents: FilingComponent[] | undefined;

    if (!sgaExpense) {
      const selling = pickFactForPeriod(
        factsRoot,
        SELLING_TAGS,
        'USD',
        anchor.end,
        cikPadded,
        'Selling & Marketing Expense'
      );
      const gna = pickFactForPeriod(
        factsRoot,
        GNA_TAGS,
        'USD',
        anchor.end,
        cikPadded,
        'General & Administrative Expense'
      );
      if (selling && gna) {
        sgaSubComponents = [selling, gna];
        sgaExpense = {
          label: 'Total SG&A (Selling + G&A)',
          xbrlTag: 'derived:SellingAndMarketing + GeneralAndAdministrative',
          value: selling.value + gna.value,
          unit: 'derived',
          periodStart: selling.periodStart,
          periodEnd: selling.periodEnd,
          filedDate: selling.filedDate,
          form: selling.form,
          accessionNumber: selling.accessionNumber,
          secFilingUrl: selling.secFilingUrl,
          note: `Company reports Selling & Marketing and G&A on separate income statement lines; summed for Buffett SG&A ratio.`,
        };
      } else if (gna) {
        sgaExpense = gna;
      } else if (selling) {
        sgaExpense = selling;
      }
    }

    const rdExpense = pickFactForPeriod(
      factsRoot,
      RD_TAGS,
      'USD',
      anchor.end,
      cikPadded,
      'Research & Development Expense'
    );
    const depreciation = pickFactForPeriod(
      factsRoot,
      DEPRECIATION_TAGS,
      'USD',
      anchor.end,
      cikPadded,
      'Depreciation & Amortization'
    );
    const operatingIncome = pickFactForPeriod(
      factsRoot,
      OPERATING_INCOME_TAGS,
      'USD',
      anchor.end,
      cikPadded,
      'Operating Income'
    );
    const interestExpense = pickFactForPeriod(
      factsRoot,
      INTEREST_EXPENSE_TAGS,
      'USD',
      anchor.end,
      cikPadded,
      'Interest Expense'
    );
    const incomeTaxExpense = pickFactForPeriod(
      factsRoot,
      INCOME_TAX_TAGS,
      'USD',
      anchor.end,
      cikPadded,
      'Income Tax Expense'
    );
    const netIncome = pickFactForPeriod(
      factsRoot,
      NET_INCOME_TAGS,
      'USD',
      anchor.end,
      cikPadded,
      'Net Income'
    );
    let pretaxIncome = pickFactForPeriod(
      factsRoot,
      PRETAX_INCOME_TAGS,
      'USD',
      anchor.end,
      cikPadded,
      'Income Before Income Taxes'
    );

    if (!pretaxIncome && netIncome && incomeTaxExpense) {
      pretaxIncome = {
        label: 'Pre-Tax Income (Derived)',
        xbrlTag: 'derived:NetIncome + IncomeTaxExpense',
        value: netIncome.value + incomeTaxExpense.value,
        unit: 'derived',
        periodStart: netIncome.periodStart,
        periodEnd: netIncome.periodEnd,
        filedDate: netIncome.filedDate,
        form: netIncome.form,
        accessionNumber: netIncome.accessionNumber,
        secFilingUrl: netIncome.secFilingUrl,
        note: 'Derived as Net Income plus Income Tax Expense when consolidated pre-tax tag is omitted.',
      };
    }

    const epsDiluted = pickFactForPeriod(
      factsRoot,
      EPS_TAGS,
      'USD/shares',
      anchor.end,
      cikPadded,
      'Diluted Earnings Per Share'
    );

    // Require at least Revenue or Net Income to include this fiscal year
    if (!revenue && !netIncome) continue;

    const primaryFiling = revenue || netIncome || operatingIncome;

    statements.push({
      fiscalYear: fy,
      periodStart: primaryFiling?.periodStart || anchor.start,
      periodEnd: primaryFiling?.periodEnd || anchor.end,
      filedDate: primaryFiling?.filedDate || anchor.filed,
      form: primaryFiling?.form || anchor.form,
      accessionNumber: primaryFiling?.accessionNumber || anchor.accn,
      secFilingUrl: primaryFiling?.secFilingUrl || buildSecFilingUrl(cikPadded, anchor.accn),
      revenue,
      costOfRevenue,
      grossProfit,
      sgaExpense,
      sgaSubComponents,
      rdExpense,
      depreciation,
      operatingIncome,
      interestExpense,
      pretaxIncome,
      incomeTaxExpense,
      netIncome,
      epsDiluted,
    });
  }

  return { statements, isFinancialSector };
}

function statusToLabel(status: BenchmarkStatus): string {
  switch (status) {
    case 'pass':
      return 'Meets Rule';
    case 'watch':
      return 'Borderline';
    case 'fail':
      return "Doesn't Meet Rule";
    case 'not_applicable':
      return 'Not Reported';
  }
}

function fitAxisDomain(
  base: [number, number],
  ranges: Array<[number, number] | undefined>
): [number, number] {
  let min = base[0];
  let max = base[1];
  for (const r of ranges) {
    if (!r) continue;
    if (r[0] < min) min = Math.floor(r[0] / 10) * 10;
    if (r[1] > max) max = Math.ceil(r[1] / 10) * 10;
  }
  return [min, max];
}

function createEmptyBenchmarkDataset(fiscalYear: number): SpBenchmarkDataset {
  const emptyRule = { range: [0, 0] as [number, number], label: 'N/A', sampleSize: 0, excludedCount: 0 };
  return {
    source: {
      universeLabel: 'Uncomputed',
      fiscalYear,
      fileName: '',
      constituentsLoaded: 0,
      constituentsTotal: 0,
    },
    rules: {
      gross_margin: emptyRule,
      sga_margin: emptyRule,
      rd_margin: emptyRule,
      depreciation_margin: emptyRule,
      interest_margin: emptyRule,
      income_tax_rate: emptyRule,
      net_profit_margin: emptyRule,
      eps_growth: emptyRule,
    },
  };
}

function evaluateBenchmarks(
  statements: AnnualIncomeStatement[],
  selectedFy: number,
  spDataset: SpBenchmarkDataset,
  skipBenchmarkFileLookup = false
): BenchmarkEvaluation[] {
  const current = statements.find((s) => s.fiscalYear === selectedFy) || statements[0];
  // Up to 5 years ending at selectedFy (ascending for history display)
  const historyWindow = statements
    .filter((s) => s.fiscalYear <= current.fiscalYear)
    .slice(0, 6)
    .reverse();

  const evaluations: BenchmarkEvaluation[] = [];
  const getRange = (id: BenchmarkRuleId) => spDataset.rules[id];

  // Resolve each historical fiscal year's own benchmark range from its respective data/*.txt file
  const datasetByYear = new Map<number, SpBenchmarkDataset>();
  datasetByYear.set(selectedFy, spDataset);
  const getYearRuleRange = (fy: number, id: BenchmarkRuleId) => {
    if (skipBenchmarkFileLookup) {
      return undefined;
    }
    let ds = datasetByYear.get(fy);
    if (!ds) {
      ds = getSpBenchmarkDataset(fy);
      datasetByYear.set(fy, ds);
    }
    return ds.rules[id];
  };

  // 1. Gross Margin (>= 40%)
  {
    const rev = current.revenue;
    const gp = current.grossProfit;
    let value: number | null = null;
    let status: BenchmarkStatus = 'not_applicable';
    let substituted = 'Gross Profit or Revenue not separately reported in 10-K.';
    const steps: string[] = [];
    const components: FilingComponent[] = [];

    if (gp && rev && rev.value > 0) {
      value = (gp.value / rev.value) * 100;
      status = value >= 40 ? 'pass' : value >= 32 ? 'watch' : 'fail';
      substituted = `${formatUsd(gp.value)} ÷ ${formatUsd(rev.value)} × 100 = ${value.toFixed(2)}%`;
      if (gp.unit === 'derived' && current.costOfRevenue) {
        components.push(rev, current.costOfRevenue);
        steps.push(
          `Step 1: Derive Gross Profit = Revenue (${formatExactUsd(rev.value)}) − Cost of Revenue (${formatExactUsd(current.costOfRevenue.value)}) = ${formatExactUsd(gp.value)}.`
        );
        steps.push(
          `Step 2: Divide Gross Profit (${formatExactUsd(gp.value)}) by Total Revenue (${formatExactUsd(rev.value)}) = ${(gp.value / rev.value).toFixed(6)}.`
        );
        steps.push(`Step 3: Multiply by 100 to express as a percentage = ${value.toFixed(2)}%.`);
      } else {
        components.push(gp, rev);
        steps.push(
          `Step 1: Extract audited Gross Profit (${formatExactUsd(gp.value)}) and Total Revenue (${formatExactUsd(rev.value)}) from FY${current.fiscalYear} Form ${current.form}.`
        );
        steps.push(
          `Step 2: Compute Gross Margin = ${formatExactUsd(gp.value)} ÷ ${formatExactUsd(rev.value)} × 100 = ${value.toFixed(2)}%.`
        );
      }
      steps.push(
        `Step 3: Compare ${value.toFixed(1)}% against Buffett's ≥ 40.0% threshold (${value >= 40 ? 'passes moat criterion' : 'below 40% moat threshold'}).`
      );
    }

    const history: BenchmarkHistoryPoint[] = historyWindow.map((st) => {
      const yrRange = getYearRuleRange(st.fiscalYear, 'gross_margin');
      return {
        fiscalYear: st.fiscalYear,
        value:
          st.grossProfit && st.revenue && st.revenue.value > 0
            ? (st.grossProfit.value / st.revenue.value) * 100
            : null,
        rawNumerator: st.grossProfit?.value ?? null,
        rawDenominator: st.revenue?.value ?? null,
        sp500Range: yrRange?.range,
        sp500RangeLabel: yrRange?.label,
      };
    });

    evaluations.push({
      id: 'gross_margin',
      ruleNumber: 1,
      name: 'Gross Profit Margin',
      shortName: 'Gross Margin',
      value,
      displayValue: formatPct(value),
      status,
      statusLabel: statusToLabel(status),
      direction: 'higher_is_better',
      buffettThreshold: 40,
      buffettThresholdLabel: '≥ 40%',
      sp500Range: getRange('gross_margin').range,
      sp500RangeLabel: getRange('gross_margin').label,
      spSampleSize: getRange('gross_margin').sampleSize,
      axisDomain: fitAxisDomain([0, 100], [
        getRange('gross_margin').range,
        ...history.map((h) => h.sp500Range),
      ]),
      axisUnit: '%',
      summaryNote:
        value === null
          ? 'Gross profit is not reported (typical for banks, insurers, or certain financial firms).'
          : value >= 40
            ? 'Strong pricing power above Buffett’s 40% durable moat benchmark.'
            : 'Below 40%, suggesting tighter cost structure or price competition.',
      buffettRationale:
        'Companies with durable competitive advantages can price products well above production cost. Buffett looks for a consistent gross margin of 40% or better; margins under 20% usually indicate a fiercely competitive commodity business.',
      formulaText: 'Gross Profit Margin = (Gross Profit ÷ Total Revenue) × 100',
      substitutedFormula: substituted,
      calculationSteps: steps,
      components,
      history,
    });
  }

  // 2. SG&A Margin (<= 30% of Gross Profit)
  {
    const sga = current.sgaExpense;
    const gp = current.grossProfit;
    let value: number | null = null;
    let status: BenchmarkStatus = 'not_applicable';
    let substituted = 'SG&A Expense or Gross Profit not separately reported.';
    const steps: string[] = [];
    const components: FilingComponent[] = [];

    if (sga && gp && gp.value > 0) {
      value = (sga.value / gp.value) * 100;
      status = value <= 30 ? 'pass' : value <= 55 ? 'watch' : 'fail';
      substituted = `${formatUsd(sga.value)} ÷ ${formatUsd(gp.value)} × 100 = ${value.toFixed(2)}%`;

      if (current.sgaSubComponents && current.sgaSubComponents.length > 0) {
        components.push(...current.sgaSubComponents, gp);
        steps.push(
          `Step 1: Sum separate overhead lines: ${current.sgaSubComponents
            .map((c) => `${c.label} (${formatExactUsd(c.value)})`)
            .join(' + ')} = ${formatExactUsd(sga.value)}.`
        );
      } else {
        components.push(sga, gp);
        steps.push(
          `Step 1: Extract audited SG&A Expense (${formatExactUsd(sga.value)}) and Gross Profit (${formatExactUsd(gp.value)}) from FY${current.fiscalYear} Form ${current.form}.`
        );
      }
      steps.push(
        `Step 2: Compute SG&A % of Gross Profit = ${formatExactUsd(sga.value)} ÷ ${formatExactUsd(gp.value)} × 100 = ${value.toFixed(2)}%.`
      );
      steps.push(
        `Step 3: Compare ${value.toFixed(1)}% against Buffett's ≤ 30.0% disciplined-overhead threshold.`
      );
    }

    const history: BenchmarkHistoryPoint[] = historyWindow.map((st) => {
      const yrRange = getYearRuleRange(st.fiscalYear, 'sga_margin');
      return {
        fiscalYear: st.fiscalYear,
        value:
          st.sgaExpense && st.grossProfit && st.grossProfit.value > 0
            ? (st.sgaExpense.value / st.grossProfit.value) * 100
            : null,
        rawNumerator: st.sgaExpense?.value ?? null,
        rawDenominator: st.grossProfit?.value ?? null,
        sp500Range: yrRange?.range,
        sp500RangeLabel: yrRange?.label,
      };
    });

    evaluations.push({
      id: 'sga_margin',
      ruleNumber: 2,
      name: 'SG&A Margin (% of Gross Profit)',
      shortName: 'SG&A Margin',
      value,
      displayValue: formatPct(value),
      status,
      statusLabel: statusToLabel(status),
      direction: 'lower_is_better',
      buffettThreshold: 30,
      buffettThresholdLabel: '≤ 30%',
      sp500Range: getRange('sga_margin').range,
      sp500RangeLabel: getRange('sga_margin').label,
      spSampleSize: getRange('sga_margin').sampleSize,
      axisDomain: fitAxisDomain([0, 100], [
        getRange('sga_margin').range,
        ...history.map((h) => h.sp500Range),
      ]),
      axisUnit: '%',
      summaryNote:
        value === null
          ? 'SG&A or Gross Profit not separately broken out in 10-K.'
          : value <= 30
            ? 'Disciplined corporate overhead under 30% of gross profit.'
            : value <= 55
              ? 'Moderate overhead; inspect multi-year trend for consistency.'
              : 'Heavy overhead consuming more than half of gross profit.',
      buffettRationale:
        'Selling, General & Administrative expenses cover salaries, marketing, and corporate overhead. Buffett favors businesses keeping SG&A consistently under 30% of gross profit, showing that products sell on reputation rather than relentless overhead.',
      formulaText: 'SG&A Margin = (SG&A Expense ÷ Gross Profit) × 100',
      substitutedFormula: substituted,
      calculationSteps: steps,
      components,
      history,
    });
  }

  // 3. R&D Margin (<= 30% of Gross Profit)
  {
    const rd = current.rdExpense;
    const gp = current.grossProfit;
    let value: number | null = null;
    let status: BenchmarkStatus = 'not_applicable';
    let substituted = 'Gross Profit not reported.';
    const steps: string[] = [];
    const components: FilingComponent[] = [];

    if (gp && gp.value > 0) {
      if (rd) {
        value = (rd.value / gp.value) * 100;
        status = value <= 30 ? 'pass' : value <= 45 ? 'watch' : 'fail';
        substituted = `${formatUsd(rd.value)} ÷ ${formatUsd(gp.value)} × 100 = ${value.toFixed(2)}%`;
        components.push(rd, gp);
        steps.push(
          `Step 1: Extract Research & Development Expense (${formatExactUsd(rd.value)}) and Gross Profit (${formatExactUsd(gp.value)}) from FY${current.fiscalYear} Form ${current.form}.`
        );
        steps.push(
          `Step 2: Compute R&D % of Gross Profit = ${formatExactUsd(rd.value)} ÷ ${formatExactUsd(gp.value)} × 100 = ${value.toFixed(2)}%.`
        );
        steps.push(
          `Step 3: Compare ${value.toFixed(1)}% against Buffett's ≤ 30.0% benchmark (lower R&D indicates a lower obsolescence risk).`
        );
      } else {
        // Non-financial company reporting Gross Profit with zero/immaterial R&D
        value = 0;
        status = 'pass';
        substituted = `$0 (No separate R&D line item in 10-K) ÷ ${formatUsd(gp.value)} × 100 = 0.0%`;
        components.push(gp);
        steps.push(
          `Step 1: Verified SEC Form ${current.form} XBRL facts — no standalone Research & Development expense line is reported (material R&D is $0).`
        );
        steps.push(
          `Step 2: Under Buffett’s framework, businesses that maintain moats without heavy ongoing R&D reinvestment (e.g., Coca-Cola, Costco) score favorably at 0.0%.`
        );
      }
    }

    const history: BenchmarkHistoryPoint[] = historyWindow.map((st) => {
      const yrRange = getYearRuleRange(st.fiscalYear, 'rd_margin');
      return {
        fiscalYear: st.fiscalYear,
        value:
          st.grossProfit && st.grossProfit.value > 0
            ? st.rdExpense
              ? (st.rdExpense.value / st.grossProfit.value) * 100
              : 0
            : null,
        rawNumerator: st.rdExpense?.value ?? 0,
        rawDenominator: st.grossProfit?.value ?? null,
        sp500Range: yrRange?.range,
        sp500RangeLabel: yrRange?.label,
      };
    });

    evaluations.push({
      id: 'rd_margin',
      ruleNumber: 3,
      name: 'R&D Margin (% of Gross Profit)',
      shortName: 'R&D Margin',
      value,
      displayValue: formatPct(value),
      status,
      statusLabel: statusToLabel(status),
      direction: 'lower_is_better',
      buffettThreshold: 30,
      buffettThresholdLabel: '≤ 30%',
      sp500Range: getRange('rd_margin').range,
      sp500RangeLabel: getRange('rd_margin').label,
      spSampleSize: getRange('rd_margin').sampleSize,
      axisDomain: fitAxisDomain([0, 60], [
        getRange('rd_margin').range,
        ...history.map((h) => h.sp500Range),
      ]),
      axisUnit: '%',
      summaryNote:
        value === null
          ? 'Gross profit unavailable to compute R&D ratio.'
          : !rd
            ? 'No standalone R&D expense reported — minimal technological obsolescence risk.'
            : value <= 30
              ? 'Manageable R&D reinvestment relative to gross profit.'
              : 'High R&D burden indicating constant reinvention required to defend share.',
      buffettRationale:
        'Companies forced to pour a large fraction of gross profit into R&D risk seeing their competitive advantage expire when patents lapse or technology shifts. Buffett prefers low R&D demands (30% or lower of gross profit).',
      formulaText: 'R&D Margin = (Research & Development Expense ÷ Gross Profit) × 100',
      substitutedFormula: substituted,
      calculationSteps: steps,
      components,
      history,
    });
  }

  // 4. Depreciation Margin (<= 10% of Gross Profit)
  {
    const dep = current.depreciation;
    const gp = current.grossProfit;
    let value: number | null = null;
    let status: BenchmarkStatus = 'not_applicable';
    let substituted = 'Depreciation or Gross Profit not separately tagged in 10-K.';
    const steps: string[] = [];
    const components: FilingComponent[] = [];

    if (dep && gp && gp.value > 0) {
      value = (dep.value / gp.value) * 100;
      status = value <= 10 ? 'pass' : value <= 18 ? 'watch' : 'fail';
      substituted = `${formatUsd(dep.value)} ÷ ${formatUsd(gp.value)} × 100 = ${value.toFixed(2)}%`;
      components.push(dep, gp);
      steps.push(
        `Step 1: Extract Depreciation & Amortization (${formatExactUsd(dep.value)}) and Gross Profit (${formatExactUsd(gp.value)}) from FY${current.fiscalYear} Form ${current.form}.`
      );
      steps.push(
        `Step 2: Compute Depreciation % of Gross Profit = ${formatExactUsd(dep.value)} ÷ ${formatExactUsd(gp.value)} × 100 = ${value.toFixed(2)}%.`
      );
      steps.push(
        `Step 3: Compare ${value.toFixed(1)}% against Buffett's ≤ 10.0% capital-light threshold.`
      );
    }

    const history: BenchmarkHistoryPoint[] = historyWindow.map((st) => {
      const yrRange = getYearRuleRange(st.fiscalYear, 'depreciation_margin');
      return {
        fiscalYear: st.fiscalYear,
        value:
          st.depreciation && st.grossProfit && st.grossProfit.value > 0
            ? (st.depreciation.value / st.grossProfit.value) * 100
            : null,
        rawNumerator: st.depreciation?.value ?? null,
        rawDenominator: st.grossProfit?.value ?? null,
        sp500Range: yrRange?.range,
        sp500RangeLabel: yrRange?.label,
      };
    });

    evaluations.push({
      id: 'depreciation_margin',
      ruleNumber: 4,
      name: 'Depreciation Margin (% of Gross Profit)',
      shortName: 'Depreciation',
      value,
      displayValue: formatPct(value),
      status,
      statusLabel: statusToLabel(status),
      direction: 'lower_is_better',
      buffettThreshold: 10,
      buffettThresholdLabel: '≤ 10%',
      sp500Range: getRange('depreciation_margin').range,
      sp500RangeLabel: getRange('depreciation_margin').label,
      spSampleSize: getRange('depreciation_margin').sampleSize,
      axisDomain: fitAxisDomain([0, 40], [
        getRange('depreciation_margin').range,
        ...history.map((h) => h.sp500Range),
      ]),
      axisUnit: '%',
      summaryNote:
        value === null
          ? 'Depreciation & Amortization not separately tagged for this period.'
          : value <= 10
            ? 'Capital-light profile; equipment wear consumes ≤ 10% of gross profit.'
            : value <= 18
              ? 'Moderate capital intensity relative to gross profit.'
              : 'Heavy capital equipment depreciation weighing on owner earnings.',
      buffettRationale:
        'Unlike EBITDA promoters, Buffett treats depreciation as a very real economic cost because machinery and plants eventually need replacement. Companies with durable advantages typically keep depreciation at 10% or less of gross profit.',
      formulaText: 'Depreciation Margin = (Depreciation & Amortization ÷ Gross Profit) × 100',
      substitutedFormula: substituted,
      calculationSteps: steps,
      components,
      history,
    });
  }

  // 5. Interest Expense Margin (<= 15% of Operating Income)
  {
    const interest = current.interestExpense;
    const opInc = current.operatingIncome;
    let value: number | null = null;
    let status: BenchmarkStatus = 'not_applicable';
    let substituted = 'Operating Income not reported.';
    const steps: string[] = [];
    const components: FilingComponent[] = [];

    if (opInc) {
      if (opInc.value <= 0) {
        status = 'fail';
        value = null;
        substituted = `Operating Income is negative (${formatUsd(opInc.value)}); interest coverage is impaired.`;
        components.push(opInc);
        if (interest) components.push(interest);
        steps.push(
          `Step 1: Operating Income is ${formatExactUsd(opInc.value)}, meaning core operations did not cover operating expenses or debt service.`
        );
      } else if (interest) {
        const interestAbs = Math.abs(interest.value);
        value = (interestAbs / opInc.value) * 100;
        status = value <= 15 ? 'pass' : value <= 25 ? 'watch' : 'fail';
        substituted = `${formatUsd(interestAbs)} ÷ ${formatUsd(opInc.value)} × 100 = ${value.toFixed(2)}%`;
        components.push(interest, opInc);
        steps.push(
          `Step 1: Extract audited Interest Expense (${formatExactUsd(interestAbs)}) and Operating Income (${formatExactUsd(opInc.value)}) from FY${current.fiscalYear} Form ${current.form}.`
        );
        steps.push(
          `Step 2: Compute Interest % of Operating Income = ${formatExactUsd(interestAbs)} ÷ ${formatExactUsd(opInc.value)} × 100 = ${value.toFixed(2)}%.`
        );
        steps.push(
          `Step 3: Compare ${value.toFixed(1)}% against Buffett's ≤ 15.0% modest-debt benchmark.`
        );
      } else {
        value = 0;
        status = 'pass';
        substituted = `$0 (No separate interest expense reported) ÷ ${formatUsd(opInc.value)} × 100 = 0.0%`;
        components.push(opInc);
        steps.push(
          `Step 1: Operating Income is ${formatExactUsd(opInc.value)} and no standalone Interest Expense was reported in the FY${current.fiscalYear} Form ${current.form}.`
        );
        steps.push(`Step 2: Immaterial debt service burden (0.0%) passes Buffett's ≤ 15% threshold.`);
      }
    }

    const history: BenchmarkHistoryPoint[] = historyWindow.map((st) => {
      const yrRange = getYearRuleRange(st.fiscalYear, 'interest_margin');
      return {
        fiscalYear: st.fiscalYear,
        value:
          st.operatingIncome && st.operatingIncome.value > 0
            ? st.interestExpense
              ? (Math.abs(st.interestExpense.value) / st.operatingIncome.value) * 100
              : 0
            : null,
        rawNumerator: st.interestExpense ? Math.abs(st.interestExpense.value) : 0,
        rawDenominator: st.operatingIncome?.value ?? null,
        sp500Range: yrRange?.range,
        sp500RangeLabel: yrRange?.label,
      };
    });

    evaluations.push({
      id: 'interest_margin',
      ruleNumber: 5,
      name: 'Interest Expense (% of Operating Income)',
      shortName: 'Interest Margin',
      value,
      displayValue: opInc && opInc.value <= 0 ? 'Neg. OpInc' : formatPct(value),
      status,
      statusLabel: statusToLabel(status),
      direction: 'lower_is_better',
      buffettThreshold: 15,
      buffettThresholdLabel: '≤ 15%',
      sp500Range: getRange('interest_margin').range,
      sp500RangeLabel: getRange('interest_margin').label,
      spSampleSize: getRange('interest_margin').sampleSize,
      axisDomain: fitAxisDomain([0, 50], [
        getRange('interest_margin').range,
        ...history.map((h) => h.sp500Range),
      ]),
      axisUnit: '%',
      summaryNote:
        opInc && opInc.value <= 0
          ? 'Negative operating income indicates operational strain.'
          : value === null
            ? 'Operating income not reported in standard non-financial format.'
            : value <= 15
              ? 'Conservative debt load; interest takes ≤ 15% of operating profit.'
              : 'Elevated interest expense relative to operating earnings.',
      buffettRationale:
        'Companies with durable moats generate enough cash to fund growth without heavy leverage. Buffett looks for non-financial firms paying 15% or less of operating income toward interest expense.',
      formulaText: 'Interest Expense Margin = (Interest Expense ÷ Operating Income) × 100',
      substitutedFormula: substituted,
      calculationSteps: steps,
      components,
      history,
    });
  }

  // 6. Income Tax Rate (Aligned with ~21% US statutory corporate rate)
  {
    const tax = current.incomeTaxExpense;
    const pretax = current.pretaxIncome;
    let value: number | null = null;
    let status: BenchmarkStatus = 'not_applicable';
    let substituted = 'Pre-tax income or income tax expense not reported.';
    const steps: string[] = [];
    const components: FilingComponent[] = [];

    if (tax && pretax) {
      if (pretax.value <= 0) {
        status = 'fail';
        value = null;
        substituted = `Pre-tax income is negative (${formatUsd(pretax.value)}); effective tax rate is not meaningful.`;
        components.push(tax, pretax);
        steps.push(
          `Step 1: Company reported a pre-tax loss of ${formatExactUsd(pretax.value)} with tax provision of ${formatExactUsd(tax.value)}.`
        );
      } else {
        value = (tax.value / pretax.value) * 100;
        // Standard corporate effective tax rate aligns near 21% US statutory rate (15%–28% pass, 10%–33% watch)
        if (value >= 15 && value <= 28) {
          status = 'pass';
        } else if (value >= 10 && value <= 33) {
          status = 'watch';
        } else {
          status = 'fail';
        }
        substituted = `${formatUsd(tax.value)} ÷ ${formatUsd(pretax.value)} × 100 = ${value.toFixed(2)}%`;
        components.push(tax, pretax);
        steps.push(
          `Step 1: Extract Income Tax Expense (${formatExactUsd(tax.value)}) and Pre-Tax Income (${formatExactUsd(pretax.value)}) from FY${current.fiscalYear} Form ${current.form}.`
        );
        steps.push(
          `Step 2: Compute Effective Tax Rate = ${formatExactUsd(tax.value)} ÷ ${formatExactUsd(pretax.value)} × 100 = ${value.toFixed(2)}%.`
        );
        steps.push(
          `Step 3: Compare ${value.toFixed(1)}% against the 21.0% US statutory corporate rate (healthy alignment zone: 15% – 28%).`
        );
      }
    }

    const history: BenchmarkHistoryPoint[] = historyWindow.map((st) => {
      const yrRange = getYearRuleRange(st.fiscalYear, 'income_tax_rate');
      return {
        fiscalYear: st.fiscalYear,
        value:
          st.incomeTaxExpense && st.pretaxIncome && st.pretaxIncome.value > 0
            ? (st.incomeTaxExpense.value / st.pretaxIncome.value) * 100
            : null,
        rawNumerator: st.incomeTaxExpense?.value ?? null,
        rawDenominator: st.pretaxIncome?.value ?? null,
        sp500Range: yrRange?.range,
        sp500RangeLabel: yrRange?.label,
      };
    });

    evaluations.push({
      id: 'income_tax_rate',
      ruleNumber: 6,
      name: 'Effective Income Tax Rate',
      shortName: 'Income Tax Rate',
      value,
      displayValue: pretax && pretax.value <= 0 ? 'Loss' : formatPct(value),
      status,
      statusLabel: statusToLabel(status),
      direction: 'target_band',
      buffettThreshold: 21,
      buffettThresholdLabel: '15%\u2009-\u200928%',
      buffettTargetBand: [15, 28],
      sp500Range: getRange('income_tax_rate').range,
      sp500RangeLabel: getRange('income_tax_rate').label,
      spSampleSize: getRange('income_tax_rate').sampleSize,
      axisDomain: fitAxisDomain([0, 45], [
        getRange('income_tax_rate').range,
        ...history.map((h) => h.sp500Range),
      ]),
      axisUnit: '%',
      summaryNote:
        pretax && pretax.value <= 0
          ? 'Pre-tax loss prevents meaningful tax alignment verification.'
          : value === null
            ? 'Tax expense or pre-tax earnings unavailable.'
            : status === 'pass'
              ? 'Effective tax rate aligns closely with the 21% US statutory corporate rate.'
              : value < 15
                ? 'Unusually low effective tax rate — verify one-time credits, foreign tax shelters, or deferred tax adjustments.'
                : 'Elevated effective tax rate — check for one-time repatriation charges or non-deductible items.',
      buffettRationale:
        'Buffett views paying full statutory taxes as a sanity check on earnings honesty. Consistently paying close to the standard corporate rate (~21% post-2017 US TCJA) confirms real economic profits rather than aggressive tax engineering.',
      formulaText: 'Effective Tax Rate = (Income Tax Expense ÷ Pre-Tax Income) × 100',
      substitutedFormula: substituted,
      calculationSteps: steps,
      components,
      history,
    });
  }

  // 7. Net Profit Margin (>= 20%)
  {
    const net = current.netIncome;
    const rev = current.revenue;
    let value: number | null = null;
    let status: BenchmarkStatus = 'not_applicable';
    let substituted = 'Net Income or Total Revenue not reported.';
    const steps: string[] = [];
    const components: FilingComponent[] = [];

    if (net && rev && rev.value > 0) {
      value = (net.value / rev.value) * 100;
      status = value >= 20 ? 'pass' : value >= 10 ? 'watch' : 'fail';
      substituted = `${formatUsd(net.value)} ÷ ${formatUsd(rev.value)} × 100 = ${value.toFixed(2)}%`;
      components.push(net, rev);
      steps.push(
        `Step 1: Extract audited Net Income (${formatExactUsd(net.value)}) and Total Revenue (${formatExactUsd(rev.value)}) from FY${current.fiscalYear} Form ${current.form}.`
      );
      steps.push(
        `Step 2: Compute Net Profit Margin = ${formatExactUsd(net.value)} ÷ ${formatExactUsd(rev.value)} × 100 = ${value.toFixed(2)}%.`
      );
      steps.push(
        `Step 3: Compare ${value.toFixed(1)}% against Buffett's ≥ 20.0% top-tier profitability benchmark.`
      );
    }

    const history: BenchmarkHistoryPoint[] = historyWindow.map((st) => {
      const yrRange = getYearRuleRange(st.fiscalYear, 'net_profit_margin');
      return {
        fiscalYear: st.fiscalYear,
        value:
          st.netIncome && st.revenue && st.revenue.value > 0
            ? (st.netIncome.value / st.revenue.value) * 100
            : null,
        rawNumerator: st.netIncome?.value ?? null,
        rawDenominator: st.revenue?.value ?? null,
        sp500Range: yrRange?.range,
        sp500RangeLabel: yrRange?.label,
      };
    });

    evaluations.push({
      id: 'net_profit_margin',
      ruleNumber: 7,
      name: 'Net Profit Margin',
      shortName: 'Net Margin',
      value,
      displayValue: formatPct(value),
      status,
      statusLabel: statusToLabel(status),
      direction: 'higher_is_better',
      buffettThreshold: 20,
      buffettThresholdLabel: '≥ 20%',
      sp500Range: getRange('net_profit_margin').range,
      sp500RangeLabel: getRange('net_profit_margin').label,
      spSampleSize: getRange('net_profit_margin').sampleSize,
      axisDomain: fitAxisDomain([-10, 50], [
        getRange('net_profit_margin').range,
        ...history.map((h) => h.sp500Range),
      ]),
      axisUnit: '%',
      summaryNote:
        value === null
          ? 'Revenue or Net Income unavailable.'
          : value >= 20
            ? 'Top-tier bottom-line conversion at or above Buffett’s 20% benchmark.'
            : value >= 10
              ? 'Solid profitability, though below the 20% elite moat tier.'
              : 'Thin net margin under 10%, leaving less cushion during downturns.',
      buffettRationale:
        'A sustained net margin of 20% or higher proves that strong gross margins survive overhead, R&D, depreciation, interest, and taxes to reach shareholders at the bottom line.',
      formulaText: 'Net Profit Margin = (Net Income ÷ Total Revenue) × 100',
      substitutedFormula: substituted,
      calculationSteps: steps,
      components,
      history,
    });
  }

  // 8. EPS Growth (Consistent multi-year CAGR >= 10%)
  {
    const epsPoints = historyWindow
      .filter((st) => st.epsDiluted !== null)
      .map((st) => ({
        fiscalYear: st.fiscalYear,
        eps: st.epsDiluted!.value,
        component: st.epsDiluted!,
      }));

    let value: number | null = null;
    let status: BenchmarkStatus = 'not_applicable';
    let substituted = 'Insufficient multi-year EPS history in SEC EDGAR filings.';
    let consistencySummary = '';
    const steps: string[] = [];
    const components: FilingComponent[] = [];

    const history: BenchmarkHistoryPoint[] = epsPoints.map((pt, idx) => {
      const prev = idx > 0 ? epsPoints[idx - 1] : null;
      const yoy =
        prev && prev.eps > 0 ? ((pt.eps - prev.eps) / Math.abs(prev.eps)) * 100 : null;
      const yrRange = getYearRuleRange(pt.fiscalYear, 'eps_growth');
      return {
        fiscalYear: pt.fiscalYear,
        value: yoy,
        eps: pt.eps,
        yoyGrowth: yoy,
        sp500Range: yrRange?.range,
        sp500RangeLabel: yrRange?.label,
      };
    });

    if (epsPoints.length >= 2) {
      const first = epsPoints[0];
      const last = epsPoints[epsPoints.length - 1];
      const years = Math.max(1, last.fiscalYear - first.fiscalYear);

      // Measure year-over-year consistency
      let positiveSteps = 0;
      const totalSteps = epsPoints.length - 1;
      for (let i = 1; i < epsPoints.length; i++) {
        if (epsPoints[i].eps > epsPoints[i - 1].eps) {
          positiveSteps++;
        }
      }
      const consistencyRatio = positiveSteps / totalSteps;
      consistencySummary = `${positiveSteps} of ${totalSteps} annual periods showed EPS growth (FY${first.fiscalYear}–FY${last.fiscalYear})`;

      components.push(first.component, last.component);

      if (first.eps > 0 && last.eps > 0) {
        value = (Math.pow(last.eps / first.eps, 1 / years) - 1) * 100;
        if (value >= 10 && consistencyRatio >= 0.6) {
          status = 'pass';
        } else if (value >= 5 || (value >= 10 && consistencyRatio < 0.6)) {
          status = 'watch';
        } else {
          status = 'fail';
        }
        substituted = `(($${last.eps.toFixed(2)} ÷ $${first.eps.toFixed(2)})^(1/${years}) − 1) × 100 = ${value.toFixed(2)}%/yr`;
        steps.push(
          `Step 1: Collect audited Diluted EPS from FY${first.fiscalYear} ($${first.eps.toFixed(2)}) through FY${last.fiscalYear} ($${last.eps.toFixed(2)}) across ${years} compounding year${years === 1 ? '' : 's'}.`
        );
        steps.push(
          `Step 2: Compute ${years}-Year EPS CAGR = ((${last.eps.toFixed(2)} ÷ ${first.eps.toFixed(2)})^(1/${years}) − 1) × 100 = ${value.toFixed(2)}% annualized.`
        );
        steps.push(
          `Step 3: Check multi-year consistency — ${consistencySummary}. Buffett favors steady upward compounding over single-year spikes.`
        );
      } else {
        // Fallback when base or ending EPS is negative/zero
        status = last.eps <= 0 ? 'fail' : 'watch';
        value = null;
        substituted = `FY${first.fiscalYear} EPS ($${first.eps.toFixed(2)}) to FY${last.fiscalYear} EPS ($${last.eps.toFixed(2)}) — CAGR undefined due to negative/zero EPS.`;
        steps.push(
          `Step 1: Diluted EPS ranged from $${first.eps.toFixed(2)} (FY${first.fiscalYear}) to $${last.eps.toFixed(2)} (FY${last.fiscalYear}).`
        );
        steps.push(
          `Step 2: Standard compound annual growth rate (CAGR) is undefined when starting or ending EPS is zero or negative, signaling earnings volatility.`
        );
      }
    }

    evaluations.push({
      id: 'eps_growth',
      ruleNumber: 8,
      name: 'EPS Growth (Multi-Year CAGR)',
      shortName: 'EPS Growth',
      value,
      displayValue: value !== null ? `${value >= 0 ? '+' : ''}${value.toFixed(1)}%/yr` : 'Volatile',
      status,
      statusLabel: statusToLabel(status),
      direction: 'higher_is_better',
      buffettThreshold: 10,
      buffettThresholdLabel: '≥ 10%/yr',
      sp500Range: getRange('eps_growth').range,
      sp500RangeLabel: getRange('eps_growth').label,
      spSampleSize: getRange('eps_growth').sampleSize,
      axisDomain: fitAxisDomain([-20, 40], [
        getRange('eps_growth').range,
        ...history.map((h) => h.sp500Range),
      ]),
      axisUnit: '%',
      summaryNote:
        value === null
          ? 'Negative or insufficient EPS history — inconsistent earnings trajectory.'
          : status === 'pass'
            ? `Consistent long-term EPS compounding (${consistencySummary}).`
            : status === 'watch'
              ? `Moderate or uneven EPS growth (${consistencySummary}).`
              : `Slow or declining multi-year EPS (${consistencySummary}).`,
      buffettRationale:
        'Buffett looks for a steady, upward-sloping multi-year EPS staircase (ideally compounding 10%+ per year) rather than erratic boom-and-bust spikes that reveal cyclicality.',
      formulaText: 'EPS CAGR = ((Ending Diluted EPS ÷ Starting Diluted EPS)^(1 ÷ Years) − 1) × 100',
      substitutedFormula: substituted,
      calculationSteps: steps,
      components,
      history,
      consistencySummary,
    });
  }

  return evaluations;
}

function computeSummary(benchmarks: BenchmarkEvaluation[]): CompanyReportCard['summary'] {
  const passed = benchmarks.filter((b) => b.status === 'pass').length;
  const watch = benchmarks.filter((b) => b.status === 'watch').length;
  const failed = benchmarks.filter((b) => b.status === 'fail').length;
  const notApplicable = benchmarks.filter((b) => b.status === 'not_applicable').length;
  const evaluated = benchmarks.length - notApplicable;

  const scoreRatio = evaluated > 0 ? (passed + watch * 0.5) / evaluated : 0;

  let overallGrade = 'C';
  let overallVerdict = 'Mixed Competitive Profile';

  if (evaluated === 0) {
    overallGrade = 'N/A';
    overallVerdict = 'Insufficient Standard GAAP Lines';
  } else if (scoreRatio >= 0.85 && passed >= 6) {
    overallGrade = 'A';
    overallVerdict = 'Durable Competitive Advantage Profile';
  } else if (scoreRatio >= 0.7) {
    overallGrade = 'B+';
    overallVerdict = 'Strong Quality Business';
  } else if (scoreRatio >= 0.55) {
    overallGrade = 'B-';
    overallVerdict = 'Selective Quality / Watch Overhead';
  } else if (scoreRatio >= 0.4) {
    overallGrade = 'C';
    overallVerdict = 'Competitive Pressure Evident';
  } else {
    overallGrade = 'D';
    overallVerdict = 'Capital-Intensive or Cyclical Profile';
  }

  return {
    passed,
    watch,
    failed,
    notApplicable,
    evaluated,
    overallGrade,
    overallVerdict,
  };
}

export async function generateCompanyReportCard(
  rawTicker: string,
  requestedFiscalYear?: number,
  options?: { skipBenchmarkFileLookup?: boolean }
): Promise<CompanyReportCard> {
  const ticker = rawTicker.trim().toUpperCase();
  if (!/^[A-Z0-9.-]{1,10}$/.test(ticker)) {
    throw new Error('Please enter a valid US stock ticker symbol (e.g., AAPL, KO, MSFT, BRK-B).');
  }

  const { byTicker } = await loadTickerDirectory();
  // Support both BRK.B and BRK-B conventions
  const match =
    byTicker.get(ticker) ||
    byTicker.get(ticker.replace(/\./g, '-')) ||
    byTicker.get(ticker.replace(/-/g, '.'));

  if (!match) {
    throw new Error(
      `Ticker "${ticker}" was not found in the SEC EDGAR public company directory. Try a US-listed ticker such as AAPL, KO, MSFT, or COST.`
    );
  }

  const companyFacts = await fetchCompanyFacts(match.cik);
  const { statements, isFinancialSector } = buildAnnualStatements(companyFacts.facts, match.cik);

  if (statements.length === 0) {
    throw new Error(
      `No audited US-GAAP annual (10-K) income statement filings were found in SEC EDGAR XBRL for ${match.ticker} (${match.name}). Foreign ADRs filing under IFRS may not expose standard US-GAAP tags.`
    );
  }

  const availableFiscalYears = statements.slice(0, 5).map((s) => s.fiscalYear);
  const selectedFiscalYear =
    requestedFiscalYear && availableFiscalYears.includes(requestedFiscalYear)
      ? requestedFiscalYear
      : availableFiscalYears[0];

  const selectedStatement =
    statements.find((s) => s.fiscalYear === selectedFiscalYear) || statements[0];

  const spDataset = options?.skipBenchmarkFileLookup
    ? createEmptyBenchmarkDataset(selectedFiscalYear)
    : getSpBenchmarkDataset(selectedFiscalYear);

  const benchmarks = evaluateBenchmarks(
    statements,
    selectedFiscalYear,
    spDataset,
    Boolean(options?.skipBenchmarkFileLookup)
  );
  const summary = computeSummary(benchmarks);

  const sectorNote = isFinancialSector
    ? 'Financial institutions (banks, insurers, brokerages) report net interest income rather than standard Cost of Goods Sold and Gross Profit; margin benchmarks relying on Gross Profit may show as Not Reported.'
    : null;

  return {
    ticker: match.ticker,
    companyName: companyFacts.entityName || match.name,
    cik: match.cik,
    selectedFiscalYear,
    availableFiscalYears,
    filingPeriodEnd: selectedStatement.periodEnd,
    filingDate: selectedStatement.filedDate,
    filingForm: selectedStatement.form,
    secCompanyUrl: `https://www.sec.gov/edgar/browse/?CIK=${match.cik}`,
    secFilingUrl: selectedStatement.secFilingUrl,
    retrievedAt: new Date().toISOString(),
    sectorNote,
    benchmarkSource: spDataset.source,
    summary,
    benchmarks,
    incomeStatements: statements.slice(0, 5),
  };
}
