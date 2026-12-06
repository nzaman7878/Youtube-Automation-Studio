import { type ICredentialType, type INodeProperty } from '../types.js';

/**
 * Custom n8n credential type authenticating workflow nodes against a YT Automation Studio workspace.
 */
export class YtStudioApi implements ICredentialType {
  public readonly name = 'ytStudioApi';
  public readonly displayName = 'YT Automation Studio API';
  public readonly documentationUrl = '/docs/integrations';

  public readonly properties: INodeProperty[] = [
    {
      displayName: 'API Base URL',
      name: 'baseUrl',
      type: 'string',
      default: 'http://host.docker.internal:4000',
      required: true,
      description: 'Base URL of the YT Automation Studio Express API server',
    },
    {
      displayName: 'Workspace ID',
      name: 'workspaceId',
      type: 'string',
      default: '',
      required: true,
      description: 'Tenant workspace identifier attached via x-workspace-id header',
    },
    {
      displayName: 'API Access Token',
      name: 'accessToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Bearer JWT or scoped service token authorized for workspace operations',
    },
    {
      displayName: 'Webhook Signing Secret',
      name: 'webhookSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: false,
      description: 'Shared HMAC-SHA256 secret used by YT Studio Trigger nodes',
    },
  ];

  public readonly authenticate = {
    type: 'generic' as const,
    properties: {
      headers: {
        Authorization: '=Bearer {{$credentials.accessToken}}',
        'x-workspace-id': '={{$credentials.workspaceId}}',
      },
    },
  };

  public readonly test = {
    request: {
      baseURL: '={{$credentials.baseUrl}}',
      url: '/api/v1/n8n/status',
      method: 'GET' as const,
    },
  };
}
