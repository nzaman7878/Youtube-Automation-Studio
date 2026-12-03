import { describe, it, expect } from 'vitest';
import { AgentType } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  buildContentCalendarPromptVariables,
  getUtcDayOfWeekName,
  resolveConflictFreeSlotDate,
} from '../index.js';

describe('Phase 57: Content calendar agent (@yt-studio/agents)', () => {
  it('resolves conflict-free dates respecting minSpacingDays and formats calendar prompt variables', () => {
    const shifted = resolveConflictFreeSlotDate({
      candidateDate: '2026-12-10',
      occupiedDates: ['2026-12-09', '2026-12-12'],
      minSpacingDays: 3,
    });
    expect(shifted.shifted).toBe(true);
    // diff from 12-09 is 3 on 12-12 (conflicts with 12-12), next clear >= 3 days after 12-12 is 12-15
    expect(shifted.resolvedDate).toBe('2026-12-15');
    expect(getUtcDayOfWeekName('2026-12-15')).toBe('Tuesday');

    const vars = buildContentCalendarPromptVariables({
      channelName: 'Infra Academy',
      horizonDays: 21,
      cadence: 'BIWEEKLY',
      startDate: '2026-12-08',
      timezone: 'America/New_York',
      minSpacingDays: 2,
      preferredPublishDays: ['TUE', 'FRI'],
      contentPillars: ['Kubernetes', 'Postgres'],
      backlogTitles: ['Zero-Downtime Postgres Upgrades'],
      blockedDates: ['2026-12-10'],
    });

    expect(vars['channelName']).toBe('Infra Academy');
    expect(vars['horizonDays']).toBe('21');
    expect(vars['cadence']).toBe('BIWEEKLY');
    expect(vars['schedulingBrief']).toContain('Avoid occupied upload dates: 2026-12-10');
    expect(vars['schedulingBrief']).toContain('Zero-Downtime Postgres Upgrades');
  });

  it('repairs empty schedules, shifts blocked/too-close slots, aggregates pillarBalance, and enforces missing variables', async () => {
    let attempts = 0;
    const geminiMock = new DeterministicMockLlmProvider({
      provider: 'gemini',
      responder: async () => {
        attempts += 1;
        if (attempts === 1) {
          // Empty slots triggers LangGraph repair retry
          return {
            content: JSON.stringify({
              horizonDays: 14,
              cadenceSummary: 'Empty initial pass',
              slots: [],
            }),
            tokenUsage: { promptTokens: 110, completionTokens: 20, totalTokens: 130 },
          };
        }

        return {
          content: JSON.stringify({
            horizonDays: 14,
            timezone: 'UTC',
            cadenceSummary: '2 deep dives plus 1 short funnel per week',
            slots: [
              {
                slotDate: '2026-12-10',
                dayOfWeek: 'Thursday',
                title: 'Kubernetes OOM Debugging',
                format: 'LONG_FORM',
                pillar: 'Kubernetes',
                priority: 'ANCHOR',
                rationale: 'High SRE pain point search volume',
              },
              {
                slotDate: '2026-12-11',
                dayOfWeek: 'Friday',
                title: 'PgBouncer Transaction Pooling Quick Win',
                format: 'SHORTS',
                pillar: 'Postgres',
                priority: 'SHORTS_FUNNEL',
                rationale: 'Short funnel feeding main Postgres video',
              },
            ],
          }),
          tokenUsage: { promptTokens: 220, completionTokens: 180, totalTokens: 400 },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'gemini',
      adapters: { gemini: geminiMock },
    });
    const registry = new AgentRegistry(true);

    const res = await registry.execute(
      AgentType.CONTENT_CALENDAR,
      {
        workspaceId: 'ws-cal-57',
        threadId: 'cal-thread-57',
        input: {
          horizonDays: 14,
          cadence: 'BIWEEKLY',
          startDate: '2026-12-08',
          preferredPublishHourUtc: 16,
          minSpacingDays: 2,
          blockedDates: ['2026-12-10'],
        },
      },
      { llmRouter: router },
    );

    expect(attempts).toBe(2);
    expect(res.status).toBe('COMPLETED');

    const out = res.output as Record<string, unknown>;
    const slots = out['slots'] as Array<Record<string, unknown>>;
    expect(slots).toHaveLength(2);
    // Slot 1 tried 2026-12-10 (blocked), shifted to 2026-12-12 (>= 2 days after 12-10)
    //Wait: Slot 2 (2026-12-11) sorted cleanly after Slot 1 before conflict shift -> resolves relative to 2026-12-10 & 2026-12-12 => 2026-12-14
    expect(slots[0]?.['slotDate']).toBe('2026-12-12');
    expect(slots[0]?.['conflictResolved']).toBe(true);
    expect(slots[0]?.['recommendedPublishTimeUtc']).toBe('2026-12-12T16:00:00Z');
    expect(slots[1]?.['slotDate']).toBe('2026-12-14');
    expect(slots[1]?.['conflictResolved']).toBe(true);
    expect(out['pillarBalance']).toEqual({ Kubernetes: 1, Postgres: 1 });
    expect((out['spacingWarnings'] as string[]).length).toBeGreaterThanOrEqual(2);

    // Missing required cadence & schedulingBrief fails cleanly
    const failed = await registry.execute(
      AgentType.CONTENT_CALENDAR,
      {
        workspaceId: 'ws-cal-57',
        threadId: 'cal-missing-57',
        input: {},
      },
      { llmRouter: router },
    );
    expect(failed.status).toBe('FAILED');
    expect(failed.errorMessage).toContain('Missing required prompt variable');
  });
});
