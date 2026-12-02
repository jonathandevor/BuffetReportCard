import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ExternalLink,
  Printer,
  Search,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type {
  BenchmarkEvaluation,
  BenchmarkRuleId,
  CompanyReportCard,
  TickerSuggestion,
} from './types/financials';
import {
  DiagnosticRangePlot,
  evaluateHistoricalStatus,
} from './components/DiagnosticRangePlot';
import { VerificationModal } from './components/VerificationModal';
import { IncomeStatementTable } from './components/IncomeStatementTable';
import { MethodologySection } from './components/MethodologySection';
import { exportReportPdf } from './utils/exportReportPdf';

const QUICK_TICKERS: Array<{ ticker: string; label: string }> = [
  { ticker: 'AAPL', label: 'Apple' },
  { ticker: 'KO', label: 'Coca-Cola' },
  { ticker: 'MSFT', label: 'Microsoft' },
  { ticker: 'COST', label: 'Costco' },
  { ticker: 'JNJ', label: 'J&J' },
  { ticker: 'NVDA', label: 'NVIDIA' },
  { ticker: 'WMT', label: 'Walmart' },
  { ticker: 'F', label: 'Ford' },
];

export default function App() {
  const [query, setQuery] = useState('AAPL');
  const [suggestions, setSuggestions] = useState<TickerSuggestion[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const [searching, setSearching] = useState(false);

  const [report, setReport] = useState<CompanyReportCard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTicker, setActiveTicker] = useState('AAPL');

  const [selectedBenchmark, setSelectedBenchmark] = useState<BenchmarkEvaluation | null>(null);
  const [expandedRules, setExpandedRules] = useState<Set<BenchmarkRuleId>>(() => new Set());
  const [exportingPdf, setExportingPdf] = useState(false);

  const handleExportPdf = useCallback(() => {
    if (!report || exportingPdf) return;
    setExportingPdf(true);
    window.setTimeout(() => {
      try {
        exportReportPdf(report);
      } finally {
        setExportingPdf(false);
      }
    }, 30);
  }, [report, exportingPdf]);

  const toggleExpandedRule = useCallback((ruleId: BenchmarkRuleId) => {
    setExpandedRules((prev) => {
      const next = new Set(prev);
      if (next.has(ruleId)) {
        next.delete(ruleId);
      } else {
        next.add(ruleId);
      }
      return next;
    });
  }, []);

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const abortReportRef = useRef<AbortController | null>(null);

  const fetchReport = useCallback(async (ticker: string, fiscalYear?: number) => {
    const cleaned = ticker.trim().toUpperCase();
    if (!cleaned) return;

    if (abortReportRef.current) {
      abortReportRef.current.abort();
    }
    const controller = new AbortController();
    abortReportRef.current = controller;

    setLoading(true);
    setError(null);
    setActiveTicker(cleaned);
    setShowDropdown(false);

    try {
      const params = new URLSearchParams();
      if (fiscalYear) params.set('fy', String(fiscalYear));
      const qs = params.toString();
      const url = `/api/report/${encodeURIComponent(cleaned)}${qs ? `?${qs}` : ''}`;

      const res = await fetch(url, { signal: controller.signal });
      const payload = await res.json();

      if (!res.ok) {
        throw new Error(payload?.error || `Unable to load report for ${cleaned}.`);
      }

      setReport(payload as CompanyReportCard);
      setQuery((payload as CompanyReportCard).ticker);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'Unable to download financial statements.';
      setError(msg);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  // Load Apple Inc. (AAPL) immediately on first render
  useEffect(() => {
    fetchReport('AAPL');
    return () => {
      abortReportRef.current?.abort();
    };
  }, [fetchReport]);

  // Debounced SEC EDGAR ticker autocomplete
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || trimmed.toUpperCase() === activeTicker && !showDropdown) {
      setSuggestions([]);
      return;
    }

    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`);
        if (res.ok) {
          const data = (await res.json()) as { results: TickerSuggestion[] };
          setSuggestions(data.results || []);
          setHighlightedIdx(-1);
        }
      } catch {
        setSuggestions([]);
      } finally {
        setSearching(false);
      }
    }, 180);

    return () => window.clearTimeout(timer);
  }, [query, activeTicker, showDropdown]);

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (highlightedIdx >= 0 && suggestions[highlightedIdx]) {
      const chosen = suggestions[highlightedIdx].ticker;
      setQuery(chosen);
      fetchReport(chosen);
      return;
    }
    const candidate = query.trim().toUpperCase();
    if (candidate) {
      fetchReport(candidate);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Escape') {
      setShowDropdown(false);
    }
  };

  const getStatusTextClass = (status: BenchmarkEvaluation['status']) => {
    switch (status) {
      case 'pass':
        return 'text-[#14532D]';
      case 'watch':
        return 'text-[#B45309]';
      case 'fail':
        return 'text-[#B91C1C]';
      default:
        return 'text-[#64748B]';
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#141619] flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8, single-line controls */}
      <header className="sticky top-0 z-30 bg-[#FAFAF8]/95 backdrop-blur-sm border-b border-[#E5E5E0] no-print">
        <div className="max-w-[1220px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#report-card"
            className="font-serif text-xl font-semibold tracking-tight text-[#141619] whitespace-nowrap shrink-0"
          >
            Buffett Report Card
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#525866]"
          >
            <a
              href="#report-card"
              className="hover:text-[#141619] transition-colors whitespace-nowrap shrink-0"
            >
              Report Card
            </a>
            <a
              href="#income-statement"
              className="hover:text-[#141619] transition-colors whitespace-nowrap shrink-0"
            >
              Income Statement
            </a>
            <a
              href="#methodology"
              className="hover:text-[#141619] transition-colors whitespace-nowrap shrink-0"
            >
              Methodology
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={!report || loading || exportingPdf}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#141619] hover:bg-[#272B30] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
            >
              {exportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              {exportingPdf ? 'Building PDF...' : 'Print Report'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1220px] w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-10">
        {/* Clinical Intake & Ticker Lookup Panel */}
        <section aria-label="Company ticker lookup" className="space-y-4 no-print">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-2xl">
              <p className="text-xs font-mono text-[#64748B]">
                SEC EDGAR Audited 10-K Diagnostics · Eight Income Statement Rules
              </p>
              <h1 className="mt-1.5 text-3xl sm:text-4xl font-serif font-semibold text-[#141619] tracking-tight [text-wrap:balance]">
                Financial Statement Diagnostic Report
              </h1>
              <p className="mt-2 text-sm text-[#525866] leading-relaxed">
                Enter any US public stock ticker to download its official SEC Form 10-K income
                statement and evaluate all eight Warren Buffett profitability, overhead, debt, tax,
                and EPS growth benchmarks.
              </p>
            </div>

            {/* Search Input Form */}
            <div ref={searchContainerRef} className="relative w-full lg:w-[420px] shrink-0">
              <form onSubmit={handleSubmitSearch} className="flex items-stretch gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setShowDropdown(true);
                    }}
                    onFocus={() => setShowDropdown(true)}
                    onKeyDown={handleInputKeyDown}
                    placeholder="Ticker or company (e.g. AAPL, KO, COST)"
                    aria-label="Stock ticker or company name"
                    autoComplete="off"
                    className="w-full h-11 pl-10 pr-9 bg-white border border-[#D6D6CE] focus:border-[#14532D] focus:outline-none rounded-md text-sm font-mono text-[#141619] placeholder:font-sans placeholder:text-[#94A3B8] transition-colors"
                  />
                  {searching && (
                    <Loader2 className="w-4 h-4 text-[#64748B] animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
                  )}
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="h-11 px-5 text-sm font-semibold text-white bg-[#14532D] hover:bg-[#166534] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                >
                  {loading ? 'Loading...' : 'Analyze'}
                </button>
              </form>

              {/* Autocomplete Dropdown */}
              {showDropdown && suggestions.length > 0 && (
                <ul
                  role="listbox"
                  className="absolute z-40 mt-1.5 w-full bg-white border border-[#D6D6CE] rounded-md shadow-lg max-h-72 overflow-y-auto divide-y divide-[#F0F0EC]"
                >
                  {suggestions.map((item, index) => (
                    <li key={`${item.ticker}-${item.cik}`}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={index === highlightedIdx}
                        onClick={() => {
                          setQuery(item.ticker);
                          fetchReport(item.ticker);
                        }}
                        className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 text-sm transition-colors ${
                          index === highlightedIdx
                            ? 'bg-[#14532D]/[0.07] text-[#141619]'
                            : 'hover:bg-[#FAFAF8] text-[#141619]'
                        }`}
                      >
                        <div className="min-w-0 flex items-baseline gap-2.5">
                          <span className="font-mono font-semibold text-[#14532D] shrink-0">
                            {item.ticker}
                          </span>
                          <span className="text-xs text-[#525866] truncate">{item.name}</span>
                        </div>
                        <span className="font-mono text-[11px] text-[#94A3B8] shrink-0">
                          CIK {item.cik.replace(/^0+/, '')}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Quick Benchmark Candidate Buttons */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs text-[#64748B] mr-1">Compare examples:</span>
            {QUICK_TICKERS.map((item) => {
              const isActive = report?.ticker === item.ticker && !loading;
              return (
                <button
                  key={item.ticker}
                  type="button"
                  onClick={() => {
                    setQuery(item.ticker);
                    fetchReport(item.ticker);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#141619] text-white border-[#141619]'
                      : 'bg-white text-[#374151] border-[#E5E5E0] hover:border-[#B8B8AE] hover:text-[#141619]'
                  }`}
                >
                  <span className="font-mono font-semibold">{item.ticker}</span>
                  <span className={`ml-1.5 ${isActive ? 'text-white/75' : 'text-[#64748B]'}`}>
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Error Alert State */}
        {error && !loading && (
          <div
            role="alert"
            className="bg-white border border-[#FECACA] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-[#991B1B]">
                  Unable to Load Financial Statements for {activeTicker}
                </h2>
                <p className="mt-1 text-sm text-[#525866]">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setQuery('AAPL');
                fetchReport('AAPL');
              }}
              className="px-4 py-2 text-xs font-semibold text-[#141619] bg-[#FAFAF8] border border-[#D6D6CE] hover:bg-[#F0F0EC] rounded-md whitespace-nowrap shrink-0"
            >
              Load Apple (AAPL)
            </button>
          </div>
        )}

        {/* Loading Skeleton State */}
        {loading && (
          <section
            aria-label="Downloading SEC financial statements"
            className="bg-white border border-[#E5E5E0] rounded-lg overflow-hidden"
          >
            <div className="px-6 py-6 border-b border-[#E5E5E0] flex items-center justify-between gap-4">
              <div className="space-y-2.5">
                <div className="h-3 w-48 bg-[#ECECE7] rounded animate-pulse" />
                <div className="h-8 w-72 bg-[#E5E5E0] rounded animate-pulse" />
                <div className="h-3 w-80 bg-[#F0F0EC] rounded animate-pulse" />
              </div>
              <div className="text-right space-y-2">
                <div className="h-9 w-20 bg-[#ECECE7] rounded ml-auto animate-pulse" />
                <div className="h-3 w-36 bg-[#F0F0EC] rounded ml-auto animate-pulse" />
              </div>
            </div>
            <div className="divide-y divide-[#F0F0EC]">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="px-6 py-4 grid grid-cols-12 gap-4 items-center"
                >
                  <div className="col-span-3 space-y-1.5">
                    <div className="h-4 w-36 bg-[#ECECE7] rounded animate-pulse" />
                    <div className="h-3 w-48 bg-[#F4F4F0] rounded animate-pulse" />
                  </div>
                  <div className="col-span-2">
                    <div className="h-5 w-16 bg-[#ECECE7] rounded animate-pulse" />
                  </div>
                  <div className="col-span-4">
                    <div className="h-8 w-full bg-[#F4F4F0] rounded animate-pulse" />
                  </div>
                  <div className="col-span-3 flex justify-end">
                    <div className="h-4 w-24 bg-[#ECECE7] rounded animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Populated Clinical Report Card */}
        {!loading && report && (
          <>
            <section
              id="report-card"
              className="bg-white border border-[#E5E5E0] rounded-lg overflow-hidden"
            >
              {/* Patient / Company Clinical Header */}
              <div className="px-6 py-6 border-b border-[#E5E5E0] flex flex-col lg:flex-row lg:items-start justify-between gap-6">
                <div className="space-y-2.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono text-[#64748B] tabular-nums">
                    <span className="font-semibold text-[#14532D]">{report.ticker}</span>
                    <span aria-hidden="true">·</span>
                    <span>CIK {report.cik}</span>
                    <span aria-hidden="true">·</span>
                    <span>Form {report.filingForm}</span>
                    <span aria-hidden="true">·</span>
                    <span>Period Ended {report.filingPeriodEnd}</span>
                    <span aria-hidden="true">·</span>
                    <span>Filed {report.filingDate}</span>
                    {report.secFilingUrl && (
                      <>
                        <span aria-hidden="true">·</span>
                        <a
                          href={report.secFilingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#1D4ED8] hover:underline no-print"
                        >
                          SEC Filing
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </>
                    )}
                  </div>

                  <h2 className="text-2xl sm:text-3xl font-serif font-semibold text-[#141619] tracking-tight">
                    {report.companyName}
                  </h2>

                  {/* Fiscal Year Switcher */}
                  {report.availableFiscalYears.length > 1 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 no-print">
                      <span className="text-xs text-[#64748B]">Audited Fiscal Year:</span>
                      <div className="inline-flex items-center gap-1 p-0.5 bg-[#F4F4F0] rounded-md border border-[#E5E5E0]">
                        {report.availableFiscalYears.map((fy) => {
                          const selected = fy === report.selectedFiscalYear;
                          return (
                            <button
                              key={fy}
                              type="button"
                              onClick={() => fetchReport(report.ticker, fy)}
                              className={`px-2.5 py-1 text-xs font-mono font-medium rounded transition-colors whitespace-nowrap ${
                                selected
                                  ? 'bg-white text-[#141619] shadow-xs'
                                  : 'text-[#525866] hover:text-[#141619]'
                              }`}
                            >
                              FY{fy}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Overall Report Grade */}
                <div className="lg:text-right shrink-0 flex flex-row lg:flex-col items-baseline lg:items-end justify-between gap-2 pt-3 lg:pt-0 border-t lg:border-t-0 border-[#F0F0EC]">
                  <div className="flex items-baseline gap-3">
                    <span className="text-xs font-mono text-[#64748B]">Report Grade</span>
                    <span className="text-4xl font-serif font-semibold text-[#141619] tabular-nums">
                      {report.summary.overallGrade}
                    </span>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-mono text-[#525866] tabular-nums">
                      {report.summary.passed} Pass · {report.summary.watch} Borderline ·{' '}
                      {report.summary.failed} Below Target
                      {report.summary.notApplicable > 0
                        ? ` · ${report.summary.notApplicable} N/A`
                        : ''}
                    </div>
                  </div>
                </div>
              </div>

              {/* Financial Sector Advisory if applicable */}
              {report.sectorNote && (
                <div className="px-6 py-3 bg-[#FFFBEB] border-b border-[#FDE68A] text-xs text-[#92400E]">
                  <strong>Accounting Note:</strong> {report.sectorNote}
                </div>
              )}

              {/* Clinical Legend Bar */}
              <div className="px-6 py-3 bg-[#FAFAF8] border-b border-[#E5E5E0] flex flex-wrap items-center justify-between gap-4 text-xs text-[#525866]">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-semibold text-[#334155]">[ &nbsp; ]</span>
                    <span className="font-sans">S&amp;P 500 Typical Range</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-bold text-[#14532D]">|</span>
                    <span className="font-sans">Buffett Threshold</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-[#14532D]">★</span>
                    <span className="font-sans">Current Candidate ({report.ticker})</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block w-3.5 h-2 rounded-xs bg-[#15803D]/15 border border-[#15803D]/30"
                      aria-hidden="true"
                    />
                    <span className="font-sans">Favorable Zone</span>
                  </span>
                </div>
                <span className="text-xs text-[#64748B] no-print">
                  Click any rule for 5-year stacked history
                </span>
              </div>

              {/* Medical Diagnostic Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E5E0] text-[11px] font-mono text-[#64748B] bg-white">
                      <th className="py-3 pl-6 pr-4 font-semibold min-w-[230px]">
                        Benchmark Test
                      </th>
                      <th className="py-3 px-4 font-semibold text-right whitespace-nowrap">
                        Score
                      </th>
                      <th className="py-3 px-4 font-semibold text-center whitespace-nowrap">
                        Buffett Rule
                      </th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">
                        S&amp;P 500 Typical
                      </th>
                      <th className="py-3 px-4 font-semibold min-w-[270px]">
                        Reference Range Plot
                      </th>
                      <th className="py-3 pl-4 pr-6 font-semibold text-right whitespace-nowrap no-print">
                        Audit
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEFEA]">
                    {report.benchmarks.map((b) => {
                      const isExpanded = expandedRules.has(b.id);
                      // Up to 5 years stacked newest on top -> oldest on bottom
                      const stackedHistory = b.history.slice(-5).reverse();

                      if (isExpanded && stackedHistory.length > 0) {
                        return (
                          <React.Fragment key={b.id}>
                            {stackedHistory.map((pt, idx) => {
                              const isFirst = idx === 0;
                              const isLast = idx === stackedHistory.length - 1;
                              const yearStatus = evaluateHistoricalStatus(b, pt.value);
                              const formattedYearScore =
                                pt.value !== null && Number.isFinite(pt.value)
                                  ? b.id === 'eps_growth'
                                    ? `${pt.value >= 0 ? '+' : ''}${pt.value.toFixed(1)}%`
                                    : `${pt.value.toFixed(1)}%`
                                  : b.id === 'eps_growth' && pt.eps !== null && pt.eps !== undefined
                                    ? `$${pt.eps.toFixed(2)}`
                                    : 'N/A';

                              return (
                                <tr
                                  key={`${b.id}-${pt.fiscalYear}`}
                                  onClick={() => toggleExpandedRule(b.id)}
                                  title="Click to collapse 5-year history"
                                  className={`bg-[#FAFAF8]/70 hover:bg-[#F5F5F0]/80 transition-colors cursor-pointer select-none ${
                                    !isFirst ? 'border-t-0' : ''
                                  }`}
                                >
                                  {isFirst && (
                                    <td
                                      rowSpan={stackedHistory.length}
                                      className="py-4 pl-6 pr-4 align-middle bg-[#FAFAF8]/70"
                                    >
                                      <div className="flex items-baseline gap-2">
                                        <span className="font-mono text-xs text-[#94A3B8] tabular-nums">
                                          {String(b.ruleNumber).padStart(2, '0')}
                                        </span>
                                        <span className="text-sm font-semibold text-[#141619]">
                                          {b.name}
                                        </span>
                                      </div>
                                      <p className="mt-1 text-xs text-[#64748B] leading-snug max-w-[300px]">
                                        {b.summaryNote}
                                      </p>
                                      <p className="mt-2 text-[11px] font-mono text-[#14532D] no-print">
                                        {stackedHistory.length}-year stack (FY{stackedHistory[0].fiscalYear}–FY{stackedHistory[stackedHistory.length - 1].fiscalYear}) · Click to collapse
                                      </p>
                                    </td>
                                  )}

                                  {/* Year-marked score aligned dead-center with its stacked bar */}
                                  <td
                                    className={`px-4 text-right whitespace-nowrap ${
                                      isFirst
                                        ? 'align-bottom pb-1.5 pt-3'
                                        : isLast
                                          ? 'align-top pt-1.5 pb-3'
                                          : 'align-middle py-0.5'
                                    }`}
                                  >
                                    <div className="inline-flex items-baseline justify-end gap-2.5 font-mono text-xs tabular-nums">
                                      <span
                                        className={
                                          pt.fiscalYear === report.selectedFiscalYear
                                            ? 'font-semibold text-[#141619]'
                                            : 'text-[#64748B]'
                                        }
                                      >
                                        {pt.fiscalYear}
                                      </span>
                                      <span className={`font-semibold min-w-[54px] text-right ${getStatusTextClass(yearStatus)}`}>
                                        {formattedYearScore}
                                      </span>
                                    </div>
                                  </td>

                                  {isFirst && (
                                    <td
                                      rowSpan={stackedHistory.length}
                                      className="py-4 px-4 align-middle text-center whitespace-nowrap bg-[#FAFAF8]/70 border-b border-[#EFEFEA]"
                                    >
                                      <span className="font-mono text-base font-semibold text-[#14532D] tabular-nums">
                                        {b.buffettThresholdLabel}
                                      </span>
                                    </td>
                                  )}

                                  {isFirst && (
                                    <td
                                      rowSpan={stackedHistory.length}
                                      className="py-4 px-4 align-middle whitespace-nowrap bg-[#FAFAF8]/70 border-b border-[#EFEFEA]"
                                    >
                                      <span className="font-mono text-base text-[#475569] tabular-nums">
                                        {b.sp500RangeLabel}
                                      </span>
                                    </td>
                                  )}

                                  {/* Stacked axis track sharing exact same domain, [ ] brackets, and | pipe */}
                                  <td
                                    className={`px-4 align-middle ${
                                      isFirst ? 'pt-3 pb-0.5' : isLast ? 'pt-0.5 pb-3' : 'py-0.5'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2.5">
                                      <span
                                        className={`font-mono text-xs tabular-nums w-9 shrink-0 text-right ${
                                          isFirst ? 'self-end pb-1' : isLast ? 'self-start pt-1' : ''
                                        } ${
                                          pt.fiscalYear === report.selectedFiscalYear
                                            ? 'font-semibold text-[#141619]'
                                            : 'text-[#64748B]'
                                        }`}
                                      >
                                        {pt.fiscalYear}
                                      </span>
                                      <div className="flex-1 min-w-0">
                                        <DiagnosticRangePlot
                                          benchmark={b}
                                          compact
                                          valueOverride={pt.value}
                                          statusOverride={yearStatus}
                                          showTopLabel={isFirst}
                                          showBottomScale={isLast}
                                        />
                                      </div>
                                    </div>
                                  </td>

                                  {isFirst && (
                                    <td
                                      rowSpan={stackedHistory.length}
                                      className="py-4 pl-4 pr-6 align-middle text-right whitespace-nowrap no-print bg-[#FAFAF8]/70 border-b border-[#EFEFEA]"
                                    >
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setSelectedBenchmark(b);
                                        }}
                                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline underline-offset-4 py-1.5 px-2 rounded focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                                      >
                                        Explain
                                        <ArrowRight className="w-3.5 h-3.5" />
                                      </button>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        );
                      }

                      return (
                        <tr
                          key={b.id}
                          onClick={() => toggleExpandedRule(b.id)}
                          title="Click to view 5-year stacked history"
                          className="hover:bg-[#FAFAF8] transition-colors group cursor-pointer select-none"
                        >
                          {/* 1. Benchmark Name & Clinical Finding */}
                          <td className="py-4 pl-6 pr-4 align-middle">
                            <div className="flex items-baseline gap-2">
                              <span className="font-mono text-xs text-[#94A3B8] tabular-nums">
                                {String(b.ruleNumber).padStart(2, '0')}
                              </span>
                              <span className="text-sm font-semibold text-[#141619]">
                                {b.name}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-[#64748B] leading-snug max-w-[300px]">
                              {b.summaryNote}
                            </p>
                          </td>

                          {/* 2. Candidate Score + Explicit Text Status */}
                          <td className="py-4 px-4 align-middle text-right whitespace-nowrap">
                            <div className="font-mono text-base font-semibold tabular-nums text-[#141619]">
                              {b.displayValue}
                            </div>
                            <div className={`text-xs font-medium mt-0.5 ${getStatusTextClass(b.status)}`}>
                              {b.statusLabel}
                            </div>
                          </td>

                          {/* 3. Buffett Threshold */}
                          <td className="py-4 px-4 align-middle text-center whitespace-nowrap">
                            <span className="font-mono text-base font-semibold text-[#14532D] tabular-nums">
                              {b.buffettThresholdLabel}
                            </span>
                          </td>

                          {/* 4. S&P 500 Typical Range */}
                          <td className="py-4 px-4 align-middle whitespace-nowrap">
                            <span className="font-mono text-base text-[#475569] tabular-nums">
                              {b.sp500RangeLabel}
                            </span>
                          </td>

                          {/* 5. Medical Report Axis Plot */}
                          <td className="py-4 px-4 align-middle">
                            <DiagnosticRangePlot benchmark={b} />
                          </td>

                          {/* 6. Calculation Verification Link */}
                          <td className="py-4 pl-4 pr-6 align-middle text-right whitespace-nowrap no-print">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedBenchmark(b);
                              }}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline underline-offset-4 py-1.5 px-2 rounded focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                            >
                              Explain
                              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Downloaded Multi-Year Audited Income Statement */}
            <IncomeStatementTable report={report} />
          </>
        )}

        {/* Methodology & Benchmark Reference */}
        <MethodologySection />
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-[#E5E5E0] bg-white py-6 mt-12 no-print">
        <div className="max-w-[1220px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#64748B]">
          <div>
            Financial data sourced live from official U.S. SEC EDGAR XBRL Company Facts filings.
          </div>
          <div>
            For educational &amp; fundamental analysis reference only · Not investment advice.
          </div>
        </div>
      </footer>

      {/* Calculation Verification Modal */}
      <VerificationModal
        benchmark={selectedBenchmark}
        report={report}
        onClose={() => setSelectedBenchmark(null)}
      />
    </div>
  );
}
