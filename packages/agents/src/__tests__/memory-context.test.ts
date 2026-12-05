import { describe, it, expect } from 'vitest';
import { AgentType } from '@yt-studio/shared';
import {
  extractMemoryDistillation,
  formatBrandVoiceSummary,
  formatRelevantMemoriesSummary,
} from '../index.js';

describe('Phase 61: Agent memory + channel brand voice helpers (@yt-studio/agents)', () => {
  it('formats channel brand voice profiles into concise prompt instructions', () => {
    const summary = formatBrandVoiceSummary({
      voiceTone: 'pragmatic senior systems engineer',
      preferredCtaStyle: 'Direct viewers to benchmark repo and next episode',
      forbiddenPhrases: ['smash that like button', 'insane hack'],
      signatureHooks: ['Start with a production failure metric'],
      customInstructions: 'Always quote exact latency or memory numbers.',
    });

    expect(summary).toContain('pragmatic senior systems engineer');
    expect(summary).toContain('CTA style: Direct viewers to benchmark repo');
    expect(summary).toContain('Avoid phrases: smash that like button, insane hack');
    expect(summary).toContain('Hook style: Start with a production failure metric');
    expect(summary).toContain('Always quote exact latency or memory numbers.');
  });

  it('ranks relevant memories by importance, bounds length, and distills Research/Analytics runs', () => {
    const formatted = formatRelevantMemoriesSummary(
      [
        {
          kind: 'CONTENT_FACT',
          key: 'low-priority',
          content: 'Background filler note',
          importance: 0.2,
        },
        {
          kind: 'AUDIENCE_INSIGHT',
          key: 'audience-role',
          content: '68% of viewers run PostgreSQL on Kubernetes',
          importance: 0.95,
        },
        {
          kind: 'EXPERIMENT_LEARNING',
          key: 'hook-length',
          content: 'Sub-12s proof hooks outperform slides by 18% retention',
          importance: 0.85,
        },
      ],
      2,
    );

    expect(formatted).toContain('[AUDIENCE_INSIGHT] audience-role');
    expect(formatted).toContain('[EXPERIMENT_LEARNING] hook-length');
    expect(formatted).not.toContain('low-priority');

    const researchDistilled = extractMemoryDistillation(AgentType.RESEARCH, {
      niche: 'PostgreSQL Internals',
      executiveSummary: 'High demand for WAL tuning and connection pool sizing.',
    });
    expect(researchDistilled).toMatchObject({
      kind: 'AUDIENCE_INSIGHT',
      key: 'latest-research-postgresql-internals',
    });

    const analyticsDistilled = extractMemoryDistillation(AgentType.ANALYTICS, {
      executiveSummary: 'CTR peaked at 8.4% on incident postmortems.',
      nextExperiments: [{ hypothesis: 'Lead with Grafana outage graph in second 0-8' }],
    });
    expect(analyticsDistilled?.kind).toBe('EXPERIMENT_LEARNING');
    expect(analyticsDistilled?.content).toContain('Grafana outage graph');

    expect(extractMemoryDistillation(AgentType.SEO, { description: 'ignored' })).toBeNull();
  });
});
