import React from 'react';

const RULE_GUIDE = [
  {
    num: '01',
    title: 'Gross Profit Margin',
    threshold: '≥ 40%',
    sp500: '25% – 58%',
    note: 'Measures durable pricing power above direct cost of goods sold. Commodity firms rarely sustain margins above 20%.',
  },
  {
    num: '02',
    title: 'SG&A Margin (% of Gross Profit)',
    threshold: '≤ 30%',
    sp500: '25% – 62%',
    note: 'Captures administrative, sales, and marketing discipline. Low and stable overhead lets gross profit flow cleanly to operating income.',
  },
  {
    num: '03',
    title: 'R&D Margin (% of Gross Profit)',
    threshold: '≤ 30%',
    sp500: '0% – 22%',
    note: 'Highlights technological obsolescence risk. Businesses with timeless consumer moats often spend little or nothing on R&D.',
  },
  {
    num: '04',
    title: 'Depreciation (% of Gross Profit)',
    threshold: '≤ 10%',
    sp500: '6% – 22%',
    note: 'Reflects ongoing physical capital intensity. Heavy factories and fleets continuously drain real owner earnings.',
  },
  {
    num: '05',
    title: 'Interest Expense (% of Operating Income)',
    threshold: '≤ 15%',
    sp500: '4% – 24%',
    note: 'Signals conservative debt levels. Moat businesses fund expansion internally rather than relying on heavy borrowing.',
  },
  {
    num: '06',
    title: 'Effective Income Tax Rate',
    threshold: '≈ 21% (15%–28%)',
    sp500: '14% – 25%',
    note: 'Verifies earnings authenticity. Paying near the standard US statutory corporate tax rate (21% post-2017) confirms real GAAP profits.',
  },
  {
    num: '07',
    title: 'Net Profit Margin',
    threshold: '≥ 20%',
    sp500: '6% – 21%',
    note: 'Bottom-line conversion power. Sustaining 20%+ net margins demonstrates an entire income statement working for shareholders.',
  },
  {
    num: '08',
    title: 'EPS Growth (Multi-Year CAGR)',
    threshold: '≥ 10% / yr',
    sp500: '4% – 15%',
    note: 'Evaluates steady multi-year earnings compounding alongside annual consistency to distinguish true compounders from one-off spikes.',
  },
];

export const MethodologySection: React.FC = () => {
  return (
    <section id="methodology" className="space-y-6 pt-4 border-t border-[#E5E5E0] print-break-inside-avoid">
      <div className="max-w-3xl">
        <h2 className="text-2xl font-serif font-semibold text-[#141619] tracking-tight">
          Methodology &amp; Reference Ranges
        </h2>
        <p className="mt-2 text-sm text-[#525866] leading-relaxed">
          Derived from Mary Buffett and David Clark’s <em>Warren Buffett and the Interpretation of Financial Statements</em>.
          Each company’s audited annual US-GAAP financial statements are downloaded directly from official SEC EDGAR
          XBRL filings (Form 10-K) and plotted against S&amp;P 500 non-financial interquartile reference ranges.
        </p>
      </div>

      {/* Reading the Medical Report Plot */}
      <div className="bg-white border border-[#E5E5E0] rounded-lg p-5">
        <h3 className="text-sm font-semibold text-[#141619]">
          How to Read the Diagnostic Axis
        </h3>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 text-xs text-[#475569]">
          <div className="space-y-1">
            <div className="font-mono font-semibold text-[#141619]">[ &nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ] &nbsp;Square Brackets</div>
            <p className="leading-relaxed">
              Marks the typical S&amp;P 500 interquartile range (25th to 75th percentile of non-financial constituents).
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-mono font-semibold text-[#14532D]">| &nbsp;Vertical Pipe</div>
            <p className="leading-relaxed">
              Marks Warren Buffett’s rule-of-thumb threshold. Light green shading indicates the favorable side of the pipe.
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-mono font-semibold text-[#141619]">★ &nbsp;Candidate Star</div>
            <p className="leading-relaxed">
              Plots the selected company’s audited score for the chosen fiscal year. Arrows (&lt; / &gt;) denote off-scale outliers.
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-mono font-semibold text-[#1D4ED8]">Verify → Audit Window</div>
            <p className="leading-relaxed">
              Opens the exact arithmetic formula, raw SEC XBRL tags, filing accession links, and multi-year history.
            </p>
          </div>
        </div>
      </div>

      {/* 8 Rules Editorial Grid */}
      <div id="benchmarks" className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5 pt-2">
        {RULE_GUIDE.map((rule) => (
          <div key={rule.num} className="pb-4 border-b border-[#EFEFEA]">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#141619]">
                <span className="font-mono text-[#64748B] mr-2">{rule.num}.</span>
                {rule.title}
              </h3>
              <span className="font-mono text-xs text-[#14532D] font-medium whitespace-nowrap">
                {rule.threshold}
              </span>
            </div>
            <p className="mt-1 text-xs text-[#525866] leading-relaxed">{rule.note}</p>
            <div className="mt-1.5 text-[11px] font-mono text-[#78716C]">
              S&amp;P 500 typical range: {rule.sp500}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
