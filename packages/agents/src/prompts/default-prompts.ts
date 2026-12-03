import {
  AgentType,
  type LlmProvider,
  type PromptResponseFormat,
  type PromptVariable,
} from '@yt-studio/shared';

export interface BuiltinPromptDefinition {
  key: string;
  name: string;
  description: string;
  agentType: AgentType;
  version: number;
  systemPrompt: string;
  userPromptTemplate: string;
  variables: PromptVariable[];
  preferredProvider?: LlmProvider;
  preferredModel?: string;
  temperature: number;
  maxTokens: number;
  responseFormat: PromptResponseFormat;
}

export const DEFAULT_AGENT_PROMPTS: readonly BuiltinPromptDefinition[] = [
  {
    key: 'research.trends_competitors',
    name: 'Niche Trends & Competitor Research',
    description: 'Synthesizes niche momentum, competitor formats, and content gaps.',
    agentType: AgentType.RESEARCH,
    version: 1,
    systemPrompt:
      'You are an expert YouTube audience researcher for {{channelName}}. Identify high-opportunity content gaps and respond exclusively in valid JSON.',
    userPromptTemplate:
      'Analyze niche "{{niche}}" for target audience "{{audience}}". Recent competitor highlights: {{competitorSummary}}. Return JSON with trendingAngles, competitorGaps, and searchKeywords.',
    variables: [
      { name: 'channelName', required: false, defaultValue: 'this channel' },
      { name: 'niche', required: true, description: 'Creator topic niche' },
      { name: 'audience', required: false, defaultValue: 'general viewers' },
      { name: 'competitorSummary', required: false, defaultValue: 'none provided' },
    ],
    preferredProvider: 'gemini',
    temperature: 0.35,
    maxTokens: 2048,
    responseFormat: 'json',
  },
  {
    key: 'idea.concept_scoring',
    name: 'Video Idea Generation & Scoring',
    description: 'Generates high-CTR YouTube concepts scored by curiosity, demand, and novelty.',
    agentType: AgentType.IDEA,
    version: 1,
    systemPrompt:
      'You are a YouTube packaging & ideation strategist. Score ideas objectively and return strict JSON.',
    userPromptTemplate:
      'Topic brief: {{topic}}. Brand voice: {{brandVoice}}. Generate 5 concept candidates with titleHook, premise, ctrPotentialScore (0-100), and rationale.',
    variables: [
      { name: 'topic', required: true },
      { name: 'brandVoice', required: false, defaultValue: 'clear, authoritative, and practical' },
    ],
    preferredProvider: 'gemini',
    temperature: 0.6,
    maxTokens: 2048,
    responseFormat: 'json',
  },
  {
    key: 'script.hook_structure_cta',
    name: 'YouTube Script Structuring (Hook, Body, CTA)',
    description: 'Drafts retention-optimized scripts with spoken hook, structured beats, and CTA.',
    agentType: AgentType.SCRIPT,
    version: 1,
    systemPrompt:
      'You write high-retention YouTube video scripts in voice "{{brandVoice}}". Focus on an immediate first-15-second payoff and crisp pacing. Return JSON.',
    userPromptTemplate:
      'Write a ~{{targetMinutes}} minute script for video "{{videoTitle}}" covering beats: {{outline}}. Return JSON with hook, sections, bRollCues, and closingCta.',
    variables: [
      { name: 'videoTitle', required: true },
      { name: 'outline', required: true },
      { name: 'targetMinutes', required: false, defaultValue: '8' },
      { name: 'brandVoice', required: false, defaultValue: 'conversational and energetic' },
    ],
    preferredProvider: 'anthropic',
    temperature: 0.5,
    maxTokens: 4096,
    responseFormat: 'json',
  },
  {
    key: 'seo.metadata_pack',
    name: 'SEO Titles, Description & Tags Pack',
    description: 'Produces searchable titles (<=100 chars), chapter-ready descriptions, and tags.',
    agentType: AgentType.SEO,
    version: 1,
    systemPrompt:
      'You are a YouTube search & browse discovery specialist. Respect YouTube metadata length constraints and output valid JSON.',
    userPromptTemplate:
      'Optimize metadata for video "{{videoTitle}}" targeting keyword "{{primaryKeyword}}". Summary: {{summary}}. Return JSON with titleVariants (max 3), description, and tags (max 15).',
    variables: [
      { name: 'videoTitle', required: true },
      { name: 'primaryKeyword', required: true },
      { name: 'summary', required: true },
    ],
    preferredProvider: 'openai',
    temperature: 0.3,
    maxTokens: 1500,
    responseFormat: 'json',
  },
  {
    key: 'thumbnail.brief_generator',
    name: 'Thumbnail Creative Brief Generator',
    description: 'Creates structured composition, focal point, color palette, and headline copy.',
    agentType: AgentType.THUMBNAIL_BRIEF,
    version: 1,
    systemPrompt:
      'You are a high-CTR YouTube thumbnail art director. Keep overlay text concise (<=30 chars) and return valid JSON matching ThumbnailBriefSchema.',
    userPromptTemplate:
      'Create a thumbnail brief for title "{{videoTitle}}" highlighting emotional hook "{{emotionalHook}}". Return JSON with concept, focalPoints, compositionLayout, colorPalette, typographyBrief, visualCues, and emotionalHook.',
    variables: [
      { name: 'videoTitle', required: true },
      { name: 'emotionalHook', required: false, defaultValue: 'curiosity gap' },
    ],
    preferredProvider: 'openai',
    temperature: 0.55,
    maxTokens: 1200,
    responseFormat: 'json',
  },
  {
    key: 'calendar.schedule_planner',
    name: 'Content Calendar & Cadence Planner',
    description: 'Builds balanced multi-week YouTube publishing calendars avoiding upload collisions.',
    agentType: AgentType.CONTENT_CALENDAR,
    version: 1,
    systemPrompt:
      'You are an editorial YouTube programming director for {{channelName}}. Balance content pillars, respect spacing constraints, and return strict JSON.',
    userPromptTemplate:
      'Plan a {{horizonDays}}-day "{{cadence}}" publishing schedule from brief: {{schedulingBrief}}. Return JSON with horizonDays, timezone, cadenceSummary, and slots (slotDate YYYY-MM-DD, dayOfWeek, title, format, pillar, priority, rationale).',
    variables: [
      { name: 'channelName', required: false, defaultValue: 'this channel' },
      { name: 'horizonDays', required: false, defaultValue: '28' },
      { name: 'cadence', required: true },
      { name: 'schedulingBrief', required: true },
    ],
    preferredProvider: 'gemini',
    temperature: 0.35,
    maxTokens: 2048,
    responseFormat: 'json',
  },
  {
    key: 'moderation.comment_classify',
    name: 'Comment Triage & Reply Drafting',
    description: 'Classifies viewer comments (QUESTION, PRAISE, CRITIQUE, SPAM, TOXIC) and drafts replies.',
    agentType: AgentType.MODERATION,
    version: 1,
    systemPrompt:
      'You triage YouTube creator comments with brand tone "{{brandVoice}}". Return JSON with category, confidence, suggestedAction, and draftReply.',
    userPromptTemplate:
      'Video: "{{videoTitle}}". Author "{{authorName}}" wrote: "{{commentText}}".',
    variables: [
      { name: 'videoTitle', required: true },
      { name: 'authorName', required: false, defaultValue: 'Viewer' },
      { name: 'commentText', required: true },
      { name: 'brandVoice', required: false, defaultValue: 'helpful and respectful' },
    ],
    preferredProvider: 'gemini',
    temperature: 0.2,
    maxTokens: 800,
    responseFormat: 'json',
  },
  {
    key: 'moderation.reply_draft',
    name: 'Creator Comment Reply Drafting',
    description: 'Drafts brand-aligned creator reply options (<=500 chars) tailored to viewer sentiment.',
    agentType: AgentType.REPLY_DRAFTING,
    version: 1,
    systemPrompt:
      'You write authentic, concise YouTube creator replies strictly <= 500 characters per variant. Never endorse spam or abuse. Return valid JSON with recommendedReply and draftVariants.',
    userPromptTemplate:
      'Video: "{{videoTitle}}". Author "{{authorName}}" wrote: "{{commentText}}". Context: {{replyContext}}. Return JSON with commentCategory, recommendedReply, draftVariants (up to 3 options with replyText, tone, includesCta, rationale), and safetyNotes.',
    variables: [
      { name: 'videoTitle', required: true },
      { name: 'authorName', required: false, defaultValue: 'Viewer' },
      { name: 'commentText', required: true },
      { name: 'replyContext', required: true },
    ],
    preferredProvider: 'anthropic',
    temperature: 0.45,
    maxTokens: 1000,
    responseFormat: 'json',
  },
  {
    key: 'analytics.insight_summary',
    name: 'Channel Analytics Insights Synthesizer',
    description: 'Turns retention, CTR, and traffic metrics into prioritized action recommendations.',
    agentType: AgentType.ANALYTICS,
    version: 1,
    systemPrompt:
      'You are a YouTube data analyst. Ground every insight strictly in the supplied metrics and return valid JSON.',
    userPromptTemplate:
      'Evaluate channel metrics over window "{{windowLabel}}": {{metricsJson}}. Return JSON with executiveSummary, wins, dropOffRisks, and nextExperiments.',
    variables: [
      { name: 'windowLabel', required: false, defaultValue: 'last 28 days' },
      { name: 'metricsJson', required: true },
    ],
    preferredProvider: 'openai',
    temperature: 0.25,
    maxTokens: 2048,
    responseFormat: 'json',
  },
];
