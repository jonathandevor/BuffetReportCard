import React, { useEffect } from 'react';
import { ExternalLink, X } from 'lucide-react';
import type { BenchmarkEvaluation, CompanyReportCard } from '../types/financials';
import { DiagnosticRangePlot } from './DiagnosticRangePlot';

interface VerificationModalProps {
  benchmark: BenchmarkEvaluation | null;
  report: CompanyReportCard | null;
  onClose: () => void;
}

function formatDollar(value: number | null | undefined, unit?: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (unit === 'USD/shares') {
    return `$${value.toFixed(2)}`;
  }
  const sign = value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function formatCompactDollar(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  return `${sign}$${abs.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export const VerificationModal: React.FC<VerificationModalProps> = ({
  benchmark,
  report,
  onClose,
}) => {
  useEffect(() => {
    if (!benchmark) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [benchmark, onClose]);

  if (!benchmark || !report) return null;

  const statusColorClass =
    benchmark.status === 'pass'
      ? 'text-[#14532D]'
      : benchmark.status === 'watch'
        ? 'text-[#B45309]'
        : benchmark.status === 'fail'
          ? 'text-[#B91C1C]'
          : 'text-[#64748B]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141619]/45 backdrop-blur-[2px] p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="verification-modal-title"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-white border border-[#D6D6CE] shadow-xl rounded-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 bg-white border-b border-[#E5E5E0] px-6 py-5">
          <div>
            <p className="text-xs font-mono text-[#64748B] tabular-nums">
              Rule {String(benchmark.ruleNumber).padStart(2, '0')} · {report.ticker} ({report.companyName}) · FY{report.selectedFiscalYear}
            </p>
            <h2
              id="verification-modal-title"
              className="mt-1 text-2xl font-serif font-semibold text-[#141619] tracking-tight"
            >
              {benchmark.name} — Calculation Audit
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close verification window"
            className="p-2 text-[#525866] hover:text-[#141619] hover:bg-[#F5F5F0] rounded-md transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-6 space-y-7">
          {/* Diagnostic Snapshot */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center pb-6 border-b border-[#ECECE7]">
            <div className="md:col-span-5 space-y-2">
              <div className="flex items-baseline gap-3">
                <span className="text-3xl font-mono font-semibold tabular-nums text-[#141619]">
                  {benchmark.displayValue}
                </span>
                <span className={`text-sm font-semibold ${statusColorClass}`}>
                  {benchmark.statusLabel}
                </span>
              </div>
              <div className="text-xs text-[#525866] space-y-1 font-mono tabular-nums">
                <p>
                  Buffett Threshold: <span className="text-[#14532D] font-semibold">{benchmark.buffettThresholdLabel}</span>
                </p>
                <p>
                  {report.benchmarkSource.universeLabel} Typical Range (FY{report.benchmarkSource.fiscalYear}):{' '}
                  <span className="text-[#141619]">{benchmark.sp500RangeLabel}</span>
                </p>
              </div>
            </div>
            <div className="md:col-span-7 space-y-2">
              <DiagnosticRangePlot benchmark={benchmark} compact />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#64748B]">
                <span>
                  <span className="font-mono font-semibold text-[#334155]">[ ]</span>{' '}
                  {report.benchmarkSource.universeLabel} IQR (25th–75th pct)
                </span>
                <span>
                  <span className="font-mono font-bold text-[#6B21A8]">|</span> Buffett Threshold
                </span>
                <span>
                  <span className="font-mono text-[#14532D]">★</span> {report.ticker} Score
                </span>
              </div>
            </div>
          </div>

          {/* Formula & Plugged-In Proof */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-[#141619]">
              Formula &amp; Step-by-Step Verification
            </h3>
            <div className="bg-[#FAFAF8] border border-[#E5E5E0] rounded-md p-4 space-y-2.5">
              <div>
                <div className="text-xs text-[#64748B]">Standard Formula</div>
                <div className="font-mono text-sm text-[#141619] mt-0.5">{benchmark.formulaText}</div>
              </div>
              <div className="pt-2 border-t border-[#E5E5E0]">
                <div className="text-xs text-[#64748B]">
                  Evaluated for {report.ticker} (FY{report.selectedFiscalYear})
                </div>
                <div className="font-mono text-sm font-semibold text-[#14532D] mt-0.5 break-words">
                  {benchmark.substitutedFormula}
                </div>
              </div>
            </div>

            {benchmark.calculationSteps.length > 0 && (
              <ol className="space-y-2 text-sm text-[#374151] leading-relaxed pl-1">
                {benchmark.calculationSteps.map((step, i) => (
                  <li key={i} className="font-sans">
                    {step}
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* SEC EDGAR Source Components */}
          {benchmark.components.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <h3 className="text-sm font-semibold text-[#141619]">
                  Audited SEC EDGAR XBRL Source Values
                </h3>
                <a
                  href={report.secCompanyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                >
                  Open CIK {report.cik} on SEC.gov
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
              <div className="overflow-x-auto border border-[#E5E5E0] rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAFAF8] border-b border-[#E5E5E0] text-[#525866]">
                      <th className="py-2.5 px-3 font-semibold">Line Item</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Audited Value</th>
                      <th className="py-2.5 px-3 font-semibold">XBRL Concept</th>
                      <th className="py-2.5 px-3 font-semibold">Period / Filing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEFEA]">
                    {benchmark.components.map((comp, idx) => (
                      <tr key={`${comp.xbrlTag}-${idx}`} className="bg-white">
                        <td className="py-2.5 px-3 font-medium text-[#141619]">
                          <div>{comp.label}</div>
                          {comp.note && (
                            <div className="text-[11px] text-[#64748B] font-normal mt-0.5">
                              {comp.note}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-[#141619] whitespace-nowrap">
                          {formatDollar(comp.value, comp.unit)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#475569] break-all">
                          {comp.xbrlTag}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#525866] whitespace-nowrap">
                          <div>
                            {comp.periodStart} → {comp.periodEnd}
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 text-[#64748B]">
                            <span>
                              Form {comp.form} ({comp.filedDate})
                            </span>
                            {comp.secFilingUrl && (
                              <a
                                href={comp.secFilingUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[#1D4ED8] hover:underline"
                              >
                                Filing
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Multi-Year Trend Verification */}
          {benchmark.history.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-[#141619]">
                Multi-Year Consistency Check ({report.ticker})
              </h3>
              <div className="overflow-x-auto border border-[#E5E5E0] rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAFAF8] border-b border-[#E5E5E0] text-[#525866]">
                      <th className="py-2 px-3 font-semibold">Fiscal Year</th>
                      {benchmark.id === 'eps_growth' ? (
                        <>
                          <th className="py-2 px-3 font-semibold text-right">Diluted EPS</th>
                          <th className="py-2 px-3 font-semibold text-right">Annual YoY Change</th>
                        </>
                      ) : (
                        <>
                          <th className="py-2 px-3 font-semibold text-right">Numerator</th>
                          <th className="py-2 px-3 font-semibold text-right">Denominator</th>
                          <th className="py-2 px-3 font-semibold text-right">Computed Ratio</th>
                        </>
                      )}
                      <th className="py-2 px-3 font-semibold text-right">
                        {report.benchmarkSource.universeLabel} Typical
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFEFEA] font-mono tabular-nums">
                    {benchmark.history.map((pt) => {
                      const isSelected = pt.fiscalYear === report.selectedFiscalYear;
                      return (
                        <tr
                          key={pt.fiscalYear}
                          className={isSelected ? 'bg-[#14532D]/[0.04] font-semibold' : 'bg-white'}
                        >
                          <td className="py-2 px-3 text-[#141619]">
                            FY{pt.fiscalYear}
                            {isSelected ? ' (Selected)' : ''}
                          </td>
                          {benchmark.id === 'eps_growth' ? (
                            <>
                              <td className="py-2 px-3 text-right text-[#141619]">
                                {pt.eps !== null && pt.eps !== undefined ? `$${pt.eps.toFixed(2)}` : '—'}
                              </td>
                              <td className="py-2 px-3 text-right text-[#374151]">
                                {pt.yoyGrowth !== null && pt.yoyGrowth !== undefined
                                  ? `${pt.yoyGrowth >= 0 ? '+' : ''}${pt.yoyGrowth.toFixed(1)}%`
                                  : 'Base Year'}
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="py-2 px-3 text-right text-[#475569]">
                                {formatCompactDollar(pt.rawNumerator)}
                              </td>
                              <td className="py-2 px-3 text-right text-[#475569]">
                                {formatCompactDollar(pt.rawDenominator)}
                              </td>
                              <td className="py-2 px-3 text-right text-[#141619]">
                                {pt.value !== null ? `${pt.value.toFixed(1)}%` : 'N/A'}
                              </td>
                            </>
                          )}
                          <td className="py-2 px-3 text-right text-[#475569]">
                            {pt.sp500RangeLabel ?? benchmark.sp500RangeLabel}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Buffett Principle & Reference Range Explanation */}
          <section className="pt-4 border-t border-[#ECECE7] space-y-3">
            <h3 className="text-sm font-semibold text-[#141619]">
              Rule Principle &amp; Reference Range Methodology
            </h3>
            <p className="text-sm text-[#4B5563] leading-relaxed">
              {benchmark.buffettRationale}
            </p>
            <div className="bg-[#FAFAF8] border border-[#E5E5E0] rounded-md p-3.5 text-xs text-[#525866] leading-relaxed space-y-1.5">
              <p>
                <span className="font-semibold text-[#141619]">Buffett Benchmark ({benchmark.buffettThresholdLabel}):</span>{' '}
                Derived from Mary Buffett and David Clark’s <em>Warren Buffett and the Interpretation of Financial Statements</em>.
                Audited annual US-GAAP figures are sourced directly from U.S. SEC EDGAR XBRL Form 10-K filings.
              </p>
              <p>
                <span className="font-semibold text-[#141619]">
                  {report.benchmarkSource.universeLabel} Typical Range ({benchmark.sp500RangeLabel}):
                </span>{' '}
                Marked by square brackets <span className="font-mono text-[#334155]">[ ]</span> on the diagnostic axis,
                computed empirically as the interquartile range (25th to 75th percentile) of{' '}
                {report.benchmarkSource.universeLabel} non-financial constituents for FY{report.benchmarkSource.fiscalYear}
                {benchmark.spSampleSize ? ` (n=${benchmark.spSampleSize} after outlier & error filtering` : ' (after outlier & error filtering'}
                {report.benchmarkSource.fileName ? `, sourced from ${report.benchmarkSource.fileName})` : ')'}.
              </p>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 bg-[#FAFAF8] border-t border-[#E5E5E0]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-white bg-[#141619] hover:bg-[#272B30] rounded-md transition-colors whitespace-nowrap"
          >
            Close Audit
          </button>
        </div>
      </div>
    </div>
  );
};
