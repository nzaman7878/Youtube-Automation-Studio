import { DOCS_REGISTRY, getDocBySlug, type DocEntry } from '../config/docs.registry';

/**
 * Dynamically imports all Markdown documents from the monorepo `/docs` directory.
 * Missing files (prior to Phase 15 seeding) are gracefully handled via fallback state.
 */
const rawDocModules = import.meta.glob('../../../../docs/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const filenameToContent: Record<string, string> = {};

for (const [modulePath, content] of Object.entries(rawDocModules)) {
  const parts = modulePath.split('/');
  const filename = parts[parts.length - 1];
  if (filename) {
    filenameToContent[filename.toUpperCase()] = content;
  }
}

export interface LoadedDoc {
  entry: DocEntry;
  content: string | null;
  isSeeded: boolean;
}

export function loadDocContent(slug?: string): LoadedDoc | null {
  const entry = getDocBySlug(slug);
  if (!entry) {
    return null;
  }

  const content = filenameToContent[entry.filename.toUpperCase()] ?? null;
  return {
    entry,
    content,
    isSeeded: content !== null && content.trim().length > 0,
  };
}

export function isDocSeeded(filename: string): boolean {
  const content = filenameToContent[filename.toUpperCase()];
  return Boolean(content && content.trim().length > 0);
}

export function getAllLoadedDocs(): LoadedDoc[] {
  return DOCS_REGISTRY.map((entry) => ({
    entry,
    content: filenameToContent[entry.filename.toUpperCase()] ?? null,
    isSeeded: Boolean(filenameToContent[entry.filename.toUpperCase()]?.trim().length),
  }));
}
