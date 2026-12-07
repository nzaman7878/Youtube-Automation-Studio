import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import {
  DEFAULT_DEMO_DASHBOARD_OVERVIEW,
  DashboardOverviewPage,
} from '../pages/DashboardOverviewPage';
import { useChannelStore } from '../stores/channel.store';

describe('Phase 75: Workspace Dashboard Overview UI', () => {
  beforeEach(() => {
    useChannelStore.getState().resetChannels();
  });
  it('renders /dashboard route with KPI metrics, pipeline breakdown, schedules, approvals, and automation links', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Creator Lab Studio — Dashboard Overview/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Dashboard KPIs')).toHaveTextContent('184,200');
    expect(screen.getByLabelText('Content Pipeline')).toHaveTextContent(
      'Content Pipeline Stage Distribution',
    );
    expect(screen.getByLabelText('Upcoming Schedules')).toHaveTextContent(
      'TypeScript 5.8 Architecture Patterns for AI Agents',
    );
    expect(screen.getByLabelText('Pending Approvals')).toHaveTextContent('SEO');
    expect(screen.getByLabelText('Automation Health')).toHaveTextContent(
      'Auto-Tweet New Video with AI Summary',
    );

    const inspectLink = screen.getByRole('link', { name: /Inspect All/i });
    expect(inspectLink).toHaveAttribute('href', '/automation/runs');
  });

  it('filters metrics by Channel Scope selector, triggers refresh callback, and approves pending HITL items', async () => {
    const user = userEvent.setup();
    const onRefreshOverview = vi.fn(async () => DEFAULT_DEMO_DASHBOARD_OVERVIEW);
    const onApproveRun = vi.fn(async () => undefined);

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <DashboardOverviewPage
          onRefreshOverview={onRefreshOverview}
          onApproveRun={onApproveRun}
        />
      </MemoryRouter>,
    );

    await user.selectOptions(screen.getByLabelText('Channel Scope'), 'ch-demo-2');
    expect(onRefreshOverview).toHaveBeenCalledWith('ch-demo-2');
    expect(screen.getByLabelText('Dashboard KPIs')).toHaveTextContent('42,200');
    expect(screen.getByLabelText('Upcoming Schedules')).toHaveTextContent(
      '60-Second n8n Webhook Signing Security Check',
    );

    await user.click(screen.getByRole('button', { name: /Refresh Overview/i }));
    expect(onRefreshOverview).toHaveBeenCalledTimes(2);

    const approveButtons = screen.getAllByRole('button', { name: 'Approve' });
    expect(approveButtons.length).toBeGreaterThanOrEqual(1);
    await user.click(approveButtons[0]!);
    expect(onApproveRun).toHaveBeenCalledWith('run-hitl-1');
  });
});
