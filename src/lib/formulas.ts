export const SHEET_COLUMNS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
export const SHEET_ROWS = 30;

function colToIndex(col: string): number {
  let idx = 0;
  for (let i = 0; i < col.length; i++) {
    idx = idx * 26 + (col.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function indexToCol(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function expandRange(startRef: string, endRef: string): string[] {
  const m1 = /^([A-Z]+)(\d+)$/.exec(startRef.toUpperCase());
  const m2 = /^([A-Z]+)(\d+)$/.exec(endRef.toUpperCase());
  if (!m1 || !m2) return [];
  const c1 = colToIndex(m1[1]);
  const r1 = parseInt(m1[2], 10);
  const c2 = colToIndex(m2[1]);
  const r2 = parseInt(m2[2], 10);

  const minC = Math.min(c1, c2);
  const maxC = Math.max(c1, c2);
  const minR = Math.min(r1, r2);
  const maxR = Math.max(r1, r2);

  const refs: string[] = [];
  for (let c = minC; c <= maxC && refs.length < 400; c++) {
    for (let r = minR; r <= maxR && refs.length < 400; r++) {
      refs.push(`${indexToCol(c)}${r}`);
    }
  }
  return refs;
}

export function evaluateCell(
  coord: string,
  cells: Record<string, string>,
  visited: Set<string> = new Set(),
): string {
  const raw = cells[coord] ?? '';
  if (!raw.startsWith('=')) return raw;
  if (visited.has(coord)) return '#CYCLE!';
  visited.add(coord);

  const expr = raw.slice(1).trim();
  const toNum = (ref: string): number => {
    const v = evaluateCell(ref.toUpperCase(), cells, new Set(visited));
    const n = parseFloat(v.replace(/[$,%]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  try {
    // Handle aggregate functions: SUM, AVERAGE, AVG, MIN, MAX, COUNT
    const replacedFns = expr.replace(
      /\b(SUM|AVERAGE|AVG|MIN|MAX|COUNT)\(([^)]+)\)/gi,
      (_, fnName: string, argStr: string) => {
        const parts = argStr.split(',').map((p) => p.trim());
        const vals: number[] = [];
        for (const part of parts) {
          if (part.includes(':')) {
            const [s, e] = part.split(':').map((x) => x.trim());
            const refs = expandRange(s, e);
            for (const r of refs) {
              const rawCell = cells[r];
              if (rawCell !== undefined && rawCell !== '') {
                vals.push(toNum(r));
              }
            }
          } else if (/^[A-Za-z]+\d+$/.test(part)) {
            vals.push(toNum(part));
          } else {
            const num = parseFloat(part);
            if (Number.isFinite(num)) vals.push(num);
          }
        }
        const fn = fnName.toUpperCase();
        if (fn === 'COUNT') return String(vals.length);
        if (vals.length === 0) return '0';
        if (fn === 'SUM') return String(vals.reduce((a, b) => a + b, 0));
        if (fn === 'AVERAGE' || fn === 'AVG') return String(vals.reduce((a, b) => a + b, 0) / vals.length);
        if (fn === 'MIN') return String(Math.min(...vals));
        if (fn === 'MAX') return String(Math.max(...vals));
        return '0';
      },
    );

    // Replace remaining cell refs like A1, B12
    const replacedRefs = replacedFns.replace(/\b([A-Za-z]{1,2}\d{1,2})\b/g, (_, ref: string) => {
      return String(toNum(ref));
    });

    // Safe arithmetic evaluation (digits, operators, parens, whitespace, decimal points)
    if (!/^[\d+\-*/().\s]+$/.test(replacedRefs)) {
      return '#ERR';
    }
    const val = Function(`"use strict"; return (${replacedRefs});`)() as unknown;
    if (typeof val === 'number' && Number.isFinite(val)) {
      return Number.isInteger(val) ? String(val) : val.toFixed(2);
    }
    return '#ERR';
  } catch {
    return '#ERR';
  }
}

export type SheetCellFormat = 'auto' | 'currency' | 'percent' | 'number';

export function formatSheetDisplayValue(
  display: string,
  format: SheetCellFormat = 'auto',
): string {
  if (!display || format === 'auto' || display.startsWith('#')) {
    return display;
  }
  const cleaned = display.replace(/[$,%\s,]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    return display;
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return display;

  if (format === 'currency') {
    return num.toLocaleString(undefined, {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  if (format === 'percent') {
    const pct = Math.abs(num) <= 1 ? num * 100 : num;
    return `${pct.toFixed(1)}%`;
  }
  if (format === 'number') {
    return num.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  return display;
}

