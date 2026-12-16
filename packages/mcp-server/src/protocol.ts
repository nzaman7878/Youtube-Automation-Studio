import { z } from 'zod';
import { type UserRole, type WorkspaceKeyScope } from '@yt-studio/shared';
import { type MCPAuthContext } from './auth.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export const MCP_JSONRPC_ERROR = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  UNAUTHORIZED: -32001,
  FORBIDDEN: -32003,
} as const;

export const JsonRpcIdSchema = z.union([z.string(), z.number(), z.null()]);
export type JsonRpcId = z.infer<typeof JsonRpcIdSchema>;

export const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: JsonRpcIdSchema.optional(),
  method: z.string().min(1),
  params: z.record(z.unknown()).optional(),
});
export type JsonRpcRequest = z.infer<typeof JsonRpcRequestSchema>;

export const InitializeParamsSchema = z.object({
  protocolVersion: z.string().min(1).optional(),
  capabilities: z.record(z.unknown()).optional(),
  clientInfo: z
    .object({
      name: z.string().min(1),
      version: z.string().min(1),
    })
    .optional(),
  auth: z
    .object({
      apiKey: z.string().min(1).optional(),
    })
    .optional(),
  _meta: z
    .object({
      authorization: z.string().optional(),
      apiKey: z.string().optional(),
    })
    .optional(),
});

export const ToolsCallParamsSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.unknown()).default({}),
  _meta: z
    .object({
      authorization: z.string().optional(),
      apiKey: z.string().optional(),
    })
    .optional(),
});

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  error: JsonRpcErrorObject;
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

export interface MCPTextContent {
  type: 'text';
  text: string;
}

export interface MCPToolCallResult {
  content: MCPTextContent[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

export interface MCPToolExecutionContext {
  auth: MCPAuthContext;
  requestId: JsonRpcId;
}

export interface MCPToolDefinition<TInput = Record<string, unknown>> {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  zodSchema: z.ZodType<TInput, z.ZodTypeDef, unknown>;
  requiredScopes: readonly WorkspaceKeyScope[];
  minimumRole?: UserRole;
  handler: (
    input: TInput,
    ctx: MCPToolExecutionContext,
  ) => Promise<MCPToolCallResult> | MCPToolCallResult;
}

export function makeJsonRpcSuccess(
  id: JsonRpcId,
  result: unknown,
): JsonRpcSuccessResponse {
  return {
    jsonrpc: '2.0',
    id,
    result,
  };
}

export function makeJsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  };
}
