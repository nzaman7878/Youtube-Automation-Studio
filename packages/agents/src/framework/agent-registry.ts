import {
  AgentType,
  ThumbnailBriefSchema,
  VideoPipelineStatus,
} from '@yt-studio/shared';
import {
  executeAgentWorkflow,
  type AgentGraphDefinition,
  type AgentRuntimeDependencies,
  type AgentWorkflowExecutionResult,
  type ExecuteAgentWorkflowInput,
} from './agent-runtime.js';

export const BUILTIN_AGENT_DEFINITIONS: readonly AgentGraphDefinition[] = [
  {
    agentType: AgentType.RESEARCH,
    name: 'Research Agent',
    description: 'Researches trending niche angles, competitor positioning, and keyword opportunities.',
    promptKey: 'research.trends_competitors',
    defaultStage: VideoPipelineStatus.RESEARCH,
  },
  {
    agentType: AgentType.IDEA,
    name: 'Idea Generation Agent',
    description: 'Synthesizes high-CTR video ideas scored for demand, curiosity, and uniqueness.',
    promptKey: 'idea.concept_scoring',
    defaultStage: VideoPipelineStatus.IDEA,
  },
  {
    agentType: AgentType.SCRIPT,
    name: 'Script Agent',
    description: 'Drafts retention-engineered scripts with hook, structured body sections, and CTA.',
    promptKey: 'script.hook_structure_cta',
    defaultStage: VideoPipelineStatus.SCRIPTING,
  },
  {
    agentType: AgentType.SEO,
    name: 'SEO Agent',
    description: 'Produces searchable title variants, structured descriptions, and relevant tags.',
    promptKey: 'seo.metadata_pack',
    defaultStage: VideoPipelineStatus.SEO_REVIEW,
  },
  {
    agentType: AgentType.THUMBNAIL_BRIEF,
    name: 'Thumbnail Brief Agent',
    description: 'Designs thumbnail creative briefs validated against ThumbnailBriefSchema.',
    promptKey: 'thumbnail.brief_generator',
    defaultStage: VideoPipelineStatus.ASSET_PREPARATION,
    outputSchema: ThumbnailBriefSchema,
    maxRepairRetries: 1,
  },
  {
    agentType: AgentType.MODERATION,
    name: 'Comment Moderation Agent',
    description: 'Classifies viewer comments and proposes policy-compliant draft replies.',
    promptKey: 'moderation.comment_classify',
  },
  {
    agentType: AgentType.ANALYTICS,
    name: 'Analytics Insight Agent',
    description: 'Evaluates video retention, CTR, and growth experiments into recommendations.',
    promptKey: 'analytics.insight_summary',
  },
];

/**
 * Central registry mapping AgentType to compiled LangGraph workflow definitions.
 */
export class AgentRegistry {
  private readonly definitions = new Map<AgentType, AgentGraphDefinition>();

  constructor(registerBuiltins = true) {
    if (registerBuiltins) {
      for (const def of BUILTIN_AGENT_DEFINITIONS) {
        this.register(def);
      }
    }
  }

  public register(definition: AgentGraphDefinition): void {
    this.definitions.set(definition.agentType, definition);
  }

  public get(agentType: AgentType): AgentGraphDefinition | undefined {
    return this.definitions.get(agentType);
  }

  public listDefinitions(): AgentGraphDefinition[] {
    return Array.from(this.definitions.values());
  }

  public async execute(
    agentType: AgentType,
    input: ExecuteAgentWorkflowInput,
    deps: AgentRuntimeDependencies,
  ): Promise<AgentWorkflowExecutionResult> {
    const def = this.definitions.get(agentType);
    if (!def) {
      throw new Error(`No LangGraph workflow registered for agentType '${agentType}'`);
    }
    return executeAgentWorkflow(def, input, deps);
  }
}

export const defaultAgentRegistry = new AgentRegistry(true);
