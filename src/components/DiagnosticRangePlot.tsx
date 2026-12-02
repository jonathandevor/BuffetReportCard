import React from 'react';
import type { BenchmarkEvaluation, BenchmarkStatus } from '../types/financials';

interface DiagnosticRangePlotProps {
  benchmark: BenchmarkEvaluation;
  compact?: boolean;
  valueOverride?: number | null;
  statusOverride?: BenchmarkStatus;
  showTopLabel?: boolean;
  showBottomScale?: boolean;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function buildStarPoints(cx: number, cy: number, outerR: number, innerR: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push(`${(cx + Math.cos(angle) * r).toFixed(2)},${(cy + Math.sin(angle) * r).toFixed(2)}`);
  }
  return pts.join(' ');
}

export function evaluateHistoricalStatus(
  benchmark: BenchmarkEvaluation,
  value: number | null
): BenchmarkStatus {
  if (value === null || !Number.isFinite(value)) return 'not_applicable';

  switch (benchmark.id) {
    case 'gross_margin':
      return value >= 40 ? 'pass' : value >= 32 ? 'watch' : 'fail';
    case 'sga_margin':
      return value <= 30 ? 'pass' : value <= 55 ? 'watch' : 'fail';
    case 'rd_margin':
      return value <= 30 ? 'pass' : value <= 45 ? 'watch' : 'fail';
    case 'depreciation_margin':
      return value <= 10 ? 'pass' : value <= 18 ? 'watch' : 'fail';
    case 'interest_margin':
      return value <= 15 ? 'pass' : value <= 25 ? 'watch' : 'fail';
    case 'income_tax_rate':
      if (value >= 15 && value <= 28) return 'pass';
      if (value >= 10 && value <= 33) return 'watch';
      return 'fail';
    case 'net_profit_margin':
      return value >= 20 ? 'pass' : value >= 10 ? 'watch' : 'fail';
    case 'eps_growth':
      return value >= 10 ? 'pass' : value >= 5 ? 'watch' : 'fail';
  }
}

export const DiagnosticRangePlot: React.FC<DiagnosticRangePlotProps> = ({
  benchmark,
  compact = false,
  valueOverride,
  statusOverride,
  showTopLabel = true,
  showBottomScale = true,
}) => {
  const svgWidth = 360;
  const svgHeight = compact ? 24 : 28;
  const padLeft = 14;
  const padRight = 14;
  const trackWidth = svgWidth - padLeft - padRight;
  const axisY = svgHeight / 2;

  const [domainMin, domainMax] = benchmark.axisDomain;
  const domainSpan = domainMax - domainMin || 1;

  const ratioOf = (val: number) => clamp((val - domainMin) / domainSpan, 0, 1);
  const xOf = (val: number) => padLeft + ratioOf(val) * trackWidth;
  const pctOfSvg = (x: number) => (x / svgWidth) * 100;

  const spLowX = xOf(benchmark.sp500Range[0]);
  const spHighX = xOf(benchmark.sp500Range[1]);
  const thresholdX = xOf(benchmark.buffettThreshold);

  const effectiveValue = valueOverride !== undefined ? valueOverride : benchmark.value;
  const effectiveStatus = statusOverride !== undefined ? statusOverride : benchmark.status;

  const hasValue = effectiveValue !== null && Number.isFinite(effectiveValue);
  const rawValue = hasValue ? effectiveValue! : 0;
  const isUnderflow = hasValue && rawValue < domainMin;
  const isOverflow = hasValue && rawValue > domainMax;
  const starX = hasValue ? xOf(rawValue) : 0;

  // Favorable Buffett shading band
  let favStartX = padLeft;
  let favEndX = padLeft;
  if (benchmark.direction === 'higher_is_better') {
    favStartX = thresholdX;
    favEndX = padLeft + trackWidth;
  } else if (benchmark.direction === 'lower_is_better') {
    favStartX = padLeft;
    favEndX = thresholdX;
  } else if (benchmark.direction === 'target_band' && benchmark.buffettTargetBand) {
    favStartX = xOf(benchmark.buffettTargetBand[0]);
    favEndX = xOf(benchmark.buffettTargetBand[1]);
  }

  const starFill =
    effectiveStatus === 'pass'
      ? '#14532D'
      : effectiveStatus === 'watch'
        ? '#B45309'
        : effectiveStatus === 'fail'
          ? '#B91C1C'
          : '#78716C';

  // Midpoint tick for readable clinical scale
  const midVal = Math.round((domainMin + domainMax) / 2);
  const midX = xOf(midVal);

  // Square bracket [ ] SVG paths centered on axisY
  const bracketHalfH = compact ? 8.5 : 10;
  const bracketArm = 4.5;
  const leftBracketPath = `M ${(spLowX + bracketArm).toFixed(1)} ${(axisY - bracketHalfH).toFixed(1)} H ${spLowX.toFixed(1)} V ${(axisY + bracketHalfH).toFixed(1)} H ${(spLowX + bracketArm).toFixed(1)}`;
  const rightBracketPath = `M ${(spHighX - bracketArm).toFixed(1)} ${(axisY - bracketHalfH).toFixed(1)} H ${spHighX.toFixed(1)} V ${(axisY + bracketHalfH).toFixed(1)} H ${(spHighX - bracketArm).toFixed(1)}`;

  const ariaValueLabel = hasValue ? `${effectiveValue!.toFixed(1)}%` : 'Not available';
  const ariaSummary = `${benchmark.name}: Value ${ariaValueLabel}, Buffett threshold ${benchmark.buffettThresholdLabel}, S&P 500 typical range ${benchmark.sp500RangeLabel}.`;

  const padPct = pctOfSvg(padLeft);
  const thresholdPct = pctOfSvg(thresholdX);
  const midPct = pctOfSvg(midX);
  const pipeHalfH = compact ? 10 : 12;

  return (
    <div
      className="w-full min-w-[240px] max-w-[390px] select-none"
      role="img"
      aria-label={ariaSummary}
    >
      {/* Top threshold value aligned above vertical pipe — exact text-xs font-mono matching Buffett Rule */}
      {showTopLabel && (
        <div className="relative h-4 mb-0.5">
          <span
            style={{ left: `${thresholdPct.toFixed(2)}%` }}
            className="absolute bottom-0 -translate-x-1/2 text-xs font-mono font-semibold text-[#14532D] tabular-nums leading-none whitespace-nowrap"
          >
            {benchmark.buffettThreshold}%
          </span>
        </div>
      )}

      {/* Diagnostic axis SVG */}
      <svg
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        className="w-full h-auto block overflow-visible"
        aria-hidden="true"
      >
        {/* Favorable Buffett region subtle clinical tint */}
        <rect
          x={favStartX}
          y={axisY - 5}
          width={Math.max(0, favEndX - favStartX)}
          height={10}
          rx={2}
          fill="#15803D"
          fillOpacity={0.09}
        />

        {/* S&P 500 typical range subtle reference band between brackets */}
        <rect
          x={spLowX}
          y={axisY - 4}
          width={Math.max(2, spHighX - spLowX)}
          height={8}
          fill="#475569"
          fillOpacity={0.11}
        />

        {/* Main horizontal diagnostic axis */}
        <line
          x1={padLeft}
          y1={axisY}
          x2={padLeft + trackWidth}
          y2={axisY}
          stroke="#CBD5E1"
          strokeWidth={1.5}
          strokeLinecap="round"
        />

        {/* Subtle end & midpoint ticks */}
        <line x1={padLeft} y1={axisY - 3} x2={padLeft} y2={axisY + 3} stroke="#94A3B8" strokeWidth={1} />
        <line x1={midX} y1={axisY - 2.5} x2={midX} y2={axisY + 2.5} stroke="#CBD5E1" strokeWidth={1} />
        <line
          x1={padLeft + trackWidth}
          y1={axisY - 3}
          x2={padLeft + trackWidth}
          y2={axisY + 3}
          stroke="#94A3B8"
          strokeWidth={1}
        />

        {/* Square brackets [ ] marking S&P 500 typical range */}
        <path
          d={leftBracketPath}
          fill="none"
          stroke="#334155"
          strokeWidth={1.8}
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
        <path
          d={rightBracketPath}
          fill="none"
          stroke="#334155"
          strokeWidth={1.8}
          strokeLinecap="square"
          strokeLinejoin="miter"
        />

        {/* Vertical pipe | marking Buffett threshold */}
        <line
          x1={thresholdX}
          y1={axisY - pipeHalfH}
          x2={thresholdX}
          y2={axisY + pipeHalfH}
          stroke="#14532D"
          strokeWidth={2.2}
          strokeLinecap="round"
        />

        {/* Star ★ marking candidate company's current score */}
        {hasValue && (
          <g>
            {/* Outer white halo for crisp separation when near pipe/brackets */}
            <polygon
              points={buildStarPoints(starX, axisY, compact ? 7.8 : 8.6, compact ? 3.4 : 3.8)}
              fill="#FFFFFF"
              stroke="#FFFFFF"
              strokeWidth={1.5}
            />
            <polygon
              points={buildStarPoints(starX, axisY, compact ? 6.5 : 7.2, compact ? 2.8 : 3.1)}
              fill={starFill}
            />
            {isOverflow && (
              <text
                x={Math.min(svgWidth - 1, starX + 10)}
                y={axisY + 4}
                textAnchor="start"
                fontSize="12"
                fontFamily="IBM Plex Mono, monospace"
                fontWeight="600"
                fill={starFill}
              >
                &gt;
              </text>
            )}
            {isUnderflow && (
              <text
                x={Math.max(1, starX - 10)}
                y={axisY + 4}
                textAnchor="end"
                fontSize="12"
                fontFamily="IBM Plex Mono, monospace"
                fontWeight="600"
                fill={starFill}
              >
                &lt;
              </text>
            )}
          </g>
        )}
      </svg>

      {/* Bottom axis scale numbers — exact text-xs font-mono matching Buffett Rule */}
      {showBottomScale && (
        <div className="relative h-4 mt-0.5 text-xs font-mono tabular-nums leading-none">
          <span
            style={{ left: `${padPct.toFixed(2)}%` }}
            className="absolute top-0 text-[#78716C] whitespace-nowrap"
          >
            {domainMin}%
          </span>
          <span
            style={{ left: `${midPct.toFixed(2)}%` }}
            className="absolute top-0 -translate-x-1/2 text-[#94A3B8] whitespace-nowrap"
          >
            {midVal}%
          </span>
          <span
            style={{ right: `${padPct.toFixed(2)}%` }}
            className="absolute top-0 text-[#78716C] whitespace-nowrap"
          >
            {domainMax}%
          </span>
        </div>
      )}
    </div>
  );
};
