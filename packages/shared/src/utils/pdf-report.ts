import { type ReportCellValue } from '../schemas/report.schema.js';

export interface PdfReportKpi {
  label: string;
  value: string;
}

export interface PdfReportInput {
  title: string;
  subtitle?: string;
  generatedAt?: string;
  kpis?: readonly PdfReportKpi[];
  headers: readonly string[];
  rows: readonly (readonly ReportCellValue[])[];
}

function sanitizePdfText(input: string): string {
  const normalized = input
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/[\r\n]+/g, ' ');

  let ascii = '';
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    if (code >= 32 && code <= 126) {
      const ch = normalized[i]!;
      if (ch === '\\' || ch === '(' || ch === ')') {
        ascii += `\\${ch}`;
      } else {
        ascii += ch;
      }
    } else {
      ascii += '?';
    }
  }
  return ascii;
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(1, maxLength - 3))}...`;
}

interface PdfLineSpec {
  text: string;
  bold?: boolean;
  size?: number;
}

function formatTableRowLine(
  cells: readonly string[],
  widths: readonly number[],
): string {
  return cells
    .map((cell, idx) => {
      const width = widths[idx] ?? 16;
      return truncateText(cell, width).padEnd(width, ' ');
    })
    .join(' | ');
}

/**
 * Generates a valid, paginated PDF 1.4 binary document as Uint8Array with zero external dependencies.
 */
export function buildPdfReportBytes(input: PdfReportInput): Uint8Array {
  const colCount = Math.max(1, input.headers.length);
  const perColWidth = Math.max(10, Math.floor((86 - (colCount - 1) * 3) / colCount));
  const widths = input.headers.map((h) => Math.max(perColWidth, Math.min(28, h.length + 2)));

  const lines: PdfLineSpec[] = [
    { text: input.title, bold: true, size: 15 },
  ];

  if (input.subtitle) {
    lines.push({ text: input.subtitle, size: 10 });
  }
  if (input.generatedAt) {
    lines.push({ text: `Generated: ${input.generatedAt}`, size: 9 });
  }

  lines.push({ text: '' });

  if (input.kpis && input.kpis.length > 0) {
    lines.push({ text: 'Summary KPIs', bold: true, size: 11 });
    for (const kpi of input.kpis) {
      lines.push({ text: `- ${kpi.label}: ${kpi.value}`, size: 10 });
    }
    lines.push({ text: '' });
  }

  const headerLine = formatTableRowLine(input.headers, widths);
  const dividerLine = '-'.repeat(Math.min(96, Math.max(headerLine.length, 40)));

  lines.push({ text: headerLine, bold: true, size: 9 });
  lines.push({ text: dividerLine, size: 9 });

  if (input.rows.length === 0) {
    lines.push({ text: '(No matching rows for the selected scope)', size: 9 });
  } else {
    for (const row of input.rows) {
      const cells = input.headers.map((_, idx) =>
        row[idx] === null || row[idx] === undefined ? '' : String(row[idx]),
      );
      lines.push({ text: formatTableRowLine(cells, widths), size: 9 });
    }
  }

  const linesPerPage = 42;
  const pages: PdfLineSpec[][] = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) {
    pages.push([{ text: input.title, bold: true, size: 14 }]);
  }

  const encoder = new TextEncoder();
  const pageCount = pages.length;
  // Objects:
  // 1 = Catalog
  // 2 = Pages
  // 3 = Helvetica (F1)
  // 4 = Helvetica-Bold (F2)
  // For each page p (0..pageCount-1):
  //   pageObjId = 5 + p * 2
  //   contentObjId = 6 + p * 2
  const objects: string[] = [];

  const pageIds: number[] = [];
  for (let p = 0; p < pageCount; p += 1) {
    pageIds.push(5 + p * 2);
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>\nendobj\n`;
  objects[3] =
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n';
  objects[4] =
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n';

  for (let p = 0; p < pageCount; p += 1) {
    const pageObjId = 5 + p * 2;
    const contentObjId = 6 + p * 2;
    const pageLines = pages[p] ?? [];

    const streamOps: string[] = ['BT'];
    let y = 752;
    for (const line of pageLines) {
      const fontKey = line.bold ? '/F2' : '/F1';
      const fontSize = line.size ?? 9;
      streamOps.push(`${fontKey} ${fontSize} Tf`);
      streamOps.push(`1 0 0 1 40 ${y} Tm`);
      streamOps.push(`(${sanitizePdfText(line.text)}) Tj`);
      y -= fontSize >= 13 ? 20 : 15;
    }
    streamOps.push(`/F1 8 Tf 1 0 0 1 40 28 Tm (YT Automation Studio - Page ${p + 1} of ${pageCount}) Tj`);
    streamOps.push('ET');

    const streamBody = streamOps.join('\n');
    const streamLength = encoder.encode(streamBody).length;

    objects[pageObjId] =
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`;
    objects[contentObjId] =
      `${contentObjId} 0 obj\n<< /Length ${streamLength} >>\nstream\n${streamBody}\nendstream\nendobj\n`;
  }

  const chunks: Uint8Array[] = [];
  const headerBytes = encoder.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  chunks.push(headerBytes);

  let currentOffset = headerBytes.length;
  const totalObjects = 4 + pageCount * 2;
  const offsets: number[] = [0];

  for (let id = 1; id <= totalObjects; id += 1) {
    offsets[id] = currentOffset;
    const objBytes = encoder.encode(objects[id] ?? '');
    chunks.push(objBytes);
    currentOffset += objBytes.length;
  }

  const xrefLines = [`xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`];
  for (let id = 1; id <= totalObjects; id += 1) {
    xrefLines.push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer =
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${currentOffset}\n%%EOF\n`;

  chunks.push(encoder.encode(xrefLines.join('') + trailer));

  const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
  const result = new Uint8Array(totalLength);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.length;
  }
  return result;
}
