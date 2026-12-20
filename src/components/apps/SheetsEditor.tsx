import { useEffect, useState } from 'react';
import { BarChart3, DollarSign, Download, Layers, Percent, Plus, Save, Star } from 'lucide-react';
import {
  evaluateCell,
  formatSheetDisplayValue,
  SHEET_COLUMNS,
  SHEET_ROWS,
  type SheetCellFormat,
} from '../../lib/formulas';
import { SheetChartPanel } from '../SheetChartPanel';
import type { WorkspaceItem } from '../../types/workspace';

interface SheetsEditorProps {
  items: WorkspaceItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onCreate: (title?: string) => Promise<void>;
  onSave: (id: string, patch: Partial<WorkspaceItem>) => Promise<void>;
  onExportToSlide?: (title: string, cells: Record<string, string>) => void;
}

function parseCellFormats(fileMeta?: WorkspaceItem['fileMeta']): Record<string, SheetCellFormat> {
  try {
    const raw = (fileMeta as Record<string, unknown> | undefined)?.cellFormatsJson;
    if (typeof raw !== 'string' || !raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SheetCellFormat>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function SheetsEditor({
  items,
  activeId,
  onSelect,
  onCreate,
  onSave,
  onExportToSlide,
}: SheetsEditorProps) {
  const sheets = items.filter((item) => item.type === 'sheet');
  const activeSheet = sheets.find((s) => s.id === activeId) || sheets[0] || null;

  const [title, setTitle] = useState(activeSheet?.title || '');
  const [cells, setCells] = useState<Record<string, string>>(activeSheet?.sheetCells || {});
  const [cellFormats, setCellFormats] = useState<Record<string, SheetCellFormat>>(() =>
    parseCellFormats(activeSheet?.fileMeta),
  );
  const [selectedCell, setSelectedCell] = useState('A1');
  const [editingCell, setEditingCell] = useState<string | null>(null);
  const [showCharts, setShowCharts] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setTitle(activeSheet?.title || '');
    setCells(activeSheet?.sheetCells || {});
    setCellFormats(parseCellFormats(activeSheet?.fileMeta));
    setDirty(false);
  }, [activeSheet?.id, activeSheet?.title, activeSheet?.sheetCells, activeSheet?.fileMeta]);

  const updateCell = (coord: string, value: string) => {
    setCells((prev) => {
      const next = { ...prev };
      if (value === '') {
        delete next[coord];
      } else {
        next[coord] = value;
      }
      return next;
    });
    setDirty(true);
  };

  const setSelectedFormat = (fmt: SheetCellFormat) => {
    setCellFormats((prev) => {
      const next = { ...prev };
      if (fmt === 'auto') {
        delete next[selectedCell];
      } else {
        next[selectedCell] = fmt;
      }
      return next;
    });
    setDirty(true);
  };

  const handleSave = async () => {
    if (!activeSheet) return;
    setSaving(true);
    try {
      const nextMeta = {
        ...(activeSheet.fileMeta || {}),
        cellFormatsJson: JSON.stringify(cellFormats).slice(0, 15000),
      };
      await onSave(activeSheet.id, {
        title: title.trim() || 'Untitled Spreadsheet',
        sheetCells: cells,
        fileMeta: nextMeta as WorkspaceItem['fileMeta'],
      });
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    const lines: string[] = [];
    for (let r = 1; r <= SHEET_ROWS; r++) {
      const rowVals = SHEET_COLUMNS.map((c) => {
        const val = evaluateCell(`${c}${r}`, cells);
        return `"${val.replace(/"/g, '""')}"`;
      });
      if (rowVals.some((v) => v !== '""')) {
        lines.push(rowVals.join(','));
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'sheet').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-full bg-neutral-50 text-black">
      <aside className="w-60 shrink-0 bg-white border-r border-neutral-200 flex flex-col">
        <div className="p-3.5 border-b border-neutral-200 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-neutral-800">Spreadsheets</span>
          <button
            type="button"
            onClick={() => onCreate()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-black rounded-md hover:bg-neutral-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Sheet
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {sheets.length === 0 ? (
            <p className="text-xs text-neutral-500 p-3">No spreadsheets yet.</p>
          ) : (
            sheets.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onSelect(s.id)}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                  activeSheet?.id === s.id
                    ? 'bg-black text-white font-semibold'
                    : 'text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                <div className="truncate">{s.title}</div>
                <div
                  className={`text-[11px] tabular-nums mt-0.5 ${
                    activeSheet?.id === s.id ? 'text-neutral-300' : 'text-neutral-500'
                  }`}
                >
                  {Object.keys(s.sheetCells || {}).length} cells
                </div>
              </button>
            ))
          )}
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        {!activeSheet ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <p className="text-sm font-medium text-neutral-800">No spreadsheet selected</p>
            <button
              type="button"
              onClick={() => onCreate('Untitled Spreadsheet')}
              className="px-4 py-2 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 cursor-pointer"
            >
              Create First Sheet
            </button>
          </div>
        ) : (
          <>
            <div className="bg-white border-b border-neutral-200 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <input
                  type="text"
                  value={title}
                  maxLength={180}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setDirty(true);
                  }}
                  aria-label="Spreadsheet title"
                  className="text-base font-semibold text-black bg-transparent border border-transparent hover:border-neutral-200 focus:border-black focus:outline-none rounded-md px-2 py-1 min-w-0 w-full max-w-md"
                />
                <button
                  type="button"
                  onClick={() => onSave(activeSheet.id, { starred: !activeSheet.starred })}
                  className="p-1.5 rounded-md hover:bg-neutral-100 text-neutral-600 cursor-pointer shrink-0"
                >
                  <Star
                    className={`w-4 h-4 ${
                      activeSheet.starred ? 'fill-black text-black' : ''
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowCharts((v) => !v)}
                  title="Plot live Bar, Line, or Pie chart"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap shrink-0 ${
                    showCharts
                      ? 'bg-black text-white'
                      : 'text-neutral-800 bg-neutral-100 hover:bg-neutral-200'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  Charts
                </button>
                {onExportToSlide && (
                  <button
                    type="button"
                    onClick={() => onExportToSlide(title, cells)}
                    title="Send spreadsheet summary to Huglies Slides"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Send to Slide
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : dirty ? 'Save Sheet' : 'Saved'}
                </button>
              </div>
            </div>

            <div className="bg-white border-b border-neutral-200 px-4 py-1.5 flex flex-wrap items-center gap-3">
              <span className="px-2 py-0.5 text-xs font-mono font-semibold text-black bg-neutral-100 rounded tabular-nums min-w-[44px] text-center">
                {selectedCell}
              </span>
              <span className="text-xs font-mono text-neutral-400">fx</span>
              <input
                type="text"
                value={cells[selectedCell] ?? ''}
                onChange={(e) => updateCell(selectedCell, e.target.value)}
                placeholder="Enter value or formula like =SUM(B2:B5)"
                className="flex-1 min-w-[180px] text-xs font-mono text-black bg-transparent focus:outline-none py-1"
              />
              <div className="flex items-center gap-1 border-l border-neutral-200 pl-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedFormat('currency')}
                  title="Format selected cell as Currency ($)"
                  className={`p-1.5 rounded text-xs cursor-pointer ${
                    cellFormats[selectedCell] === 'currency'
                      ? 'bg-black text-white'
                      : 'text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  <DollarSign className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFormat('percent')}
                  title="Format selected cell as Percent (%)"
                  className={`p-1.5 rounded text-xs cursor-pointer ${
                    cellFormats[selectedCell] === 'percent'
                      ? 'bg-black text-white'
                      : 'text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  <Percent className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFormat('number')}
                  title="Format selected cell with 2 decimals"
                  className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer ${
                    cellFormats[selectedCell] === 'number'
                      ? 'bg-black text-white'
                      : 'text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  0.00
                </button>
                {cellFormats[selectedCell] && cellFormats[selectedCell] !== 'auto' && (
                  <button
                    type="button"
                    onClick={() => setSelectedFormat('auto')}
                    className="px-2 py-1 rounded text-[11px] text-neutral-500 hover:text-black cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {showCharts && (
              <SheetChartPanel
                sheetTitle={title}
                cells={cells}
                onSendChartToSlide={
                  onExportToSlide
                    ? (chartTitle, points) => {
                        const synthetic: Record<string, string> = {
                          A1: 'Label',
                          B1: chartTitle,
                        };
                        points.forEach((pt, idx) => {
                          synthetic[`A${idx + 2}`] = pt.label;
                          synthetic[`B${idx + 2}`] = String(pt.value);
                        });
                        onExportToSlide(chartTitle, synthetic);
                      }
                    : undefined
                }
                onClose={() => setShowCharts(false)}
              />
            )}

            <div className="flex-1 overflow-auto bg-white">
              <table className="border-collapse w-max min-w-full text-xs">
                <thead className="sticky top-0 z-10 bg-neutral-50">
                  <tr>
                    <th className="w-11 border-b border-r border-neutral-200 py-1.5 text-neutral-400 font-mono font-medium" />
                    {SHEET_COLUMNS.map((col) => (
                      <th
                        key={col}
                        className="w-32 border-b border-r border-neutral-200 py-1.5 px-2 text-center font-mono font-semibold text-neutral-700"
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: SHEET_ROWS }, (_, rowIdx) => {
                    const r = rowIdx + 1;
                    return (
                      <tr key={r} className="h-9">
                        <td className="border-b border-r border-neutral-200 bg-neutral-50 text-center font-mono text-neutral-500 tabular-nums">
                          {r}
                        </td>
                        {SHEET_COLUMNS.map((col) => {
                          const coord = `${col}${r}`;
                          const isSelected = selectedCell === coord;
                          const isEditing = editingCell === coord;
                          const raw = cells[coord] ?? '';
                          const evaluated = evaluateCell(coord, cells);
                          const display = formatSheetDisplayValue(
                            evaluated,
                            cellFormats[coord] || 'auto',
                          );
                          const isNumeric = evaluated !== '' && /^-?[\d,.]+$/.test(evaluated);

                          return (
                            <td
                              key={coord}
                              onClick={() => setSelectedCell(coord)}
                              onDoubleClick={() => setEditingCell(coord)}
                              className={`border-b border-r border-neutral-200 px-2 py-1 relative cursor-cell ${
                                isSelected ? 'ring-2 ring-inset ring-black bg-neutral-100/70' : 'hover:bg-neutral-50'
                              }`}
                            >
                              {isEditing ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={raw}
                                  onChange={(e) => updateCell(coord, e.target.value)}
                                  onBlur={() => setEditingCell(null)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === 'Escape') {
                                      setEditingCell(null);
                                    }
                                  }}
                                  className="w-full h-full bg-white font-mono text-xs text-black focus:outline-none"
                                />
                              ) : (
                                <div
                                  className={`truncate font-mono text-xs text-neutral-900 ${
                                    isNumeric ? 'text-right tabular-nums' : 'text-left'
                                  } ${r === 1 ? 'font-semibold text-black' : ''}`}
                                >
                                  {display}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
