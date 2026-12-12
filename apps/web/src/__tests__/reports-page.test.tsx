import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { ReportsPage, type ReportExportPayload } from '../pages/ReportsPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 90: Reports Export Center UI (/reports) & Analytics quick export', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });

  it('navigates from TopNav Reports & Exports link to /reports, switches datasets/channel scope, and filters history', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/analytics']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('link', { name: 'Reports & Exports' }));
    expect(
      screen.getByRole('heading', { level: 1, name: /Reports Export Center/i }),
    ).toBeInTheDocument();

    // Default Channel Analytics preview shows seeded rows
    expect(screen.getByLabelText('Report Data Preview')).toHaveTextContent(
      'YouTube Quota Circuit Breaker Architecture',
    );

    // Switch dataset to A/B Test Experiments
    await user.selectOptions(screen.getByLabelText('Report Dataset'), 'AB_TESTS');
    expect(screen.getByLabelText('Report Data Preview')).toHaveTextContent(
      'Variant B (6.84% CTR)',
    );

    // Scope to Creator Lab Shorts via TopNav ChannelSwitcher
    await user.click(screen.getByRole('button', { name: 'Global Channel Switcher' }));
    await user.click(screen.getByRole('option', { name: /Creator Lab Shorts/i }));
    expect(screen.getByLabelText('Report Data Preview')).toHaveTextContent(
      '60s n8n HMAC Webhook Signing Tip',
    );
    expect(screen.getByLabelText('Report Data Preview')).not.toHaveTextContent(
      'YouTube Quota Circuit Breaker Architecture',
    );

    // Switch format to PDF and export
    await user.click(screen.getByRole('button', { name: 'PDF' }));
    await user.click(screen.getByRole('button', { name: 'Export PDF' }));

    expect(screen.getByLabelText('Export status')).toHaveTextContent(
      /Exported PDF report "yt-studio-ab-tests-2026-12-12\.pdf"/i,
    );
    expect(screen.getByLabelText('Export History')).toHaveTextContent(
      'yt-studio-ab-tests-2026-12-12.pdf',
    );

    // Filter history to PDF only
    await user.selectOptions(screen.getByLabelText('Filter history by format'), 'PDF');
    expect(screen.getByLabelText('Export History')).not.toHaveTextContent(
      'yt-studio-channel-analytics-2026-12-12.csv',
    );
    expect(screen.getByLabelText('Export History')).toHaveTextContent(
      'yt-studio-ab-tests-2026-12-12.pdf',
    );
  });

  it('produces valid CSV and %PDF-1.4 payload bytes via ReportsPage callbacks and supports deletion', async () => {
    const user = userEvent.setup();
    const exportedPayloads: ReportExportPayload[] = [];
    const onExportReport = vi.fn(async (payload: ReportExportPayload) => {
      exportedPayloads.push(payload);
    });
    const onDeleteReport = vi.fn();

    render(
      <MemoryRouter initialEntries={['/reports']}>
        <ReportsPage
          onExportReport={onExportReport}
          onDeleteReport={onDeleteReport}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(exportedPayloads).toHaveLength(1);
    const csvText = new TextDecoder().decode(exportedPayloads[0]!.payloadBytes);
    expect(csvText).toContain('Video Title,Channel,Views');
    expect(csvText).toContain('YouTube Quota Circuit Breaker Architecture');

    await user.selectOptions(screen.getByLabelText('Report Dataset'), 'COMPETITORS');
    await user.click(screen.getByRole('button', { name: 'PDF' }));
    await user.click(screen.getByRole('button', { name: '7D' }));
    await user.click(screen.getByRole('button', { name: 'Export PDF' }));

    expect(exportedPayloads).toHaveLength(2);
    const pdfText = new TextDecoder().decode(exportedPayloads[1]!.payloadBytes);
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdfText).toContain('Competitor Intelligence');

    await user.click(
      screen.getByRole('button', {
        name: 'Delete yt-studio-competitors-2026-12-12.pdf',
      }),
    );
    expect(onDeleteReport).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Export status')).toHaveTextContent(
      /Removed report from export history/i,
    );
  });

  it('supports quick Export CSV and Export PDF actions directly on ChannelAnalyticsPage', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/analytics']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /Export CSV/i }));
    expect(screen.getByLabelText('Analytics Export Status')).toHaveTextContent(
      'Generated CSV export "yt-studio-channel-analytics-28d.csv" (3 rows).',
    );

    await user.click(screen.getByRole('button', { name: '7D' }));
    await user.click(screen.getByRole('button', { name: /Export PDF/i }));
    expect(screen.getByLabelText('Analytics Export Status')).toHaveTextContent(
      'Generated PDF export "yt-studio-channel-analytics-7d.pdf" (3 rows).',
    );
  });
});
