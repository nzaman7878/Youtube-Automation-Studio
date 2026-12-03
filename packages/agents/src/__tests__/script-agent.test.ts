import { describe, it, expect } from 'vitest';
import { AgentType } from '@yt-studio/shared';
import {
  AgentRegistry,
  DeterministicMockLlmProvider,
  LlmClientRouter,
  buildScriptPromptVariables,
  estimateScriptMetrics,
} from '../index.js';

describe('Phase 54: Script agent (@yt-studio/agents)', () => {
  it('computes word count / duration metrics and formats script.hook_structure_cta prompt variables', () => {
    // 6 + 9 + 5 = 20 words at 120 WPM => (20 / 120) * 60 = 10s clamped to min 15s
    const shortMetrics = estimateScriptMetrics({
      hookOpening: 'Most Docker containers die without logs.',
      sectionTexts: ['Here is how Linux cgroups actually track memory limits.'],
      closingCtaLine: 'Watch this next debugging breakdown.',
      wordsPerMinute: 120,
    });
    expect(shortMetrics.estimatedWordCount).toBe(20);
    expect(shortMetrics.estimatedDurationSeconds).toBe(15);

    const longWords = Array.from({ length: 300 }, () => 'word').join(' ');
    const longMetrics = estimateScriptMetrics({
      hookOpening: longWords,
      sectionTexts: [],
      closingCtaLine: '',
      wordsPerMinute: 150,
    });
    expect(longMetrics.estimatedWordCount).toBe(300);
    expect(longMetrics.estimatedDurationSeconds).toBe(120);

    const vars = buildScriptPromptVariables({
      videoTitle: 'Stop Your Kubernetes Pods From OOM-Killing',
      outline: ['The silent cgroup trap', 'JVM and Node heap alignment', 'Production alerts'],
      targetMinutes: 10,
      brandVoice: 'crisp DevOps deep-dive',
      channelName: 'Cloud Scale Lab',
      targetAudience: 'Platform Engineers',
      ctaGoal: 'Watch the Prometheus alerting follow-up',
      preferredCtaType: 'NEXT_VIDEO',
      ideaContext: 'Top idea ranked #1 for search & browse curiosity',
    });

    expect(vars['videoTitle']).toBe('Stop Your Kubernetes Pods From OOM-Killing');
    expect(vars['targetMinutes']).toBe('10');
    expect(vars['brandVoice']).toBe('crisp DevOps deep-dive');
    expect(vars['outline']).toContain('1. The silent cgroup trap');
    expect(vars['outline']).toContain('Channel: Cloud Scale Lab');
    expect(vars['outline']).toContain('Audience: Platform Engineers');
    expect(vars['outline']).toContain('CTA objective: Watch the Prometheus alerting follow-up');
  });

  it('normalizes hook/sections/CTA with sequential timestamps, B-roll extraction, and LangGraph repair retry', async () => {
    let attempts = 0;
    const anthropicMock = new DeterministicMockLlmProvider({
      provider: 'anthropic',
      responder: async () => {
        attempts += 1;
        if (attempts === 1) {
          // Empty sections -> triggers LangGraph validation repair retry
          return {
            content: JSON.stringify({
              videoTitle: 'Broken First Pass',
              hook: 'Too early to ship',
              sections: [],
              closingCta: 'Subscribe now',
            }),
            tokenUsage: { promptTokens: 140, completionTokens: 30, totalTokens: 170 },
          };
        }

        return {
          content: JSON.stringify({
            hook: {
              openingLine:
                'If your Node worker exits with code 137 at 3 AM, Kubernetes just killed it without waiting.',
              visualDirection: 'Terminal overlay showing kubectl describe pod OOMKilled',
              curiosityLoop: 'Let us inspect the exact kernel metric most dashboards ignore.',
              estimatedSeconds: 15,
            },
            sections: [
              {
                heading: 'Why RSS Lies About Memory Usage',
                estimatedSeconds: 90,
                spokenScript:
                  'Containers share page cache with the host kernel, which tricks standard free memory charts into looking completely healthy until the cgroup hard limit triggers.',
                retentionAnchor: 'Pause and check your pod working set right now.',
                visualCue: 'Animated diagram comparing container RSS vs working_set_bytes',
              },
              {
                heading: 'Aligning Node Heap Flags Safely',
                estimatedSeconds: 120,
                spokenScript:
                  'Set max-old-space-size to roughly seventy percent of your container limit so V8 garbage collects cleanly before the kernel intervenes.',
                visualCue: 'Live YAML diff adding NODE_OPTIONS=--max-old-space-size=1400',
              },
            ],
            closingCta: {
              line: 'Click the video on screen to wire automated OOM alert rules in Prometheus in five minutes.',
              endScreenAction: 'Point to Prometheus Kubernetes Alerts card',
            },
          }),
          tokenUsage: { promptTokens: 320, completionTokens: 280, totalTokens: 600 },
        };
      },
    });

    const router = new LlmClientRouter({
      defaultProvider: 'anthropic',
      adapters: { anthropic: anthropicMock },
    });
    const registry = new AgentRegistry(true);

    const res = await registry.execute(
      AgentType.SCRIPT,
      {
        workspaceId: 'ws-script-1',
        threadId: 'script-thread-1',
        input: {
          videoTitle: 'Why Your Pods OOM-Kill Silently',
          outline: 'Explain RSS vs working set and set safe Node heap limits',
          preferredCtaType: 'NEXT_VIDEO',
          wordsPerMinute: 150,
        },
      },
      { llmRouter: router },
    );

    expect(attempts).toBe(2);
    expect(res.status).toBe('COMPLETED');

    const output = res.output as Record<string, unknown>;
    expect(output['videoTitle']).toBe('Why Your Pods OOM-Kill Silently');

    const sections = output['sections'] as Array<Record<string, unknown>>;
    expect(sections).toHaveLength(2);
    expect(sections[0]?.['timestampStart']).toBe('00:15');
    expect(sections[1]?.['timestampStart']).toBe('01:45');

    const bRollCues = output['bRollCues'] as Array<Record<string, unknown>>;
    expect(bRollCues).toHaveLength(2);
    expect(bRollCues[0]?.['sectionHeading']).toBe('Why RSS Lies About Memory Usage');
    expect(bRollCues[0]?.['cue']).toContain('working_set_bytes');

    const closingCta = output['closingCta'] as Record<string, unknown>;
    expect(closingCta['ctaType']).toBe('NEXT_VIDEO');
    expect(closingCta['spokenLine']).toContain('Prometheus');
    expect(Number(output['estimatedWordCount'])).toBeGreaterThan(50);
    expect(Number(output['estimatedDurationSeconds'])).toBeGreaterThan(15);
  });
});
