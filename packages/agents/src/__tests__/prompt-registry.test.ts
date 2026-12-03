import { describe, it, expect } from 'vitest';
import {
  AgentType,
  extractTemplateVariables,
  inferPromptVariables,
  renderPromptString,
} from '@yt-studio/shared';
import {
  DEFAULT_AGENT_PROMPTS,
  InMemoryPromptRegistry,
  defaultPromptRegistry,
} from '../index.js';

describe('Phase 50: Prompt registry & template versioning (@yt-studio/agents)', () => {
  it('extracts variables, applies defaults, and identifies missing required variables', () => {
    const vars = extractTemplateVariables(
      'Channel {{channelName}} covering {{ niche }} and {{niche}}',
    );
    expect(vars).toEqual(['channelName', 'niche']);

    const inferred = inferPromptVariables('Sys {{tone}}', 'User {{topic}}');
    expect(inferred.map((v) => v.name)).toEqual(['tone', 'topic']);

    const ok = renderPromptString(
      'Hello {{name}}, style={{style}}',
      { name: 'Creator' },
      [
        { name: 'name', required: true },
        { name: 'style', required: false, defaultValue: 'bold' },
      ],
    );
    expect(ok.missingRequired).toEqual([]);
    expect(ok.rendered).toBe('Hello Creator, style=bold');

    const missing = renderPromptString('Topic: {{topic}}', {}, [
      { name: 'topic', required: true },
    ]);
    expect(missing.missingRequired).toEqual(['topic']);
  });

  it('ships default builtin prompts for all AgentTypes', () => {
    const keys = defaultPromptRegistry.listKeys();
    expect(keys).toHaveLength(Object.values(AgentType).length);

    const agentTypes = new Set(DEFAULT_AGENT_PROMPTS.map((p) => p.agentType));
    expect(agentTypes).toEqual(new Set(Object.values(AgentType)));

    const rendered = defaultPromptRegistry.render('seo.metadata_pack', {
      videoTitle: 'Docker for YouTubers',
      primaryKeyword: 'docker tutorial',
      summary: 'Learn compose in 10 minutes',
    });
    expect(rendered.source).toBe('builtin');
    expect(rendered.version).toBe(1);
    expect(rendered.userPrompt).toContain('Docker for YouTubers');
    expect(rendered.userPrompt).toContain('docker tutorial');
  });

  it('supports adding versions, draft testing, promotion, and rollback inside InMemoryPromptRegistry', () => {
    const registry = new InMemoryPromptRegistry(true);

    const v2 = registry.addVersion('idea.concept_scoring', {
      userPromptTemplate: 'V2 prompt for {{topic}} targeting {{audience}}',
      variables: [
        { name: 'topic', required: true },
        { name: 'audience', required: false, defaultValue: 'builders' },
      ],
      changelog: 'Added audience targeting',
      activateImmediately: false,
    });
    expect(v2.version).toBe(2);
    expect(v2.status).toBe('DRAFT');

    // Active version remains v1 unless explicitly requested
    const activeRender = registry.render('idea.concept_scoring', { topic: 'MCP servers' });
    expect(activeRender.version).toBe(1);

    const draftRender = registry.render(
      'idea.concept_scoring',
      { topic: 'MCP servers' },
      2,
    );
    expect(draftRender.version).toBe(2);
    expect(draftRender.userPrompt).toBe('V2 prompt for MCP servers targeting builders');

    // Promote v2, then rollback to v1
    registry.activateVersion('idea.concept_scoring', 2);
    expect(registry.render('idea.concept_scoring', { topic: 'MCP' }).version).toBe(2);

    registry.activateVersion('idea.concept_scoring', 1);
    expect(registry.render('idea.concept_scoring', { topic: 'MCP' }).version).toBe(1);
  });
});
