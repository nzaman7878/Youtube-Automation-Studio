import { YtStudioApi } from './credentials/YtStudioApi.credentials.js';
import { YtStudioAction } from './nodes/YtStudioAction.node.js';
import { YtStudioTrigger } from './nodes/YtStudioTrigger.node.js';

export * from './types.js';
export * from './credentials/YtStudioApi.credentials.js';
export * from './nodes/YtStudioAction.node.js';
export * from './nodes/YtStudioTrigger.node.js';

export const YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST = {
  packageName: '@yt-studio/n8n-nodes',
  n8nNodesApiVersion: 1,
  containerMountPath: '/home/node/.n8n/custom/n8n-nodes-yt-studio',
  credentials: [new YtStudioApi()],
  nodes: [new YtStudioAction(), new YtStudioTrigger()],
} as const;
