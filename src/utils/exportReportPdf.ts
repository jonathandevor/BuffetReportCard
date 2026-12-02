import { jsPDF } from 'jspdf';
import type {
  AnnualIncomeStatement,
  BenchmarkEvaluation,
  BenchmarkStatus,
  CompanyReportCard,
} from '../types/financials';
import { evaluateHistoricalStatus } from '../components/DiagnosticRangePlot';

const PAGE_W = 612; // US Letter width in pt
const PAGE_H = 792; // US Letter height in pt
const MARGIN_X = 36;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 540pt
const FOOTER_Y = PAGE_H - 28;
const MAX_CONTENT_Y = PAGE_H - 48;

type RGB = [number, number, number];

const INK: RGB = [20, 22, 25];
const MUTED: RGB = [82, 88, 102];
const SUBTLE: RGB = [120, 113, 108];
const BORDER: RGB = [220, 220, 213];
const SOFT_BG: RGB = [250, 250, 248];
const GREEN: RGB = [20, 83, 45];
const PURPLE: RGB = [107, 33, 168];
const GREEN_TINT: RGB = [232, 244, 236];
const RANGE_TINT: RGB = [236, 239, 243];
const AMBER: RGB = [180, 83, 9];
const CRIMSON: RGB = [185, 28, 28];
const BRACKET_INK: RGB = [51, 65, 85];
const AXIS_GRAY: RGB = [185, 194, 206];

/**
 * Built-in PDF fonts (Helvetica, Times, Courier) use WinAnsi encoding.
 * Normalize Unicode math/punctuation symbols so every PDF viewer renders cleanly.
 */
function pdfSafe(text: string): string {
  return text
    .replace(/\u2009/g, ' ')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/≈/g, '~')
    .replace(/÷/g, '/')
    .replace(/×/g, 'x')
    .replace(/−/g, '-')
    .replace(/–/g, '-')
    .replace(/—/g, ' - ')
    .replace(/→/g, '->')
    .replace(/·/g, ' | ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/★/g, '*');
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function statusRgb(status: BenchmarkStatus): RGB {
  switch (status) {
    case 'pass':
      return GREEN;
    case 'watch':
      return AMBER;
    case 'fail':
      return CRIMSON;
    default:
      return SUBTLE;
  }
}

function formatMillions(value: number | null | undefined, isEps = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-';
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

function drawStar(
  doc: jsPDF,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  fill: RGB
) {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  const deltas: Array<[number, number]> = [];
  for (let i = 1; i < pts.length; i++) {
    deltas.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
  }

  doc.setFillColor(...fill);
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.75);
  doc.lines(deltas, pts[0][0], pts[0][1], [1, 1], 'FD', true);
}

function drawAxisTrack(
  doc: jsPDF,
  benchmark: BenchmarkEvaluation,
  value: number | null,
  status: BenchmarkStatus,
  trackX: number,
  axisY: number,
  trackW: number,
  spRangeOverride?: [number, number]
) {
  const [domainMin, domainMax] = benchmark.axisDomain;
  const span = domainMax - domainMin || 1;
  const xOf = (val: number) => trackX + clamp((val - domainMin) / span, 0, 1) * trackW;

  const effectiveSpRange = spRangeOverride ?? benchmark.sp500Range;
  const spLowX = xOf(effectiveSpRange[0]);
  const spHighX = xOf(effectiveSpRange[1]);
  const thresholdX = xOf(benchmark.buffettThreshold);
  const midX = xOf(Math.round((domainMin + domainMax) / 2));

  // 1. Favorable Buffett shading band
  let favStartX = trackX;
  let favEndX = trackX;
  if (benchmark.direction === 'higher_is_better') {
    favStartX = thresholdX;
    favEndX = trackX + trackW;
  } else if (benchmark.direction === 'lower_is_better') {
    favStartX = trackX;
    favEndX = thresholdX;
  } else if (benchmark.direction === 'target_band' && benchmark.buffettTargetBand) {
    favStartX = xOf(benchmark.buffettTargetBand[0]);
    favEndX = xOf(benchmark.buffettTargetBand[1]);
  }

  if (favEndX > favStartX) {
    doc.setFillColor(...GREEN_TINT);
    doc.rect(favStartX, axisY - 3.2, favEndX - favStartX, 6.4, 'F');
  }

  // 2. S&P 500 typical range fill between brackets
  if (spHighX > spLowX) {
    doc.setFillColor(...RANGE_TINT);
    doc.rect(spLowX, axisY - 2.4, spHighX - spLowX, 4.8, 'F');
  }

  // 3. Main horizontal axis line + ticks
  doc.setDrawColor(...AXIS_GRAY);
  doc.setLineWidth(0.8);
  doc.line(trackX, axisY, trackX + trackW, axisY);
  doc.line(trackX, axisY - 2, trackX, axisY + 2);
  doc.line(midX, axisY - 1.5, midX, axisY + 1.5);
  doc.line(trackX + trackW, axisY - 2, trackX + trackW, axisY + 2);

  // 4. Square brackets [ ] for S&P typical range (50% opacity)
  const bHalfH = 4.6;
  const bArm = 2.5;
  doc.saveGraphicsState();
  doc.setGState(doc.GState({ opacity: 0.5 }));
  doc.setDrawColor(...BRACKET_INK);
  doc.setLineWidth(1.0);
  // Left [
  doc.line(spLowX + bArm, axisY - bHalfH, spLowX, axisY - bHalfH);
  doc.line(spLowX, axisY - bHalfH, spLowX, axisY + bHalfH);
  doc.line(spLowX, axisY + bHalfH, spLowX + bArm, axisY + bHalfH);
  // Right ]
  doc.line(spHighX - bArm, axisY - bHalfH, spHighX, axisY - bHalfH);
  doc.line(spHighX, axisY - bHalfH, spHighX, axisY + bHalfH);
  doc.line(spHighX, axisY + bHalfH, spHighX - bArm, axisY + bHalfH);
  doc.restoreGraphicsState();

  // 5. Vertical pipe(s) | for Buffett threshold(s) + compliance direction arrow
  const isTargetBand =
    benchmark.direction === 'target_band' && Boolean(benchmark.buffettTargetBand);
  const thresholds: Array<{ x: number; dirSign: 1 | -1 }> = isTargetBand
    ? [
        { x: xOf(benchmark.buffettTargetBand![0]), dirSign: 1 },
        { x: xOf(benchmark.buffettTargetBand![1]), dirSign: -1 },
      ]
    : [
        {
          x: thresholdX,
          dirSign: benchmark.direction === 'higher_is_better' ? 1 : -1,
        },
      ];

  doc.setDrawColor(...PURPLE);
  doc.setFillColor(...PURPLE);
  for (const t of thresholds) {
    doc.setLineWidth(1.4);
    doc.line(t.x, axisY - 5.4, t.x, axisY + 5.4);

    // Small horizontal arrow from center of pipe pointing toward complying zone
    const arrowLen = 7.5;
    const headLen = 2.8;
    const headHalfW = 1.8;
    const tipX = t.x + t.dirSign * arrowLen;
    const headBaseX = tipX - t.dirSign * headLen;
    doc.setLineWidth(1.0);
    doc.line(t.x, axisY, headBaseX, axisY);
    doc.triangle(
      tipX,
      axisY,
      headBaseX,
      axisY - headHalfW,
      headBaseX,
      axisY + headHalfW,
      'F'
    );
  }

  // 6. Candidate star ★ (75% opacity)
  const hasValue = value !== null && Number.isFinite(value);
  if (hasValue) {
    const starX = xOf(value!);
    const fill = statusRgb(status);
    doc.saveGraphicsState();
    doc.setGState(doc.GState({ opacity: 0.75 }));
    drawStar(doc, starX, axisY, 4.65, 2.02, fill);
    doc.restoreGraphicsState();

    if (value! > domainMax) {
      doc.setFont('courier', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(...fill);
      doc.text('>', trackX + trackW + 3, axisY + 2.3);
    } else if (value! < domainMin) {
      doc.setFont('courier', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(...fill);
      doc.text('<', trackX - 6, axisY + 2.3);
    }
  }
}

const INCOME_ROWS: Array<{
  label: string;
  getter: (s: AnnualIncomeStatement) => number | null | undefined;
  bold?: boolean;
  isEps?: boolean;
}> = [
  { label: 'Total Revenue', getter: (s) => s.revenue?.value, bold: true },
  { label: 'Cost of Revenue', getter: (s) => s.costOfRevenue?.value },
  { label: 'Gross Profit', getter: (s) => s.grossProfit?.value, bold: true },
  { label: 'SG&A Expense', getter: (s) => s.sgaExpense?.value },
  { label: 'Research & Development', getter: (s) => s.rdExpense?.value },
  { label: 'Depreciation & Amortization', getter: (s) => s.depreciation?.value },
  { label: 'Operating Income', getter: (s) => s.operatingIncome?.value, bold: true },
  { label: 'Interest Expense', getter: (s) => s.interestExpense?.value },
  { label: 'Pre-Tax Income', getter: (s) => s.pretaxIncome?.value },
  { label: 'Income Tax Expense', getter: (s) => s.incomeTaxExpense?.value },
  { label: 'Net Income', getter: (s) => s.netIncome?.value, bold: true },
  { label: 'Diluted EPS (USD/share)', getter: (s) => s.epsDiluted?.value, bold: true, isEps: true },
];

export function exportReportPdf(report: CompanyReportCard): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'letter',
  });

  let y = 40;

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > MAX_CONTENT_Y) {
      doc.addPage();
      y = 44;
      return true;
    }
    return false;
  };

  // =========================================================================
  // 1. REPORT HEADER
  // =========================================================================
  doc.setFont('courier', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(
    pdfSafe(
      `BUFFETT FINANCIAL REPORT CARD  |  ${report.ticker}  |  CIK ${report.cik}  |  FORM ${report.filingForm}  |  PERIOD ENDED ${report.filingPeriodEnd}`
    ),
    MARGIN_X,
    y
  );

  // Company title (left)
  y += 22;
  doc.setFont('times', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(...INK);
  const titleLines = doc.splitTextToSize(pdfSafe(report.companyName), 370) as string[];
  doc.text(titleLines, MARGIN_X, y);

  // Report Grade block (right)
  doc.setFont('courier', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  doc.text('Report Grade', PAGE_W - MARGIN_X - 42, y - 4, { align: 'right' });

  doc.setFont('times', 'bold');
  doc.setFontSize(26);
  doc.setTextColor(...INK);
  doc.text(pdfSafe(report.summary.overallGrade), PAGE_W - MARGIN_X, y + 2, { align: 'right' });

  const gradeCounts = `${report.summary.passed} Pass  |  ${report.summary.watch} Borderline  |  ${report.summary.failed} Doesn't Meet Rule${
    report.summary.notApplicable > 0 ? `  |  ${report.summary.notApplicable} N/A` : ''
  }`;
  doc.setFont('courier', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED);
  doc.text(gradeCounts, PAGE_W - MARGIN_X, y + 16, { align: 'right' });

  y += Math.max(20, titleLines.length * 22);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  doc.text(
    pdfSafe(
      `Audited Fiscal Year: FY${report.selectedFiscalYear}   |   Filed: ${report.filingDate}   |   Source: U.S. SEC EDGAR XBRL Company Facts`
    ),
    MARGIN_X,
    y
  );

  y += 12;
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(1);
  doc.line(MARGIN_X, y, PAGE_W - MARGIN_X, y);

  // Legend Strip
  y += 14;
  doc.setFillColor(...SOFT_BG);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.5);
  doc.rect(MARGIN_X, y - 10, CONTENT_W, 20, 'FD');

  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...BRACKET_INK);
  doc.text('[ ]', MARGIN_X + 8, y + 2.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...MUTED);
  doc.text(
    pdfSafe(`${report.benchmarkSource.universeLabel} Typical (FY${report.benchmarkSource.fiscalYear})`),
    MARGIN_X + 24,
    y + 2.5
  );

  doc.setFont('courier', 'bold');
  doc.setTextColor(...PURPLE);
  doc.text('|', MARGIN_X + 132, y + 2.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...MUTED);
  doc.text('Buffett Threshold', MARGIN_X + 141, y + 2.5);

  drawStar(doc, MARGIN_X + 234, y - 0.3, 3.6, 1.5, GREEN);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...MUTED);
  doc.text(`Candidate (${report.ticker})`, MARGIN_X + 243, y + 2.5);

  doc.setFillColor(...GREEN_TINT);
  doc.setDrawColor(...GREEN);
  doc.setLineWidth(0.4);
  doc.rect(MARGIN_X + 332, y - 3.2, 11, 6, 'FD');
  doc.setTextColor(...MUTED);
  doc.text('Favorable Zone   |   5-Year Stacked (Newest Top)', MARGIN_X + 347, y + 2.5);

  y += 22;

  // =========================================================================
  // 2. ALL 8 STACKED BENCHMARK TESTS (5-YEAR HISTORY PER RULE)
  // =========================================================================
  const drawBenchmarksTableHeader = () => {
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text('BENCHMARK TEST', MARGIN_X, y);
    doc.text('SCORE', MARGIN_X + 206, y, { align: 'right' });
    doc.text('BUFFETT RULE', MARGIN_X + 250, y, { align: 'center' });
    doc.text(
      pdfSafe(`${report.benchmarkSource.universeLabel.toUpperCase()} TYPICAL`),
      MARGIN_X + 292,
      y
    );
    doc.text('REFERENCE RANGE PLOT (5-YR STACKED)', MARGIN_X + 370, y);

    y += 5;
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.75);
    doc.line(MARGIN_X, y, PAGE_W - MARGIN_X, y);
    y += 8;
  };

  drawBenchmarksTableHeader();

  const TRACK_X = MARGIN_X + 398;
  const TRACK_W = PAGE_W - MARGIN_X - TRACK_X - 8; // ~134pt clean width
  const YEAR_LABEL_X = TRACK_X - 6;

  for (const b of report.benchmarks) {
    const stackedHistory = b.history.slice(-5).reverse();
    const rowCount = Math.max(1, stackedHistory.length);
    const rowStep = 15.5;
    const stackBlockH = 12 + rowCount * rowStep + 14;
    const summaryLines = doc.splitTextToSize(pdfSafe(b.summaryNote), 146) as string[];
    const leftBlockH = 16 + summaryLines.length * 9.5 + 8;
    const blockH = Math.max(stackBlockH, leftBlockH) + 8;

    const didBreak = ensureSpace(blockH);
    if (didBreak) {
      drawBenchmarksTableHeader();
    }

    const blockTopY = y;
    const blockMidY = blockTopY + (blockH - 8) / 2;

    // Column 1: Rule number, name, and clinical note
    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...SUBTLE);
    doc.text(String(b.ruleNumber).padStart(2, '0'), MARGIN_X, blockTopY + 12);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(...INK);
    const nameLines = doc.splitTextToSize(pdfSafe(b.name), 132) as string[];
    doc.text(nameLines, MARGIN_X + 14, blockTopY + 12);

    const noteStartY = blockTopY + 12 + nameLines.length * 10.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(summaryLines, MARGIN_X, noteStartY);

    // Column 3: Buffett Rule (centered)
    doc.setFont('courier', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...GREEN);
    doc.text(pdfSafe(b.buffettThresholdLabel), MARGIN_X + 250, blockMidY, { align: 'center' });

    // Column 4: S&P Typical (when no stacked history, draw single range centered)
    if (stackedHistory.length === 0) {
      doc.setFont('courier', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(...BRACKET_INK);
      doc.text(pdfSafe(b.sp500RangeLabel), MARGIN_X + 292, blockMidY);
    }

    // Top threshold caption(s) above the vertical pipe(s)
    const [domainMin, domainMax] = b.axisDomain;
    const domainSpan = domainMax - domainMin || 1;
    const midVal = Math.round((domainMin + domainMax) / 2);
    const midX = TRACK_X + clamp((midVal - domainMin) / domainSpan, 0, 1) * TRACK_W;

    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...PURPLE);
    if (b.direction === 'target_band' && b.buffettTargetBand) {
      for (const boundVal of b.buffettTargetBand) {
        const boundX = TRACK_X + clamp((boundVal - domainMin) / domainSpan, 0, 1) * TRACK_W;
        doc.text(`${boundVal}%`, boundX, blockTopY + 8, { align: 'center' });
      }
    } else {
      const thresholdX =
        TRACK_X + clamp((b.buffettThreshold - domainMin) / domainSpan, 0, 1) * TRACK_W;
      doc.text(`${b.buffettThreshold}%`, thresholdX, blockTopY + 8, { align: 'center' });
    }

    // Column 2 (Score per year) & Column 5 (5-Year Stacked Diagnostic Tracks)
    const firstTrackY = blockTopY + 17;
    if (stackedHistory.length > 0) {
      stackedHistory.forEach((pt, idx) => {
        const trackY = firstTrackY + idx * rowStep;
        const yearStatus = evaluateHistoricalStatus(b, pt.value);
        const formattedScore =
          pt.value !== null && Number.isFinite(pt.value)
            ? b.id === 'eps_growth'
              ? `${pt.value >= 0 ? '+' : ''}${pt.value.toFixed(1)}%`
              : `${pt.value.toFixed(1)}%`
            : b.id === 'eps_growth' && pt.eps !== null && pt.eps !== undefined
              ? `$${pt.eps.toFixed(2)}`
              : 'N/A';

        // Column 2: Year-aligned Score
        doc.setFont('courier', pt.fiscalYear === report.selectedFiscalYear ? 'bold' : 'normal');
        doc.setFontSize(8.2);
        doc.setTextColor(...statusRgb(yearStatus));
        doc.text(formattedScore, MARGIN_X + 206, trackY + 2.6, { align: 'right' });

        // Column 4: Year-aligned S&P Typical range from that year's respective text file
        doc.setFont('courier', pt.fiscalYear === report.selectedFiscalYear ? 'bold' : 'normal');
        doc.setFontSize(7.6);
        doc.setTextColor(
          ...(pt.fiscalYear === report.selectedFiscalYear ? INK : BRACKET_INK)
        );
        doc.text(
          pdfSafe(pt.sp500RangeLabel ?? b.sp500RangeLabel),
          MARGIN_X + 292,
          trackY + 2.5
        );

        // Year label directly left of its stacked bar
        doc.setFont('courier', pt.fiscalYear === report.selectedFiscalYear ? 'bold' : 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(
          ...(pt.fiscalYear === report.selectedFiscalYear ? INK : SUBTLE)
        );
        doc.text(String(pt.fiscalYear), YEAR_LABEL_X, trackY + 2.4, { align: 'right' });

        // Vector track sharing identical axisDomain, with that fiscal year's [ ] brackets
        drawAxisTrack(doc, b, pt.value, yearStatus, TRACK_X, trackY, TRACK_W, pt.sp500Range);
      });
    } else {
      doc.setFont('courier', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...INK);
      doc.text(pdfSafe(b.displayValue), MARGIN_X + 206, firstTrackY + 3, { align: 'right' });
      drawAxisTrack(doc, b, b.value, b.status, TRACK_X, firstTrackY, TRACK_W);
    }

    // Bottom shared axis scale labels
    const scaleY = firstTrackY + (rowCount - 1) * rowStep + 13;
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SUBTLE);
    doc.text(`${domainMin}%`, TRACK_X, scaleY, { align: 'left' });
    doc.text(`${midVal}%`, midX, scaleY, { align: 'center' });
    doc.text(`${domainMax}%`, TRACK_X + TRACK_W, scaleY, { align: 'right' });

    // Row divider
    y = blockTopY + blockH - 2;
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.5);
    doc.line(MARGIN_X, y, PAGE_W - MARGIN_X, y);
    y += 6;
  }

  // =========================================================================
  // 3. CALCULATION AUDIT & SEC XBRL VERIFICATION
  // =========================================================================
  ensureSpace(120);
  y += 10;
  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(...INK);
  doc.text('Calculation Verification & SEC XBRL Audit', MARGIN_X, y);

  y += 13;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(...MUTED);
  doc.text(
    pdfSafe(
      `Exact FY${report.selectedFiscalYear} formulas and audited SEC Form ${report.filingForm} XBRL tags used to compute each benchmark score.`
    ),
    MARGIN_X,
    y
  );

  y += 12;
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.75);
  doc.line(MARGIN_X, y, PAGE_W - MARGIN_X, y);
  y += 10;

  for (const b of report.benchmarks) {
    const formulaWrapped = doc.splitTextToSize(pdfSafe(b.substitutedFormula), 375) as string[];
    const tagsStr =
      b.components.length > 0
        ? `XBRL: ${b.components.map((c) => c.xbrlTag).join(', ')}`
        : 'XBRL: Standard tag not separately reported';
    const tagsWrapped = doc.splitTextToSize(pdfSafe(tagsStr), 375) as string[];
    const rationaleWrapped = doc.splitTextToSize(pdfSafe(b.buffettRationale), 375) as string[];
    const itemH = Math.max(
      32,
      formulaWrapped.length * 10 + tagsWrapped.length * 9 + rationaleWrapped.length * 9 + 14
    );

    ensureSpace(itemH + 6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text(
      pdfSafe(`${String(b.ruleNumber).padStart(2, '0')}. ${b.shortName}`),
      MARGIN_X,
      y
    );

    doc.setFont('courier', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...statusRgb(b.status));
    doc.text(pdfSafe(b.displayValue), MARGIN_X + 150, y, { align: 'right' });

    doc.setFont('courier', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(...INK);
    doc.text(formulaWrapped, MARGIN_X + 162, y);

    const tagsY = y + formulaWrapped.length * 10;
    doc.setFont('courier', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...SUBTLE);
    doc.text(tagsWrapped, MARGIN_X + 162, tagsY);

    const rationaleY = tagsY + tagsWrapped.length * 9 + 2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(...MUTED);
    doc.text(rationaleWrapped, MARGIN_X + 162, rationaleY);

    y += itemH;
    doc.setDrawColor(238, 238, 234);
    doc.setLineWidth(0.4);
    doc.line(MARGIN_X, y - 4, PAGE_W - MARGIN_X, y - 4);
    y += 4;
  }

  // =========================================================================
  // 4. DOWNLOADED AUDITED INCOME STATEMENTS (MULTI-YEAR TABLE)
  // =========================================================================
  const statements = report.incomeStatements;
  const incomeSectionH = 52 + (INCOME_ROWS.length + 2) * 16;
  ensureSpace(Math.min(incomeSectionH, 260));
  y += 12;

  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(...INK);
  doc.text('Downloaded Audited Income Statements', MARGIN_X, y);

  y += 13;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(...MUTED);
  doc.text(
    `USD in millions (except per-share Diluted EPS)  |  SEC EDGAR XBRL 10-K filings for CIK ${report.cik}`,
    MARGIN_X,
    y
  );

  y += 14;
  const fyCols = statements.slice(0, 5);
  const labelColW = 180;
  const colW = fyCols.length > 0 ? (CONTENT_W - labelColW) / fyCols.length : 70;

  // Table header background
  doc.setFillColor(...SOFT_BG);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.6);
  doc.rect(MARGIN_X, y - 10, CONTENT_W, 24, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text('Income Statement Line', MARGIN_X + 6, y + 3);

  fyCols.forEach((st, idx) => {
    const colRight = MARGIN_X + labelColW + (idx + 1) * colW - 6;
    doc.setFont('courier', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...(st.fiscalYear === report.selectedFiscalYear ? GREEN : INK));
    doc.text(`FY${st.fiscalYear}`, colRight, y, { align: 'right' });
    doc.setFont('courier', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...SUBTLE);
    doc.text(st.periodEnd, colRight, y + 9, { align: 'right' });
  });

  y += 22;

  for (const row of INCOME_ROWS) {
    ensureSpace(18);
    doc.setFont('helvetica', row.bold ? 'bold' : 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(...(row.bold ? INK : MUTED));
    doc.text(row.label, MARGIN_X + 6, y);

    fyCols.forEach((st, idx) => {
      const colRight = MARGIN_X + labelColW + (idx + 1) * colW - 6;
      doc.setFont('courier', row.bold ? 'bold' : 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(...(row.bold ? INK : BRACKET_INK));
      doc.text(formatMillions(row.getter(st), row.isEps), colRight, y, { align: 'right' });
    });

    y += 5;
    doc.setDrawColor(238, 238, 234);
    doc.setLineWidth(0.4);
    doc.line(MARGIN_X, y, PAGE_W - MARGIN_X, y);
    y += 11;
  }

  // Filing Dates row
  ensureSpace(18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...SUBTLE);
  doc.text('SEC Form / Filed Date', MARGIN_X + 6, y);
  fyCols.forEach((st, idx) => {
    const colRight = MARGIN_X + labelColW + (idx + 1) * colW - 6;
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.2);
    doc.text(`${st.form} (${st.filedDate.slice(0, 7)})`, colRight, y, { align: 'right' });
  });
  y += 16;

  // =========================================================================
  // 5. PAGE FOOTERS (PAGE X OF Y)
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.5);
    doc.line(MARGIN_X, FOOTER_Y - 10, PAGE_W - MARGIN_X, FOOTER_Y - 10);

    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SUBTLE);
    doc.text(
      pdfSafe(`Buffett Financial Report Card  |  ${report.ticker} (${report.companyName})  |  FY${report.selectedFiscalYear}`),
      MARGIN_X,
      FOOTER_Y
    );
    doc.text(`Page ${p} of ${totalPages}`, PAGE_W - MARGIN_X, FOOTER_Y, { align: 'right' });
  }

  const filename = `${report.ticker}_FY${report.selectedFiscalYear}_Buffett_Report_Card.pdf`;
  doc.save(filename);
}
