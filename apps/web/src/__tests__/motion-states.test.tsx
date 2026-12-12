import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import {
  StudioButton,
  StudioCard,
  StudioDataTable,
  StudioEmptyState,
  StudioFeedbackBanner,
  StudioStatSkeleton,
  StudioTableSkeleton,
  TelemetryLogPanel,
} from '../components/ui';
import { DashboardOverviewPage } from '../pages/DashboardOverviewPage';
import { DesignSystemPage } from '../pages/DesignSystemPage';
import { NotificationsCenterPage } from '../pages/NotificationsCenterPage';
import { ReportsPage } from '../pages/ReportsPage';

describe('Phase 92: Motion, Micro-Interactions, Empty & Loading States', () => {
  it('defines reduced-motion safety and Studio Obsidian physics motion rules in index.css', () => {
    const css = readFileSync(
      resolve(__dirname, '../index.css'),
      'utf8',
    );
    expect(css).toContain('cubic-bezier(0.16, 1, 0.3, 1)');
    expect(css).toContain('@keyframes studio-shimmer');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('renders loading skeletons, empty state CTA, dismissible feedback banner, and button loading state', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const onDismiss = vi.fn();

    render(
      <MemoryRouter>
        <div>
          <StudioButton variant="primary" isLoading>
            Deploying
          </StudioButton>
          <StudioCard interactive>Interactive Panel</StudioCard>
          <StudioStatSkeleton count={2} label="KPI Skeleton Grid" />
          <StudioTableSkeleton columns={3} rows={2} label="Table Skeleton" />
          <StudioDataTable
            ariaLabel="Workflows Table"
            columns={[{ key: 'name', header: 'Name', render: (r: { name: string }) => r.name }]}
            rows={[]}
            getRowKey={(r) => r.name}
            emptyTitle="Zero Active Pipelines"
            emptyMessage="Create your first workflow."
            emptyActionLabel="Create Workflow"
            onEmptyAction={onAction}
          />
          <StudioEmptyState
            title="No Ideas"
            description="Generate ideas with AI."
            actionHref="/ideas"
            actionLabel="Open Ideas"
          />
          <StudioFeedbackBanner
            tone="success"
            message="Saved changes cleanly."
            onDismiss={onDismiss}
          />
          <TelemetryLogPanel isLoading entries={[]} />
        </div>
      </MemoryRouter>,
    );

    const loadingBtn = screen.getByRole('button', { name: 'Deploying' });
    expect(loadingBtn).toBeDisabled();
    expect(loadingBtn).toHaveAttribute('aria-busy', 'true');

    expect(screen.getByRole('status', { name: 'KPI Skeleton Grid' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.getByRole('status', { name: 'Table Skeleton' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(
      screen.getByRole('status', { name: 'Loading Live AI Telemetry Stream' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create Workflow' }));
    expect(onAction).toHaveBeenCalledTimes(1);

    expect(screen.getByRole('link', { name: 'Open Ideas' })).toHaveAttribute(
      'href',
      '/ideas',
    );

    await user.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('supports interactive loading, empty, and toast toggles on DesignSystemPage and loading props on pages', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/design-system']}>
        <DesignSystemPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Simulate Loading' }));
    expect(
      screen.getByRole('status', { name: 'Loading Studio KPI Metrics' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('status', { name: 'Loading Sample Stitch Workflow Table' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Stop Loading State' }));
    await user.click(screen.getByRole('button', { name: 'Simulate Empty State' }));
    expect(
      screen.getByRole('region', { name: 'No Active Automation Pipelines' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Trigger Feedback Toast' }));
    expect(
      screen.getByRole('status', { name: 'Design system toast feedback' }),
    ).toHaveTextContent('AI agent pipeline simulation triggered.');
  });

  it('renders loading skeletons cleanly on ReportsPage, NotificationsCenterPage, and DashboardOverviewPage', () => {
    render(
      <MemoryRouter>
        <ReportsPage isLoading />
        <NotificationsCenterPage isLoading />
        <DashboardOverviewPage isLoading />
      </MemoryRouter>,
    );

    expect(screen.getByRole('status', { name: 'Loading Export History' })).toBeInTheDocument();
    expect(
      screen.getByRole('status', { name: 'Loading Notifications Feed' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Loading Dashboard KPIs' })).toBeInTheDocument();
  });
});
