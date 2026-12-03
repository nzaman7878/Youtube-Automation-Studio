import { describe, it, expect } from 'vitest';
import { AgentType } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  buildSeoPromptVariables,
  packYouTubeTags,
} from '../index.js';

describe('Phase 55: SEO agent (@yt-studio/agents)', () => {
  it('deduplicates and packs tags within YouTube 500-char and 15-tag caps, and formats seo prompt variables', () => {
    const noisyTags = [
      '#postgres',
      'Postgres',
      '  "pgbouncer"  ',
      ...Array.from({ length: 18 }, (_, i) => `very long database pooling tag number ${i} xxxxxxxxxxxxxxxx`),
    ];

    const packed = packYouTubeTags(noisyTags);
    expect(packed.length).toBeLessThanOrEqual(15);
    expect(packed.join(',').length).toBeLessThanOrEqual(500);
    expect(packed[0]).toBe('postgres');
    expect(packed[1]).toBe('pgbouncer');
    // Case-insensitive duplicate '#postgres' / 'Postgres' collapsed into 1
    expect(packed.filter((t) => t.toLowerCase() === 'postgres')).toHaveLength(1);

    const vars = buildSeoPromptVariables({
      videoTitle: 'Postgres Connection Pooling',
      primaryKeyword: 'pgbouncer transaction pooling',
      channelName: 'Backend Lab',
      targetAudience: 'Staff Engineers',
      secondaryKeywords: ['postgres max_connections', 'rds proxy'],
      chapterHints: [{ timestamp: '00:00', title: 'Intro & Hook' }],
    });

    expect(vars['videoTitle']).toBe('Postgres Connection Pooling');
    expect(vars['primaryKeyword']).toBe('pgbouncer transaction pooling');
    expect(vars['summary']).toContain('Channel: Backend Lab');
    expect(vars['summary']).toContain('Secondary keywords: postgres max_connections, rds proxy');
    expect(vars['summary']).toContain('00:00 Intro & Hook');
  });

  it('normalizes title variants, enforces length limits, preserves chapter hints, and retries invalid outputs', async () => {
    let attempts = 0;
    const openaiMock = new DeterministicMockLlmProvider({
      provider: 'openai',
      responder: async () => {
        attempts += 1;
        if (attempts === 1) {
          // Empty titleVariants -> triggers LangGraph repair retry
          return {
            content: JSON.stringify({
              titleVariants: [],
              description: 'Short',
              tags: [],
            }),
            tokenUsage: { promptTokens: 90, completionTokens: 20, totalTokens: 110 },
          };
        }

        return {
          content: JSON.stringify({
            titleVariants: [
              {
                title: 'How PgBouncer Transaction Mode Prevents Exhausted Postgres Connections in Production Workloads Long Title Overflow Check',
                angle: 'SEARCH',
                ctrScore: 79,
                rationale: 'Keyword-rich search title',
              },
              {
                title: 'Why Serverless Breaks PgBouncer Transaction Pooling',
                angle: 'CONTRARIAN',
                ctrScore: 93,
                rationale: 'Punchy <60 char curiosity hook with exact primary keyword',
              },
            ],
            description:
              'Learn why serverless workers exhaust PostgreSQL connections and how pgbouncer transaction pooling fixes p99 latency without scaling RDS instances.\n\n00:00 Intro & Hook\n00:15 Connection Exhaustion Explained',
            tags: [
              'pgbouncer transaction pooling',
              'PgBouncer Transaction Pooling',
              'postgres connection pool',
              'serverless postgres',
              'rds max_connections',
              'database scalability',
            ],
            hashtags: ['postgres', '#PgBouncer'],
          }),
          tokenUsage: { promptTokens: 260, completionTokens: 190, totalTokens: 450 },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'openai',
      adapters: { openai: openaiMock },
    });
    const registry = new AgentRegistry(true);

    const res = await registry.execute(
      AgentType.SEO,
      {
        workspaceId: 'ws-seo-1',
        threadId: 'seo-thread-1',
        input: {
          videoTitle: 'PgBouncer Setup',
          primaryKeyword: 'pgbouncer transaction pooling',
          chapterHints: [
            { timestamp: '00:00', title: 'Intro & Hook' },
            { timestamp: '00:15', title: 'Connection Exhaustion Explained' },
          ],
        },
      },
      { llmRouter: router },
    );

    expect(attempts).toBe(2);
    expect(res.status).toBe('COMPLETED');

    const out = res.output as Record<string, unknown>;
    const variants = out['titleVariants'] as Array<Record<string, unknown>>;
    expect(variants).toHaveLength(2);
    expect(variants[0]?.['title']).toBe('Why Serverless Breaks PgBouncer Transaction Pooling');
    expect(variants[0]?.['recommended']).toBe(true);
    expect(variants[1]?.['recommended']).toBe(false);
    // Long overflow title truncated strictly <= 100 chars
    expect(String(variants[1]?.['title']).length).toBeLessThanOrEqual(100);

    expect(out['recommendedTitle']).toBe('Why Serverless Breaks PgBouncer Transaction Pooling');
    expect(out['tags']).toHaveLength(5); // case-insensitive duplicate dropped
    expect(out['hashtags']).toEqual(['#postgres', '#PgBouncer']);
    expect((out['chapters'] as Array<unknown>).length).toBe(2);
    expect(Number(out['seoScore'])).toBeGreaterThanOrEqual(80);
  });
});
