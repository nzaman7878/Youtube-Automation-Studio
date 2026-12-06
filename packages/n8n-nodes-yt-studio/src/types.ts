export interface INodePropertyOptions {
  name: string;
  value: string;
  description?: string;
}

export interface INodeProperty {
  displayName: string;
  name: string;
  type: 'string' | 'number' | 'boolean' | 'options' | 'multiOptions' | 'json';
  default: unknown;
  required?: boolean;
  description?: string;
  typeOptions?: {
    password?: boolean;
    rows?: number;
  };
  displayOptions?: {
    show?: Record<string, string[]>;
  };
  options?: INodePropertyOptions[];
}

export interface ICredentialType {
  name: string;
  displayName: string;
  documentationUrl?: string;
  properties: INodeProperty[];
  authenticate?: {
    type: 'generic';
    properties: {
      headers: Record<string, string>;
    };
  };
  test?: {
    request: {
      baseURL: string;
      url: string;
      method: 'GET' | 'POST';
    };
  };
}

export interface INodeExecutionData {
  json: Record<string, unknown>;
}

export interface N8nHttpRequestOptions {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: Record<string, unknown>;
  json?: boolean;
}

export interface IExecuteFunctions {
  getInputData(): INodeExecutionData[];
  getNodeParameter(parameterName: string, itemIndex: number, fallback?: unknown): unknown;
  getCredentials(type: string): Promise<Record<string, unknown>>;
  helpers: {
    httpRequest(options: N8nHttpRequestOptions): Promise<unknown>;
  };
}

export interface IWebhookFunctions {
  getHeaderData(): Record<string, string | string[] | undefined>;
  getBodyData(): Record<string, unknown>;
  getRawBody?(): string;
  getNodeParameter(parameterName: string, fallback?: unknown): unknown;
  getCredentials(type: string): Promise<Record<string, unknown>>;
}

export interface IWebhookResponseData {
  workflowData?: INodeExecutionData[][];
  webhookResponse?: {
    statusCode: number;
    body: Record<string, unknown>;
  };
}

export interface INodeTypeDescription {
  displayName: string;
  name: string;
  group: string[];
  version: number;
  subtitle?: string;
  description: string;
  defaults: { name: string };
  inputs: string[];
  outputs: string[];
  credentials?: Array<{ name: string; required: boolean }>;
  webhooks?: Array<{
    name: string;
    httpMethod: string;
    responseMode: string;
    path: string;
  }>;
  properties: INodeProperty[];
}

export interface INodeType {
  description: INodeTypeDescription;
  execute?(this: IExecuteFunctions): Promise<INodeExecutionData[][]>;
  webhook?(this: IWebhookFunctions): Promise<IWebhookResponseData>;
}
