import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import {
  QuotaMeterWidget,
  StudioBadge,
  StudioButton,
  StudioDataTable,
  StudioStatCard,
  TelemetryLogPanel,
} from '../components/ui';
import {
  STITCH_IMPORTED_SCREENS,
  STUDIO_OBSIDIAN_TOKENS,
} from '../stitch/stitch-manifest';

describe('Phase 91: Stitch Screen Import & Studio Obsidian Component Library', () => {
  it('navigates from Command Center (/) to /design-system and displays Stitch manifest & interactive primitives', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /AI YouTube Operations Command Center/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'YouTube API Quota Usage' })).toHaveAttribute(
      'aria-valuenow',
      '16',
    );

    await user.click(screen.getByRole('link', { name: /Stitch UI Library/i }));

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Studio Obsidian Component Library/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Imported Stitch Screens')).toHaveTextContent(
      STITCH_IMPORTED_SCREENS[0]!.title,
    );
    expect(screen.getByLabelText('Imported Stitch Screens')).toHaveTextContent(
      STUDIO_OBSIDIAN_TOKENS.colors.accentRed,
    );

    await user.click(screen.getByRole('button', { name: /Force Sync/i }));
    expect(screen.getByRole('log', { name: 'Live AI Telemetry Stream' })).toHaveTextContent(
      'Manual workspace sync triggered.',
    );

    await user.click(screen.getByRole('button', { name: /Reset Quota/i }));
    expect(screen.getByRole('progressbar', { name: 'YouTube API Quota Usage' })).toHaveAttribute(
      'aria-valuenow',
      '16',
    );
  });

  it('renders StudioButton, StudioBadge, StudioStatCard, QuotaMeterWidget, StudioDataTable, and TelemetryLogPanel cleanly', async () => {
    const user = userEvent.setup();
    const onDeploy = vi.fn();
    const onQuickAction = vi.fn();

    render(
      <div>
        <StudioButton variant="primary" onClick={onDeploy}>
          Deploy Workflow
        </StudioButton>
        <StudioBadge tone="emerald" pulseDot>
          Healthy
        </StudioBadge>
        <StudioStatCard
          label="Views (28D)"
          value={592600}
          delta="+12.4%"
          accent="cyan"
        />
        <QuotaMeterWidget usedUnits={8600} dailyLimit={10000} />
        <StudioDataTable
          ariaLabel="Workflow Table"
          columns={[
            { key: 'name', header: 'Name', render: (r) => r.name },
            { key: 'status', header: 'Status', render: (r) => r.status },
          ]}
          rows={[{ id: '1', name: 'CineVortex Shorts', status: 'ACTIVE' }]}
          getRowKey={(r) => r.id}
        />
        <TelemetryLogPanel
          entries={[
            {
              id: 't1',
              timestamp: '12:00:00',
              severity: 'SUCCESS',
              message: 'Published batch',
            },
          ]}
          quickActions={[{ label: 'Run Sync', onClick: onQuickAction }]}
        />
      </div>,
    );

    await user.click(screen.getByRole('button', { name: 'Deploy Workflow' }));
    expect(onDeploy).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Run Sync' }));
    expect(onQuickAction).toHaveBeenCalledTimes(1);

    expect(screen.getByText('592,600')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'YouTube API Quota Usage' })).toHaveAttribute(
      'aria-valuenow',
      '86',
    );
    expect(screen.getByRole('table', { name: 'Workflow Table' })).toHaveTextContent(
      'CineVortex Shorts',
    );
    expect(screen.getByRole('log')).toHaveTextContent('Published batch');
  });
});
