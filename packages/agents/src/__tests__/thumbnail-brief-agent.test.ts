import { describe, it, expect } from 'vitest';
import { AgentType, VideoPipelineStatus } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  buildThumbnailPromptVariables,
  computeColorContrastScore,
  truncateThumbnailHeadline,
} from '../index.js';

describe('Phase 56: Thumbnail brief agent (@yt-studio/agents)', () => {
  it('truncates headlines to <=30 chars cleanly, scores WCAG palette contrast, and formats prompt variables', () => {
    expect(truncateThumbnailHeadline('"WHY SERVERS CRASH IN PRODUCTION"')).toBe(
      'WHY SERVERS CRASH IN',
    );
    expect(truncateThumbnailHeadline('STOP OOM KILLS').length).toBeLessThanOrEqual(30);

    const highContrast = computeColorContrastScore(['#0F172A', '#00F2FE']);
    const lowContrast = computeColorContrastScore(['#334155', '#475569']);
    expect(highContrast).toBeGreaterThanOrEqual(85);
    expect(lowContrast).toBeLessThan(60);
    expect(computeColorContrastScore(['navy', 'yellow'])).toBe(75);

    const vars = buildThumbnailPromptVariables({
      videoTitle: 'Zero-Downtime Postgres Upgrades',
      emotionalHook: 'shock & engineering relief',
      visualStyle: 'split terminal vs clean dashboard',
      channelName: 'Backend Lab',
      targetAudience: 'Database Engineers',
      primaryKeyword: 'postgres upgrade',
      brandColors: ['#0F172A', '#38BDF8'],
      avoidClutter: true,
    });

    expect(vars['videoTitle']).toBe('Zero-Downtime Postgres Upgrades');
    expect(vars['emotionalHook']).toContain('shock & engineering relief');
    expect(vars['emotionalHook']).toContain('style: split terminal vs clean dashboard');
    expect(vars['emotionalHook']).toContain('brand palette: #0F172A, #38BDF8');
    expect(vars['emotionalHook']).toContain('<=30 char overlay text');
  });

  it('normalizes <=30 char overlay copy, uppercases hex palette, computes contrastScore, and repairs incomplete outputs', async () => {
    let attempts = 0;
    const openaiMock = new DeterministicMockLlmProvider({
      provider: 'openai',
      responder: async () => {
        attempts += 1;
        if (attempts === 1) {
          // Missing required focalPoints & colorPalette -> triggers LangGraph validation repair
          return {
            content: JSON.stringify({ concept: 'Server rack burning' }),
            tokenUsage: { promptTokens: 100, completionTokens: 25, totalTokens: 125 },
          };
        }

        return {
          content: JSON.stringify({
            concept: 'Before-and-after Kubernetes latency spike calming to flat green line',
            focalPoints: ['Shocked engineer silhouette', 'Red 99% alert badge turning cyan'],
            compositionLayout: 'Diagonal high-contrast split with 2 focal zones',
            colorPalette: ['#0f172a', '#00f2fe', '#ef4444'],
            typographyBrief: {
              headline: 'ZERO DOWNTIME UPGRADE NOW WORKFLOW',
              fontStyle: 'Heavy Condensed Sans',
              placement: 'Top-left safe zone over dark background',
            },
            visualCues: ['Curved neon cyan arrow pointing to 0ms spike'],
            emotionalHook: 'Urgency resolved into calm mastery',
            abVariantIdeas: [
              {
                label: 'Variant B',
                headline: 'STOP 2AM POSTGRES MAINTENANCE WINDOWS',
                visualTwist: 'Zoomed-in terminal showing 0ms failover counter',
              },
            ],
          }),
          tokenUsage: { promptTokens: 240, completionTokens: 170, totalTokens: 410 },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'openai',
      adapters: { openai: openaiMock },
    });
    const registry = new AgentRegistry(true);

    const res = await registry.execute(
      AgentType.THUMBNAIL_BRIEF,
      {
        workspaceId: 'ws-thumb-56',
        threadId: 'thumb-thread-56',
        input: {
          videoTitle: 'Zero-Downtime Postgres Upgrades',
        },
      },
      { llmRouter: router },
    );

    expect(attempts).toBe(2);
    expect(res.status).toBe('COMPLETED');
    expect(registry.get(AgentType.THUMBNAIL_BRIEF)?.defaultStage).toBe(
      VideoPipelineStatus.ASSET_PREPARATION,
    );

    const out = res.output as Record<string, unknown>;
    expect(out['colorPalette']).toEqual(['#0F172A', '#00F2FE', '#EF4444']);
    expect(Number(out['contrastScore'])).toBeGreaterThanOrEqual(85);

    const typo = out['typographyBrief'] as Record<string, unknown>;
    expect(String(typo['headline']).length).toBeLessThanOrEqual(30);

    const variants = out['abVariantIdeas'] as Array<Record<string, unknown>>;
    expect(variants).toHaveLength(1);
    expect(String(variants[0]?.['headline']).length).toBeLessThanOrEqual(30);
    expect(VideoPipelineStatus.ASSET_PREPARATION).toBe('ASSET_PREPARATION');
  });
});
