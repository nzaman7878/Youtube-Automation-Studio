import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import {
  AutomationRunsPage,
  type ExecutionRunItemView,
} from '../pages/AutomationRunsPage';

describe('Phase 70: In-app n8n Run History & Logs UI', () => {
  it('navigates to /automation/runs route and renders summary metrics and execution trace', () => {
    render(
      <MemoryRouter initialEntries={['/automation/runs']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /Automation Run History & Logs/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Execution Metrics')).toHaveTextContent('Total Runs');
    expect(screen.getByLabelText('Execution Step Logs')).toHaveTextContent(
      'YT Video Published Webhook',
    );
  });

  it('filters runs by status and search, selects failed run logs, and invokes sync refresh', async () => {
    const user = userEvent.setup();
    const freshRuns: ExecutionRunItemView[] = [
      {
        id: 'synced-run-1',
        workflowName: 'Quota Circuit Breaker Escalation',
        n8nWorkflowId: 'n8n-wf-ops',
        n8nExecutionId: 'exec-9001',
        status: 'SUCCEEDED',
        mode: 'webhook',
        startedAt: '2026-12-06T14:00:00.000Z',
        durationMs: 210,
        nodeLogs: [
          { nodeName: 'YT Ops Reliability Webhook', status: 'SUCCEEDED', executionTimeMs: 9 },
        ],
      },
    ];
    const onRefreshSync = vi.fn(async () => freshRuns);

    render(
      <MemoryRouter initialEntries={['/automation/runs']}>
        <AutomationRunsPage onRefreshSync={onRefreshSync} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'FAILED' }));
    expect(screen.getByText('Recent Executions (1)')).toBeInTheDocument();
    expect(screen.getByLabelText('Execution Step Logs')).toHaveTextContent(
      'Alert Moderation Team in Slack',
    );

    await user.click(screen.getByRole('button', { name: 'ALL' }));
    await user.type(screen.getByLabelText('Filter runs'), 'exec-5104');
    expect(screen.getByText('Recent Executions (1)')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Filter runs'));
    await user.click(screen.getByRole('button', { name: /Sync n8n Executions/i }));
    expect(onRefreshSync).toHaveBeenCalledTimes(1);
    expect(
      screen.getAllByText('Quota Circuit Breaker Escalation').length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('triggers onRetryExecution for FAILED runs and selects the retried execution trace', async () => {
    const user = userEvent.setup();
    const onRetryExecution = vi.fn(
      async (runId: string): Promise<ExecutionRunItemView> => ({
        id: 'run-retried-103',
        workflowName: 'Slack Alert & Reply Draft on Flagged Comment',
        n8nWorkflowId: 'n8n-wf-102',
        n8nExecutionId: 'exec-5105',
        retriedFromExecutionId: runId,
        retryCount: 1,
        status: 'SUCCEEDED',
        mode: 'retry',
        startedAt: '2026-12-06T12:15:00.000Z',
        durationMs: 280,
        nodeLogs: [
          {
            nodeName: 'Alert Moderation Team in Slack',
            status: 'SUCCEEDED',
            executionTimeMs: 280,
          },
        ],
      }),
    );

    render(
      <MemoryRouter initialEntries={['/automation/runs']}>
        <AutomationRunsPage onRetryExecution={onRetryExecution} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /exec-5103/i }));
    const retryBtn = screen.getByRole('button', { name: /Retry Execution/i });
    await user.click(retryBtn);

    expect(onRetryExecution).toHaveBeenCalledWith('run-demo-102');
    expect(screen.getByLabelText('Execution Step Logs')).toHaveTextContent(
      'Execution #exec-5105',
    );
    expect(screen.getByLabelText('Execution Step Logs')).toHaveTextContent('(Retry #1)');
  });
});
