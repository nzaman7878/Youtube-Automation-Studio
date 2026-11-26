import GithubSlugger from 'github-slugger';
import { getAllLoadedDocs } from './docs-loader';
import type { DocEntry } from '../config/docs.registry';

export interface DocHeading {
  id: string;
  text: string;
  level: 2 | 3;
}

export interface DocSearchHit {
  entry: DocEntry;
  matchType: 'title' | 'heading' | 'content';
  heading?: DocHeading;
  snippet: string;
  score: number;
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim();
}

/**
 * Extracts H2 and H3 headings from Markdown while ignoring fenced code blocks
 * and matching rehype-slug's GitHub-style slug deduplication.
 */
export function extractHeadings(markdown: string): DocHeading[] {
  const slugger = new GithubSlugger();
  const headings: DocHeading[] = [];
  const lines = markdown.split(/\r?\n/);

  let inFence = false;
  let fenceChar = '';

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(```+|~~~+)/);
    if (fenceMatch && fenceMatch[1]) {
      const marker = fenceMatch[1][0] ?? '';
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }

    if (inFence) continue;

    const headingMatch = line.match(/^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
    if (!headingMatch || !headingMatch[1] || !headingMatch[2]) continue;

    const level = headingMatch[1].length;
    const text = stripInlineMarkdown(headingMatch[2]);
    if (!text) continue;

    // Generate slug for every heading level so deduplication matches rehype-slug
    const id = slugger.slug(text);

    if (level === 2 || level === 3) {
      headings.push({ id, text, level });
    }
  }

  return headings;
}

/**
 * Searches across all registered documentation titles, descriptions, headings, and content.
 */
export function searchDocs(query: string): DocSearchHit[] {
  const normalized = query.trim().toLowerCase();
  const docs = getAllLoadedDocs();

  if (!normalized) {
    return docs.slice(0, 8).map((doc) => ({
      entry: doc.entry,
      matchType: 'title',
      snippet: doc.entry.description,
      score: 1,
    }));
  }

  const hits: DocSearchHit[] = [];

  for (const doc of docs) {
    const titleLower = doc.entry.title.toLowerCase();
    const descLower = doc.entry.description.toLowerCase();
    const groupLower = doc.entry.group.toLowerCase();

    if (
      titleLower.includes(normalized) ||
      doc.entry.slug.includes(normalized) ||
      groupLower.includes(normalized)
    ) {
      hits.push({
        entry: doc.entry,
        matchType: 'title',
        snippet: doc.entry.description,
        score: titleLower.startsWith(normalized) ? 100 : 80,
      });
      continue;
    }

    if (doc.content) {
      const headings = extractHeadings(doc.content);
      const matchedHeading = headings.find((h) => h.text.toLowerCase().includes(normalized));

      if (matchedHeading) {
        hits.push({
          entry: doc.entry,
          matchType: 'heading',
          heading: matchedHeading,
          snippet: `Section: ${matchedHeading.text}`,
          score: 60,
        });
        continue;
      }

      const lowerContent = doc.content.toLowerCase();
      const idx = lowerContent.indexOf(normalized);
      if (idx !== -1) {
        const start = Math.max(0, idx - 45);
        const end = Math.min(doc.content.length, idx + normalized.length + 75);
        const rawExcerpt = doc.content.slice(start, end).replace(/\s+/g, ' ').trim();
        const prefix = start > 0 ? '...' : '';
        const suffix = end < doc.content.length ? '...' : '';

        hits.push({
          entry: doc.entry,
          matchType: 'content',
          snippet: `${prefix}${stripInlineMarkdown(rawExcerpt)}${suffix}`,
          score: 40,
        });
        continue;
      }
    }

    if (descLower.includes(normalized)) {
      hits.push({
        entry: doc.entry,
        matchType: 'title',
        snippet: doc.entry.description,
        score: 30,
      });
    }
  }

  return hits.sort((a, b) => b.score - a.score).slice(0, 12);
}
