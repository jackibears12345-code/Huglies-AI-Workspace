import { useMemo, useState } from 'react';
import { BarChart3, Layers, LineChart, PieChart, X } from 'lucide-react';
import { evaluateCell, SHEET_COLUMNS, SHEET_ROWS } from '../lib/formulas';

interface SheetChartPanelProps {
  sheetTitle: string;
  cells: Record<string, string>;
  onSendChartToSlide?: (chartTitle: string, points: Array<{ label: string; value: number }>) => void;
  onClose: () => void;
}

type ChartType = 'bar' | 'line' | 'pie';

const PIE_COLORS = ['#111111', '#3f3f46', '#71717a', '#a1a1aa', '#2563eb', '#059669', '#d97706'];

export function SheetChartPanel({
  sheetTitle,
  cells,
  onSendChartToSlide,
  onClose,
}: SheetChartPanelProps) {
  const [chartType, setChartType] = useState<ChartType>('bar');
  const [labelCol, setLabelCol] = useState<string>('A');
  const [valueCol, setValueCol] = useState<string>('B');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const chartData = useMemo(() => {
    const points: Array<{ label: string; value: number }> = [];
    for (let r = 2; r <= SHEET_ROWS; r++) {
      const label = evaluateCell(`${labelCol}${r}`, cells).trim();
      const rawVal = evaluateCell(`${valueCol}${r}`, cells).trim();
      const num = parseFloat(rawVal.replace(/[$,%\s,]/g, ''));
      if (label && Number.isFinite(num)) {
        points.push({ label, value: num });
      }
    }
    if (points.length === 0) {
      for (let r = 1; r <= SHEET_ROWS; r++) {
        const label = evaluateCell(`${labelCol}${r}`, cells).trim();
        const rawVal = evaluateCell(`${valueCol}${r}`, cells).trim();
        const num = parseFloat(rawVal.replace(/[$,%\s,]/g, ''));
        if (label && Number.isFinite(num)) {
          points.push({ label, value: num });
        }
      }
    }
    return points.slice(0, 14);
  }, [cells, labelCol, valueCol]);

  const seriesHeader =
    evaluateCell(`${valueCol}1`, cells).trim() || `${sheetTitle || 'Sheet'} (${valueCol})`;
  const maxVal = Math.max(1, ...chartData.map((d) => Math.abs(d.value)));
  const sumPositive = Math.max(
    1,
    chartData.reduce((acc, d) => acc + Math.max(0, d.value), 0),
  );

  return (
    <div className="bg-white border-b border-neutral-200 px-5 py-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h3 className="text-xs font-semibold text-black font-display">
            Live Sheet Chart · {seriesHeader}
          </h3>
          {hoveredIdx !== null && chartData[hoveredIdx] && (
            <span className="text-xs font-mono tabular-nums text-neutral-600">
              {chartData[hoveredIdx].label}: {chartData[hoveredIdx].value.toLocaleString()}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1 text-[11px] text-neutral-600">
            Labels
            <select
              value={labelCol}
              onChange={(e) => setLabelCol(e.target.value)}
              className="px-1.5 py-1 text-[11px] font-mono bg-neutral-50 border border-neutral-200 rounded"
            >
              {SHEET_COLUMNS.map((c) => (
                <option key={c} value={c}>
                  Col {c}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1 text-[11px] text-neutral-600">
            Values
            <select
              value={valueCol}
              onChange={(e) => setValueCol(e.target.value)}
              className="px-1.5 py-1 text-[11px] font-mono bg-neutral-50 border border-neutral-200 rounded"
            >
              {SHEET_COLUMNS.map((c) => (
                <option key={c} value={c}>
                  Col {c}
                </option>
              ))}
            </select>
          </label>

          <div className="flex items-center gap-1 p-0.5 bg-neutral-100 rounded-lg">
            {(
              [
                { id: 'bar', label: 'Bar', icon: BarChart3 },
                { id: 'line', label: 'Line', icon: LineChart },
                { id: 'pie', label: 'Pie', icon: PieChart },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setChartType(t.id)}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                    chartType === t.id
                      ? 'bg-white text-black shadow-sm'
                      : 'text-neutral-600 hover:text-black'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {onSendChartToSlide && chartData.length > 0 && (
            <button
              type="button"
              onClick={() => onSendChartToSlide(seriesHeader, chartData)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-black hover:bg-neutral-800 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3 h-3" />
              To Slide
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-black cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {chartData.length === 0 ? (
        <div className="py-6 text-center text-xs text-neutral-500 bg-neutral-50 rounded-xl border border-neutral-200">
          Add text labels in Column {labelCol} and numeric values in Column {valueCol} to plot a chart.
        </div>
      ) : chartType === 'bar' ? (
        <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-4">
          <svg viewBox="0 0 680 180" className="w-full h-44 overflow-visible">
            {[0, 0.5, 1].map((pct) => {
              const y = 140 - pct * 116;
              return (
                <g key={pct}>
                  <line x1={32} y1={y} x2={665} y2={y} stroke="#e5e5e5" strokeDasharray="3 3" />
                  <text x={0} y={y + 4} fontSize="10" fill="#737373" className="font-mono">
                    {Math.round(maxVal * pct)}
                  </text>
                </g>
              );
            })}
            {chartData.map((d, idx) => {
              const slotW = 620 / chartData.length;
              const barW = Math.min(44, Math.max(14, slotW * 0.62));
              const barH = Math.max(2, (Math.max(0, d.value) / maxVal) * 116);
              const x = 42 + idx * slotW + (slotW - barW) / 2;
              const y = 140 - barH;
              return (
                <g
                  key={`${d.label}-${idx}`}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx={4}
                    fill={hoveredIdx === idx ? '#2563eb' : '#111111'}
                  />
                  <text
                    x={x + barW / 2}
                    y={162}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#525252"
                  >
                    {d.label.length > 10 ? `${d.label.slice(0, 9)}…` : d.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      ) : chartType === 'line' ? (
        <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-4">
          <svg viewBox="0 0 680 180" className="w-full h-44 overflow-visible">
            {[0, 0.5, 1].map((pct) => {
              const y = 140 - pct * 116;
              return (
                <g key={pct}>
                  <line x1={32} y1={y} x2={665} y2={y} stroke="#e5e5e5" strokeDasharray="3 3" />
                  <text x={0} y={y + 4} fontSize="10" fill="#737373" className="font-mono">
                    {Math.round(maxVal * pct)}
                  </text>
                </g>
              );
            })}
            {chartData.length > 1 && (
              <polyline
                fill="none"
                stroke="#111111"
                strokeWidth="2.5"
                points={chartData
                  .map((d, idx) => {
                    const x = 52 + (idx / (chartData.length - 1)) * 595;
                    const y = 140 - (Math.max(0, d.value) / maxVal) * 116;
                    return `${x},${y}`;
                  })
                  .join(' ')}
              />
            )}
            {chartData.map((d, idx) => {
              const x =
                chartData.length === 1
                  ? 340
                  : 52 + (idx / (chartData.length - 1)) * 595;
              const y = 140 - (Math.max(0, d.value) / maxVal) * 116;
              return (
                <g
                  key={`${d.label}-${idx}`}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="cursor-pointer"
                >
                  <circle
                    cx={x}
                    cy={y}
                    r={hoveredIdx === idx ? 6 : 4}
                    fill={hoveredIdx === idx ? '#2563eb' : '#111111'}
                  />
                  <text x={x} y={162} textAnchor="middle" fontSize="10" fill="#525252">
                    {d.label.length > 10 ? `${d.label.slice(0, 9)}…` : d.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      ) : (
        <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-4 flex flex-wrap items-center justify-center gap-8">
          <svg viewBox="0 0 160 160" className="w-40 h-40">
            {(() => {
              let startAngle = -Math.PI / 2;
              return chartData.map((d, idx) => {
                const val = Math.max(0, d.value);
                const sliceAngle = (val / sumPositive) * Math.PI * 2;
                const endAngle = startAngle + sliceAngle;
                const r = 64;
                const cx = 80;
                const cy = 80;
                const x1 = cx + r * Math.cos(startAngle);
                const y1 = cy + r * Math.sin(startAngle);
                const x2 = cx + r * Math.cos(endAngle);
                const y2 = cy + r * Math.sin(endAngle);
                const largeArc = sliceAngle > Math.PI ? 1 : 0;
                const pathData =
                  sliceAngle >= Math.PI * 1.999
                    ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
                    : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
                startAngle = endAngle;
                return (
                  <path
                    key={`${d.label}-${idx}`}
                    d={pathData}
                    fill={PIE_COLORS[idx % PIE_COLORS.length]}
                    stroke="#fafafa"
                    strokeWidth="1.5"
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className="cursor-pointer transition-opacity hover:opacity-85"
                  />
                );
              });
            })()}
          </svg>

          <div className="space-y-1.5 max-w-xs">
            {chartData.slice(0, 7).map((d, idx) => (
              <div key={`${d.label}-${idx}`} className="flex items-center justify-between gap-4 text-xs">
                <span className="inline-flex items-center gap-2 text-neutral-800 truncate">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                  />
                  {d.label}
                </span>
                <span className="font-mono tabular-nums text-neutral-600">
                  {d.value.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
