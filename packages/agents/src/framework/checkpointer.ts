import { MemorySaver } from '@langchain/langgraph';

/**
 * Enforces workspace-prefixed thread isolation over LangGraph checkpoint persistence.
 */
export function buildScopedThreadId(workspaceId: string, threadId: string): string {
  return `ws:${encodeURIComponent(workspaceId)}:${threadId}`;
}

export class WorkspaceScopedCheckpointer {
  public readonly saver: MemorySaver;

  constructor(saver: MemorySaver = new MemorySaver()) {
    this.saver = saver;
  }

  public getThreadConfig(workspaceId: string, threadId: string) {
    return {
      configurable: {
        thread_id: buildScopedThreadId(workspaceId, threadId),
      },
    };
  }

  public async getLatestCheckpoint(workspaceId: string, threadId: string) {
    return this.saver.getTuple(this.getThreadConfig(workspaceId, threadId));
  }
}

export const defaultAgentCheckpointer = new WorkspaceScopedCheckpointer();
