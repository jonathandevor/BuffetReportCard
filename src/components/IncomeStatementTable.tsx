import React from 'react';
import { Download, ExternalLink } from 'lucide-react';
import type { AnnualIncomeStatement, CompanyReportCard } from '../types/financials';

interface IncomeStatementTableProps {
  report: CompanyReportCard;
}

function formatMillions(value: number | null | undefined, isEps = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (isEps) {
    return `${value < 0 ? '-' : ''}$${Math.abs(value).toFixed(2)}`;
  }
  const millions = value / 1e6;
  const sign = millions < 0 ? '-' : '';
  return `${sign}$${Math.abs(millions).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

interface RowSpec {
  label: string;
  sublabel?: string;
  getter: (s: AnnualIncomeStatement) => number | null | undefined;
  bold?: boolean;
  isEps?: boolean;
}

const ROWS: RowSpec[] = [
  { label: 'Total Revenue', getter: (s) => s.revenue?.value, bold: true },
  { label: 'Cost of Revenue', getter: (s) => s.costOfRevenue?.value },
  { label: 'Gross Profit', getter: (s) => s.grossProfit?.value, bold: true },
  { label: 'SG&A Expense', sublabel: 'Selling, General & Administrative', getter: (s) => s.sgaExpense?.value },
  { label: 'Research & Development', getter: (s) => s.rdExpense?.value },
  { label: 'Depreciation & Amortization', getter: (s) => s.depreciation?.value },
  { label: 'Operating Income', getter: (s) => s.operatingIncome?.value, bold: true },
  { label: 'Interest Expense', getter: (s) => s.interestExpense?.value },
  { label: 'Pre-Tax Income', getter: (s) => s.pretaxIncome?.value },
  { label: 'Income Tax Expense', getter: (s) => s.incomeTaxExpense?.value },
  { label: 'Net Income', getter: (s) => s.netIncome?.value, bold: true },
  { label: 'Diluted EPS (USD/share)', getter: (s) => s.epsDiluted?.value, bold: true, isEps: true },
];

export const IncomeStatementTable: React.FC<IncomeStatementTableProps> = ({ report }) => {
  const statements = report.incomeStatements;

  const handleDownloadCsv = () => {
    const headers = ['Line Item (USD)', ...statements.map((s) => `FY${s.fiscalYear} (${s.periodEnd})`)];
    const lines = [headers.join(',')];
    for (const row of ROWS) {
      const cells = [
        `"${row.label}"`,
        ...statements.map((s) => {
          const v = row.getter(s);
          return v !== null && v !== undefined ? String(v) : '';
        }),
      ];
      lines.push(cells.join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${report.ticker}_SEC_Income_Statement.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${report.ticker}_Buffett_Report_Card.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section id="income-statement" className="space-y-4 print-break-inside-avoid">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5E5E0] pb-4">
        <div>
          <h2 className="text-2xl font-serif font-semibold text-[#141619] tracking-tight">
            Downloaded Audited Income Statements
          </h2>
          <p className="mt-1 text-sm text-[#525866]">
            USD in millions (except per-share Diluted EPS) · Sourced directly from SEC EDGAR XBRL 10-K filings for CIK {report.cik}
          </p>
        </div>

        <div className="flex items-center gap-2.5 no-print shrink-0">
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141619] bg-white border border-[#D6D6CE] hover:bg-[#F5F5F0] rounded-md transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download CSV
          </button>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141619] bg-white border border-[#D6D6CE] hover:bg-[#F5F5F0] rounded-md transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
        </div>
      </div>

      <div className="bg-white border border-[#E5E5E0] rounded-lg overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-[#FAFAF8] border-b border-[#E5E5E0] text-xs text-[#525866]">
              <th className="py-3 px-4 font-semibold min-w-[210px]">Income Statement Line</th>
              {statements.map((st) => {
                const isSelected = st.fiscalYear === report.selectedFiscalYear;
                return (
                  <th
                    key={st.fiscalYear}
                    className={`py-3 px-4 text-right font-mono font-semibold whitespace-nowrap ${
                      isSelected ? 'text-[#14532D] bg-[#14532D]/[0.04]' : ''
                    }`}
                  >
                    <div>FY{st.fiscalYear}</div>
                    <div className="text-[10px] font-normal text-[#64748B] mt-0.5">
                      Ended {st.periodEnd}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F0F0EC]">
            {ROWS.map((row) => (
              <tr key={row.label} className="hover:bg-[#FAFAF8] transition-colors">
                <td
                  className={`py-2.5 px-4 ${
                    row.bold ? 'font-semibold text-[#141619]' : 'text-[#374151]'
                  }`}
                >
                  <div>{row.label}</div>
                  {row.sublabel && (
                    <div className="text-[11px] font-normal text-[#64748B]">{row.sublabel}</div>
                  )}
                </td>
                {statements.map((st) => {
                  const isSelected = st.fiscalYear === report.selectedFiscalYear;
                  const val = row.getter(st);
                  return (
                    <td
                      key={st.fiscalYear}
                      className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                        row.bold ? 'font-semibold text-[#141619]' : 'text-[#374151]'
                      } ${isSelected ? 'bg-[#14532D]/[0.03]' : ''}`}
                    >
                      {formatMillions(val, row.isEps)}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="bg-[#FAFAF8] text-xs text-[#64748B]">
              <td className="py-2.5 px-4 font-medium">SEC Filing Reference</td>
              {statements.map((st) => (
                <td key={st.fiscalYear} className="py-2.5 px-4 text-right font-mono whitespace-nowrap">
                  {st.secFilingUrl ? (
                    <a
                      href={st.secFilingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#1D4ED8] hover:underline"
                    >
                      {st.form} ({st.filedDate.slice(0, 7)})
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <span>{st.form}</span>
                  )}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
};
