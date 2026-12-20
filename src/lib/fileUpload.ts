import type { WorkspaceItem, WorkspaceItemType } from '../types/workspace';

export type SuggestedImportMode = 'file' | 'doc' | 'sheet';

export interface ProcessedUploadFile {
  id: string;
  originalName: string;
  title: string;
  sizeBytes: number;
  mimeType: string;
  kind: 'image' | 'csv' | 'markdown' | 'text' | 'code' | 'pdf' | 'binary';
  supportedModes: SuggestedImportMode[];
  selectedMode: SuggestedImportMode;
  docText: string;
  sheetCells: Record<string, string>;
  summary: string;
  previewImageUrl?: string;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function parseDelimitedRow(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function colIndexToLetter(index: number): string {
  // Supports A-Z (up to 26 columns cleanly)
  return String.fromCharCode(65 + Math.min(25, Math.max(0, index)));
}

export function parseCsvToSheetCells(rawText: string, delimiter = ','): Record<string, string> {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  const cells: Record<string, string> = {};
  let cellCount = 0;
  const maxCells = 580; // Strictly below firestore.rules limit of 600

  for (let r = 0; r < lines.length && cellCount < maxCells; r++) {
    const cols = parseDelimitedRow(lines[r], delimiter);
    for (let c = 0; c < Math.min(26, cols.length) && cellCount < maxCells; c++) {
      const val = cols[c];
      if (val !== '') {
        cells[`${colIndexToLetter(c)}${r + 1}`] = val.slice(0, 500);
        cellCount++;
      }
    }
  }
  return cells;
}

async function compressImageFileToDataUrl(
  file: File,
  maxDataUrlChars = 175000,
): Promise<{ dataUrl: string; width: number; height: number; mimeType: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image.'));
      el.src = objectUrl;
    });

    const origW = img.naturalWidth || 800;
    const origH = img.naturalHeight || 600;
    const sizes = [1280, 960, 720, 512];
    const qualities = [0.84, 0.72, 0.58, 0.45];

    for (const maxDim of sizes) {
      const scale = Math.min(1, maxDim / Math.max(origW, origH));
      const w = Math.max(1, Math.round(origW * scale));
      const h = Math.max(1, Math.round(origH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D unavailable.');
      ctx.drawImage(img, 0, 0, w, h);

      for (const q of qualities) {
        const mime = file.type === 'image/png' && w <= 720 && q === qualities[0] ? 'image/png' : 'image/jpeg';
        const dataUrl = canvas.toDataURL(mime, q);
        if (dataUrl.length <= maxDataUrlChars) {
          return { dataUrl, width: origW, height: origH, mimeType: mime };
        }
      }
    }

    // Final ultra-compact fallback
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 360 / Math.max(origW, origH));
    canvas.width = Math.max(1, Math.round(origW * scale));
    canvas.height = Math.max(1, Math.round(origH * scale));
    const ctx = canvas.getContext('2d');
    ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const fallbackUrl = canvas.toDataURL('image/jpeg', 0.4).slice(0, maxDataUrlChars);
    return { dataUrl: fallbackUrl, width: origW, height: origH, mimeType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function readBlobAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

function stripExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

export async function processUploadedFile(file: File): Promise<ProcessedUploadFile> {
  const name = file.name.slice(0, 180) || 'Uploaded File';
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
  const id = `up_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  // 1. SVG Images
  if (file.type === 'image/svg+xml' || ext === 'svg') {
    const rawSvg = (await file.text()).slice(0, 175000);
    const dataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(rawSvg)}`.slice(0, 185000);
    return {
      id,
      originalName: name,
      title: name,
      sizeBytes: file.size,
      mimeType: 'image/svg+xml',
      kind: 'image',
      supportedModes: ['file'],
      selectedMode: 'file',
      docText: dataUrl,
      sheetCells: {},
      summary: `SVG Image (${formatFileSize(file.size)})`,
      previewImageUrl: dataUrl,
    };
  }

  // 2. Raster Images
  if (
    file.type.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)
  ) {
    const compressed = await compressImageFileToDataUrl(file);
    return {
      id,
      originalName: name,
      title: name,
      sizeBytes: file.size,
      mimeType: compressed.mimeType,
      kind: 'image',
      supportedModes: ['file'],
      selectedMode: 'file',
      docText: compressed.dataUrl,
      sheetCells: {},
      summary: `Image ${compressed.width}×${compressed.height} (${formatFileSize(file.size)})`,
      previewImageUrl: compressed.dataUrl,
    };
  }

  // 3. CSV / TSV Spreadsheets
  if (ext === 'csv' || ext === 'tsv' || file.type === 'text/csv') {
    const raw = (await file.text()).slice(0, 190000);
    const delimiter = ext === 'tsv' ? '\t' : ',';
    const sheetCells = parseCsvToSheetCells(raw, delimiter);
    return {
      id,
      originalName: name,
      title: stripExtension(name),
      sizeBytes: file.size,
      mimeType: file.type || 'text/csv',
      kind: 'csv',
      supportedModes: ['sheet', 'file'],
      selectedMode: 'sheet',
      docText: raw,
      sheetCells,
      summary: `CSV Table (${Object.keys(sheetCells).length} cells, ${formatFileSize(file.size)})`,
    };
  }

  // 4. Markdown & Plain Text
  if (ext === 'md' || ext === 'markdown' || ext === 'txt' || ext === 'log') {
    const raw = (await file.text()).slice(0, 190000);
    return {
      id,
      originalName: name,
      title: stripExtension(name),
      sizeBytes: file.size,
      mimeType: file.type || (ext === 'md' ? 'text/markdown' : 'text/plain'),
      kind: ext === 'md' || ext === 'markdown' ? 'markdown' : 'text',
      supportedModes: ['doc', 'file'],
      selectedMode: ext === 'md' || ext === 'markdown' ? 'doc' : 'file',
      docText: raw,
      sheetCells: {},
      summary: `Text Document (${formatFileSize(file.size)})`,
    };
  }

  // 5. Code & Structured Data Files
  const codeExts = new Set([
    'json', 'js', 'jsx', 'ts', 'tsx', 'html', 'css', 'scss',
    'py', 'rb', 'go', 'rs', 'java', 'sql', 'xml', 'yml', 'yaml', 'sh', 'env', 'toml',
  ]);
  if (
    codeExts.has(ext) ||
    file.type.startsWith('text/') ||
    file.type === 'application/json' ||
    file.type === 'application/xml'
  ) {
    const raw = (await file.text()).slice(0, 190000);
    return {
      id,
      originalName: name,
      title: name,
      sizeBytes: file.size,
      mimeType: file.type || 'text/plain',
      kind: 'code',
      supportedModes: ['file', 'doc'],
      selectedMode: 'file',
      docText: raw,
      sheetCells: {},
      summary: `${ext ? ext.toUpperCase() : 'Text'} file (${formatFileSize(file.size)})`,
    };
  }

  // 6. PDF or Binary files (store data URL if compact enough for Firestore doc limits, else clean metadata)
  const isPdf = file.type === 'application/pdf' || ext === 'pdf';
  if (file.size <= 125_000) {
    const dataUrl = await readBlobAsDataUrl(file);
    if (dataUrl.length <= 185_000) {
      return {
        id,
        originalName: name,
        title: name,
        sizeBytes: file.size,
        mimeType: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream'),
        kind: isPdf ? 'pdf' : 'binary',
        supportedModes: ['file'],
        selectedMode: 'file',
        docText: dataUrl,
        sheetCells: {},
        summary: `${isPdf ? 'PDF' : 'Binary'} file (${formatFileSize(file.size)})`,
      };
    }
  }

  return {
    id,
    originalName: name,
    title: name,
    sizeBytes: file.size,
    mimeType: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream'),
    kind: isPdf ? 'pdf' : 'binary',
    supportedModes: ['file'],
    selectedMode: 'file',
    docText: `Uploaded file: ${name}\nType: ${file.type || 'Unknown'}\nSize: ${formatFileSize(file.size)}\n\nNote: Binary preview is stored for files up to 125 KB; file metadata is saved in your workspace.`,
    sheetCells: {},
    summary: `${isPdf ? 'PDF' : 'File'} metadata (${formatFileSize(file.size)})`,
  };
}

export function buildWorkspacePayloadFromUpload(item: ProcessedUploadFile): {
  type: WorkspaceItemType;
  title: string;
  docText: string;
  sheetCells: Record<string, string>;
  fileMeta: WorkspaceItem['fileMeta'];
} {
  if (item.selectedMode === 'sheet') {
    return {
      type: 'sheet',
      title: item.title.slice(0, 180),
      docText: '',
      sheetCells: item.sheetCells,
      fileMeta: {
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        summary: item.summary,
      },
    };
  }
  if (item.selectedMode === 'doc') {
    return {
      type: 'doc',
      title: item.title.slice(0, 180),
      docText: item.docText.slice(0, 190000),
      sheetCells: {},
      fileMeta: {
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        summary: item.summary,
      },
    };
  }
  return {
    type: 'file',
    title: item.originalName.slice(0, 180),
    docText: item.docText.slice(0, 190000),
    sheetCells: {},
    fileMeta: {
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      summary: item.summary,
    },
  };
}
