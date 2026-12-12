import { describe, expect, it } from 'vitest';
import {
  buildPdfReportBytes,
  escapeCsvCell,
  formatCsvTable,
  GenerateReportRequestSchema,
} from '../../index.js';

describe('Phase 90: Report schemas, CSV formatting, and PDF builder', () => {
  it('validates report export requests and defaults analytics window to 28D', () => {
    const parsed = GenerateReportRequestSchema.parse({
      reportType: 'CHANNEL_ANALYTICS',
      format: 'PDF',
    });
    expect(parsed.window).toBe('28D');
    expect(parsed.reportType).toBe('CHANNEL_ANALYTICS');
    expect(parsed.format).toBe('PDF');
  });

  it('escapes RFC 4180 CSV cells and neutralizes formula injection prefixes', () => {
    expect(escapeCsvCell('Hello, "World"')).toBe('"Hello, ""World"""');
    expect(escapeCsvCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(escapeCsvCell('+1-800')).toBe("'+1-800");
    expect(escapeCsvCell(-42)).toBe('-42');

    const csv = formatCsvTable(
      ['Title', 'Views'],
      [['Video, Part 1', 12500], ['=HYPERLINK("http://evil")', 0]],
    );
    expect(csv).toBe(
      'Title,Views\r\n"Video, Part 1",12500\r\n"\'=HYPERLINK(""http://evil"")",0',
    );
  });

  it('builds valid multi-page PDF 1.4 bytes with %PDF-1.4 header and %%EOF footer', () => {
    const rows = Array.from({ length: 50 }, (_, idx) => [
      `Video Report Row #${idx + 1}`,
      (idx + 1) * 1000,
      '5.42%',
    ]);
    const bytes = buildPdfReportBytes({
      title: 'Channel Performance Report (28D)',
      subtitle: 'Workspace: Creator Lab',
      generatedAt: '2026-12-12T10:00:00.000Z',
      kpis: [
        { label: 'Total Views', value: '592,600' },
        { label: 'Engagement', value: '5.75%' },
      ],
      headers: ['Video Title', 'Views', 'Engagement'],
      rows,
    });

    const decoded = new TextDecoder().decode(bytes);
    expect(decoded.startsWith('%PDF-1.4')).toBe(true);
    expect(decoded.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(decoded).toContain('/Count 2');
    expect(decoded).toContain('Channel Performance Report \\(28D\\)');
    expect(decoded).toContain('Total Views: 592,600');
  });
});
