import {
  AuditAction,
  AuditTarget,
  N8nWorkflowTemplateSchema,
  type InstantiateN8nTemplateRequestInput,
  type ListN8nTemplatesQueryInput,
  type N8nWorkflowBlueprint,
  type N8nWorkflowTemplate,
} from '@yt-studio/shared';
import { BadRequestError, NotFoundError } from '../errors/app-error.js';
import { auditService, type IAuditService } from './audit.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export const EXCLUDED_N8N_NODE_TYPES: readonly string[] = [
  'n8n-nodes-base.executeCommand',
  'n8n-nodes-base.readWriteFile',
  'n8n-nodes-base.localFileTrigger',
];

const RAW_BUILTIN_TEMPLATES: readonly N8nWorkflowTemplate[] = [
  {
    templateId: 'auto-tweet-new-video',
    name: 'Auto-Tweet New Video with AI Summary',
    description:
      'Triggered on video.published; generates concise social copy via YT Studio AI and posts the release announcement to X/Twitter.',
    category: 'DISTRIBUTION',
    version: '1.0.0',
    triggerEvents: ['video.published'],
    defaultWebhookPath: 'webhook/yt-studio-auto-tweet',
    requiredCredentials: ['ytStudioApiKey', 'twitterOAuth2Api'],
    tags: ['distribution', 'social', 'x-twitter', 'ai-summary'],
    parameters: [
      {
        key: 'hashtagSuffix',
        label: 'Default Hashtag',
        description: 'Primary topic hashtag appended to outgoing announcement posts.',
        required: false,
        defaultValue: 'YouTube',
      },
    ],
    blueprint: {
      name: 'Auto-Tweet New Video with AI Summary',
      active: false,
      nodes: [
        {
          id: 'node-webhook-published',
          name: 'YT Video Published Webhook',
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2,
          position: [240, 300],
          parameters: {
            httpMethod: 'POST',
            path: 'yt-studio-auto-tweet',
            responseMode: 'onReceived',
          },
        },
        {
          id: 'node-verify-event',
          name: 'Filter Published Event',
          type: 'n8n-nodes-base.if',
          typeVersion: 2,
          position: [480, 300],
          parameters: {
            conditions: {
              string: [
                {
                  value1: '={{ $json.eventType }}',
                  operation: 'equals',
                  value2: 'video.published',
                },
              ],
            },
          },
        },
        {
          id: 'node-ai-summary',
          name: 'Generate Social Hook via YT Studio',
          type: 'n8n-nodes-base.httpRequest',
          typeVersion: 4,
          position: [740, 260],
          parameters: {
            method: 'POST',
            url: "={{$vars.YT_API_URL || 'http://host.docker.internal:4000'}}/api/v1/ai/seo",
            sendHeaders: true,
            headerParameters: {
              parameters: [{ name: 'x-workspace-id', value: '{{workspaceId}}' }],
            },
          },
        },
        {
          id: 'node-post-x',
          name: 'Publish Announcement to X',
          type: 'n8n-nodes-base.twitter',
          typeVersion: 2,
          position: [1000, 260],
          parameters: {
            text: 'New video live: {{ $json.data.title }} https://youtube.com/watch?v={{ $json.data.youtubeVideoId }} #{{hashtagSuffix}}',
          },
        },
      ],
      connections: {
        'YT Video Published Webhook': {
          main: [[{ node: 'Filter Published Event', type: 'main', index: 0 }]],
        },
        'Filter Published Event': {
          main: [[{ node: 'Generate Social Hook via YT Studio', type: 'main', index: 0 }]],
        },
        'Generate Social Hook via YT Studio': {
          main: [[{ node: 'Publish Announcement to X', type: 'main', index: 0 }]],
        },
      },
      settings: { executionOrder: 'v1' },
    },
  },
  {
    templateId: 'discord-video-milestone-alert',
    name: 'Discord Notification on Video Launch & Experiment Win',
    description:
      'Sends a structured community announcement to Discord when a video publishes or an A/B experiment concludes.',
    category: 'ANALYTICS',
    version: '1.0.0',
    triggerEvents: ['video.published', 'ab_test.concluded'],
    defaultWebhookPath: 'webhook/yt-studio-discord-alerts',
    requiredCredentials: ['discordWebhookApi'],
    tags: ['discord', 'community', 'ab-testing', 'launch'],
    parameters: [
      {
        key: 'discordWebhookUrl',
        label: 'Discord Webhook URL',
        description: 'Target Discord channel webhook URL for announcement embeds.',
        required: true,
      },
    ],
    blueprint: {
      name: 'Discord Notification on Video Launch & Experiment Win',
      active: false,
      nodes: [
        {
          id: 'node-webhook-launch',
          name: 'YT Milestone Webhook',
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2,
          position: [240, 300],
          parameters: {
            httpMethod: 'POST',
            path: 'yt-studio-discord-alerts',
            responseMode: 'onReceived',
          },
        },
        {
          id: 'node-discord-send',
          name: 'Post Rich Update to Discord',
          type: 'n8n-nodes-base.discord',
          typeVersion: 2,
          position: [540, 300],
          parameters: {
            webhookUri: '{{discordWebhookUrl}}',
            text: "[YT Studio {{workspaceId}}] {{ $json.eventType }} — {{ $json.data.title || $json.data.experimentName || 'Update' }}",
          },
        },
      ],
      connections: {
        'YT Milestone Webhook': {
          main: [[{ node: 'Post Rich Update to Discord', type: 'main', index: 0 }]],
        },
      },
      settings: { executionOrder: 'v1' },
    },
  },
  {
    templateId: 'slack-negative-comment-escalation',
    name: 'Slack Alert & Reply Draft on Flagged Comment',
    description:
      'Escalates flagged or spam comments in Slack while triggering signed backend callbacks for human-approved reply drafts.',
    category: 'MODERATION',
    version: '1.0.0',
    triggerEvents: ['comment.flagged'],
    defaultWebhookPath: 'webhook/yt-studio-comment-escalation',
    requiredCredentials: ['slackApi', 'ytStudioWebhookSecret'],
    tags: ['moderation', 'slack', 'hitl', 'comments'],
    parameters: [
      {
        key: 'slackChannel',
        label: 'Slack Channel',
        description: 'Channel name or ID (e.g. #yt-moderation) for escalation alerts.',
        required: false,
        defaultValue: '#yt-moderation',
      },
    ],
    blueprint: {
      name: 'Slack Alert & Reply Draft on Flagged Comment',
      active: false,
      nodes: [
        {
          id: 'node-webhook-comment',
          name: 'YT Comment Flagged Webhook',
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2,
          position: [240, 300],
          parameters: {
            httpMethod: 'POST',
            path: 'yt-studio-comment-escalation',
            responseMode: 'onReceived',
          },
        },
        {
          id: 'node-slack-alert',
          name: 'Alert Moderation Team in Slack',
          type: 'n8n-nodes-base.slack',
          typeVersion: 2,
          position: [520, 240],
          parameters: {
            channel: '{{slackChannel}}',
            text: 'Flagged viewer comment ({{ $json.data.category }}) requires review on channel {{channelId}}.',
          },
        },
        {
          id: 'node-callback-draft',
          name: 'Callback Backend for Reply Draft',
          type: 'n8n-nodes-base.httpRequest',
          typeVersion: 4,
          position: [520, 380],
          parameters: {
            method: 'POST',
            url: "={{$vars.YT_API_URL || 'http://host.docker.internal:4000'}}/api/v1/n8n/webhooks/inbound",
          },
        },
      ],
      connections: {
        'YT Comment Flagged Webhook': {
          main: [
            [
              { node: 'Alert Moderation Team in Slack', type: 'main', index: 0 },
              { node: 'Callback Backend for Reply Draft', type: 'main', index: 0 },
            ],
          ],
        },
      },
      settings: { executionOrder: 'v1' },
    },
  },
  {
    templateId: 'new-video-ai-seo-packaging',
    name: 'New Video Discovery to AI SEO Approval Pack',
    description:
      'Automatically runs the HITL-gated SEO Agent whenever a new video draft or upload is detected in the workspace.',
    category: 'PRODUCTION',
    version: '1.0.0',
    triggerEvents: ['video.drafted'],
    defaultWebhookPath: 'webhook/yt-studio-new-video-seo',
    requiredCredentials: ['ytStudioApiKey'],
    tags: ['seo', 'production', 'hitl', 'ai'],
    parameters: [],
    blueprint: {
      name: 'New Video Discovery to AI SEO Approval Pack',
      active: false,
      nodes: [
        {
          id: 'node-webhook-draft',
          name: 'YT New Video Webhook',
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2,
          position: [240, 300],
          parameters: {
            httpMethod: 'POST',
            path: 'yt-studio-new-video-seo',
            responseMode: 'onReceived',
          },
        },
        {
          id: 'node-seo-agent',
          name: 'Generate SEO Metadata Pack (HITL Gated)',
          type: 'n8n-nodes-base.httpRequest',
          typeVersion: 4,
          position: [520, 300],
          parameters: {
            method: 'POST',
            url: "={{$vars.YT_API_URL || 'http://host.docker.internal:4000'}}/api/v1/ai/seo",
            jsonBody:
              "={{ JSON.stringify({ channelId: $json.channelId, videoId: $json.data.videoId, primaryKeyword: $json.data.title, summary: 'Automated SEO packaging trigger', requireApproval: true }) }}",
          },
        },
      ],
      connections: {
        'YT New Video Webhook': {
          main: [[{ node: 'Generate SEO Metadata Pack (HITL Gated)', type: 'main', index: 0 }]],
        },
      },
      settings: { executionOrder: 'v1' },
    },
  },
  {
    templateId: 'scheduled-content-pipeline-digest',
    name: 'Scheduled Publish & Cron Pipeline Tracker',
    description:
      'Syncs video.scheduled and cron schedule.triggered events into an external Notion production tracker database.',
    category: 'PRODUCTION',
    version: '1.0.0',
    triggerEvents: ['video.scheduled', 'schedule.triggered'],
    defaultWebhookPath: 'webhook/yt-studio-schedule-tracker',
    requiredCredentials: ['notionApi'],
    tags: ['schedule', 'notion', 'calendar', 'production'],
    parameters: [
      {
        key: 'notionDatabaseId',
        label: 'Notion Database ID',
        description: 'Target Notion database identifier tracking upcoming video launches.',
        required: true,
      },
    ],
    blueprint: {
      name: 'Scheduled Publish & Cron Pipeline Tracker',
      active: false,
      nodes: [
        {
          id: 'node-webhook-schedule',
          name: 'YT Schedule Event Webhook',
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2,
          position: [240, 300],
          parameters: {
            httpMethod: 'POST',
            path: 'yt-studio-schedule-tracker',
            responseMode: 'onReceived',
          },
        },
        {
          id: 'node-notion-sync',
          name: 'Log Schedule State in Notion',
          type: 'n8n-nodes-base.notion',
          typeVersion: 2,
          position: [520, 300],
          parameters: {
            databaseId: '{{notionDatabaseId}}',
            title: '={{ $json.data.title || $json.data.name || $json.eventType }}',
          },
        },
      ],
      connections: {
        'YT Schedule Event Webhook': {
          main: [[{ node: 'Log Schedule State in Notion', type: 'main', index: 0 }]],
        },
      },
      settings: { executionOrder: 'v1' },
    },
  },
  {
    templateId: 'quota-circuit-breaker-ops-alert',
    name: 'Quota Circuit Breaker & Dead-Letter Ops Escalation',
    description:
      'Alerts engineering channels immediately when YouTube quota approaches circuit-breaker limits or background jobs dead-letter.',
    category: 'OPERATIONS',
    version: '1.0.0',
    triggerEvents: ['quota.warning', 'quota.circuit_breaker', 'job.dead_lettered'],
    defaultWebhookPath: 'webhook/yt-studio-ops-escalation',
    requiredCredentials: ['slackApi'],
    tags: ['operations', 'quota', 'dead-letter', 'reliability'],
    parameters: [
      {
        key: 'opsSlackChannel',
        label: 'Operations Slack Channel',
        description: 'Channel name or ID for reliability and quota alerts.',
        required: false,
        defaultValue: '#yt-ops-alerts',
      },
    ],
    blueprint: {
      name: 'Quota Circuit Breaker & Dead-Letter Ops Escalation',
      active: false,
      nodes: [
        {
          id: 'node-webhook-ops',
          name: 'YT Ops Reliability Webhook',
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2,
          position: [240, 300],
          parameters: {
            httpMethod: 'POST',
            path: 'yt-studio-ops-escalation',
            responseMode: 'onReceived',
          },
        },
        {
          id: 'node-ops-slack',
          name: 'Notify On-Call Channel',
          type: 'n8n-nodes-base.slack',
          typeVersion: 2,
          position: [520, 300],
          parameters: {
            channel: '{{opsSlackChannel}}',
            text: '[ALERT {{workspaceId}}] {{ $json.eventType }} triggered. Details: {{ JSON.stringify($json.data) }}',
          },
        },
      ],
      connections: {
        'YT Ops Reliability Webhook': {
          main: [[{ node: 'Notify On-Call Channel', type: 'main', index: 0 }]],
        },
      },
      settings: { executionOrder: 'v1' },
    },
  },
];

function validateBlueprintHardening(blueprint: N8nWorkflowBlueprint): void {
  for (const node of blueprint.nodes) {
    if (EXCLUDED_N8N_NODE_TYPES.includes(node.type)) {
      throw new BadRequestError(
        `Blueprint node '${node.name}' uses prohibited n8n node type '${node.type}'`,
      );
    }
  }
}

function substituteTokensRecursive(
  value: unknown,
  replacements: ReadonlyMap<string, string>,
): unknown {
  if (typeof value === 'string') {
    let updated = value;
    for (const [token, val] of replacements.entries()) {
      updated = updated.replaceAll(`{{${token}}}`, val);
    }
    return updated;
  }
  if (Array.isArray(value)) {
    return value.map((item) => substituteTokensRecursive(item, replacements));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = substituteTokensRecursive(v, replacements);
    }
    return out;
  }
  return value;
}

/**
 * Provides validated, security-hardened n8n workflow blueprints and workspace instantiation.
 */
export class N8nTemplateService {
  private readonly templates: readonly N8nWorkflowTemplate[];
  private readonly audit: IAuditService;

  constructor(deps?: {
    templates?: readonly N8nWorkflowTemplate[];
    audit?: IAuditService;
  }) {
    const source = deps?.templates ?? RAW_BUILTIN_TEMPLATES;
    this.templates = source.map((t) => {
      const parsed = N8nWorkflowTemplateSchema.parse(t);
      validateBlueprintHardening(parsed.blueprint);
      return parsed;
    });
    this.audit = deps?.audit ?? auditService;
  }

  public listTemplates(
    query: Partial<ListN8nTemplatesQueryInput> = {},
  ): N8nWorkflowTemplate[] {
    const searchLower = query.search?.trim().toLowerCase();
    return this.templates.filter((tpl) => {
      if (query.category && tpl.category !== query.category) return false;
      if (query.eventType && !tpl.triggerEvents.includes(query.eventType)) return false;
      if (searchLower) {
        const hay = `${tpl.templateId} ${tpl.name} ${tpl.description} ${tpl.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });
  }

  public getTemplate(templateId: string): N8nWorkflowTemplate {
    const found = this.templates.find((tpl) => tpl.templateId === templateId.trim());
    if (!found) {
      throw new NotFoundError(`Workflow template '${templateId}' not found`);
    }
    return found;
  }

  /**
   * Instantiates a parameterized, n8n-importable workflow blueprint scoped to a workspace
   * and optional channel, validating required parameters and webhook hardening rules.
   */
  public async instantiateTemplate(
    workspaceId: string,
    templateId: string,
    input: InstantiateN8nTemplateRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{
    templateId: string;
    templateName: string;
    triggerEvents: N8nWorkflowTemplate['triggerEvents'];
    webhookPath: string;
    workflowJson: N8nWorkflowBlueprint;
  }> {
    const template = this.getTemplate(templateId);
    const webhookPath = (input.webhookPath ?? template.defaultWebhookPath).trim();
    const n8nWebhookNodePath = webhookPath.replace(/^webhook\//, '');

    const replacements = new Map<string, string>([
      ['workspaceId', workspaceId],
      ['channelId', input.channelId ?? 'all-channels'],
      ['webhookPath', webhookPath],
    ]);

    for (const param of template.parameters) {
      const provided = input.parameters?.[param.key]?.trim();
      const resolved = provided || param.defaultValue;
      if (param.required && !resolved) {
        throw new BadRequestError(
          `Missing required workflow template parameter '${param.key}' (${param.label})`,
        );
      }
      if (resolved !== undefined) {
        replacements.set(param.key, resolved);
      }
    }

    const cloned = substituteTokensRecursive(
      template.blueprint,
      replacements,
    ) as N8nWorkflowBlueprint;

    const workflowJson: N8nWorkflowBlueprint = {
      ...cloned,
      name: input.customName?.trim() || `${template.name} [${workspaceId.slice(0, 8)}]`,
      nodes: cloned.nodes.map((node) => {
        if (node.type === 'n8n-nodes-base.webhook') {
          return {
            ...node,
            parameters: {
              ...node.parameters,
              path: n8nWebhookNodePath,
            },
          };
        }
        return node;
      }),
    };

    validateBlueprintHardening(workflowJson);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: template.templateId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        templateId: template.templateId,
        workflowName: workflowJson.name,
        webhookPath,
      },
      metadata: { event: 'N8N_TEMPLATE_INSTANTIATED' },
    });

    return {
      templateId: template.templateId,
      templateName: template.name,
      triggerEvents: template.triggerEvents,
      webhookPath,
      workflowJson,
    };
  }
}

export const n8nTemplateService = new N8nTemplateService();
