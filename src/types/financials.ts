export interface TickerSuggestion {
  ticker: string;
  name: string;
  cik: string;
}

export interface FilingComponent {
  label: string;
  xbrlTag: string;
  value: number;
  unit: 'USD' | 'USD/shares' | 'derived';
  periodStart: string;
  periodEnd: string;
  filedDate: string;
  form: string;
  accessionNumber: string | null;
  secFilingUrl: string | null;
  note?: string;
}

export interface AnnualIncomeStatement {
  fiscalYear: number;
  periodStart: string;
  periodEnd: string;
  filedDate: string;
  form: string;
  accessionNumber: string | null;
  secFilingUrl: string | null;
  revenue: FilingComponent | null;
  costOfRevenue: FilingComponent | null;
  grossProfit: FilingComponent | null;
  sgaExpense: FilingComponent | null;
  sgaSubComponents?: FilingComponent[];
  rdExpense: FilingComponent | null;
  depreciation: FilingComponent | null;
  operatingIncome: FilingComponent | null;
  interestExpense: FilingComponent | null;
  pretaxIncome: FilingComponent | null;
  incomeTaxExpense: FilingComponent | null;
  netIncome: FilingComponent | null;
  epsDiluted: FilingComponent | null;
}

export type BenchmarkRuleId =
  | 'gross_margin'
  | 'sga_margin'
  | 'rd_margin'
  | 'depreciation_margin'
  | 'interest_margin'
  | 'income_tax_rate'
  | 'net_profit_margin'
  | 'eps_growth';

export type BenchmarkDirection = 'higher_is_better' | 'lower_is_better' | 'target_band';

export type BenchmarkStatus = 'pass' | 'watch' | 'fail' | 'not_applicable';

export interface BenchmarkHistoryPoint {
  fiscalYear: number;
  value: number | null;
  rawNumerator?: number | null;
  rawDenominator?: number | null;
  eps?: number | null;
  yoyGrowth?: number | null;
  sp500Range?: [number, number];
  sp500RangeLabel?: string;
}

export interface BenchmarkEvaluation {
  id: BenchmarkRuleId;
  ruleNumber: number;
  name: string;
  shortName: string;
  value: number | null; // Percentage (e.g., 46.21 means 46.21%)
  displayValue: string;
  status: BenchmarkStatus;
  statusLabel: string;
  direction: BenchmarkDirection;
  buffettThreshold: number; // Percentage for the vertical pipe `|`
  buffettThresholdLabel: string;
  buffettTargetBand?: [number, number]; // Optional for Income Tax Rate alignment
  sp500Range: [number, number]; // [low, high] empirical 25th–75th percentile range from data/*.txt
  sp500RangeLabel: string;
  spSampleSize?: number;
  axisDomain: [number, number]; // [min, max] for the clinical reference plot
  axisUnit: '%';
  summaryNote: string;
  buffettRationale: string;
  formulaText: string;
  substitutedFormula: string;
  calculationSteps: string[];
  components: FilingComponent[];
  history: BenchmarkHistoryPoint[];
  consistencySummary?: string;
}

export interface BenchmarkRangeSource {
  universeLabel: string; // e.g., "S&P 10" or "S&P 500"
  fiscalYear: number;
  fileName: string; // e.g., "data/sp10_fy2025_benchmarks.txt"
  constituentsLoaded: number;
  constituentsTotal: number;
}

export interface CompanyReportCard {
  ticker: string;
  companyName: string;
  cik: string;
  selectedFiscalYear: number;
  availableFiscalYears: number[];
  filingPeriodEnd: string;
  filingDate: string;
  filingForm: string;
  secCompanyUrl: string;
  secFilingUrl: string | null;
  retrievedAt: string;
  sectorNote: string | null;
  benchmarkSource: BenchmarkRangeSource;
  summary: {
    passed: number;
    watch: number;
    failed: number;
    notApplicable: number;
    evaluated: number;
    overallGrade: string;
    overallVerdict: string;
  };
  benchmarks: BenchmarkEvaluation[];
  incomeStatements: AnnualIncomeStatement[];
}
