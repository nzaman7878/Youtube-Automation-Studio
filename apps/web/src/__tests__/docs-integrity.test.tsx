import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { DOCS_REGISTRY, getDocBySlug } from '../config/docs.registry';
import { resolveDocLink } from '../components/docs/MarkdownRenderer';

const REQUIRED_DOCS = [
  'ARCHITECTURE.md',
  'API.md',
  'AUTH_SECURITY.md',
  'DATABASE.md',
  'DEBUGGING.md',
  'DESIGN.md',
  'FEATURE_DEVELOPMENT.md',
  'IMPLEMENTATION_PLAN.md',
  'INTEGRATIONS.md',
  'MCP.md',
  'PRD.md',
  'PRODUCTION_GO_LIVE_SIGNOFF.md',
  'PRODUCTION_LAUNCH_ROADMAP.md',
  'SETUP.md',
  'TESTING.md',
] as const;

const DOCS_DIR = path.resolve(process.cwd(), '../../docs');

function stripFencedCodeBlocks(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '');
}

describe('Phase 16: Docs Navigation & Cross-Link Integrity Suite', () => {
  it('verifies all 15 required markdown files exist on disk with non-empty H1 content', () => {
    const filesOnDisk = fs
      .readdirSync(DOCS_DIR)
      .filter((f) => f.toLowerCase().endsWith('.md'))
      .sort();

    expect(filesOnDisk).toHaveLength(15);

    for (const requiredFile of REQUIRED_DOCS) {
      expect(filesOnDisk).toContain(requiredFile);

      const fullPath = path.join(DOCS_DIR, requiredFile);
      const raw = fs.readFileSync(fullPath, 'utf8');
      expect(raw.trim().length, `${requiredFile} must not be empty`).toBeGreaterThan(200);
      expect(raw.trimStart().startsWith('# '), `${requiredFile} must start with an H1 heading`).toBe(
        true,
      );
    }
  });

  it('enforces 1:1 parity between /docs/*.md files, DOCS_REGISTRY, and sidebar navigation links', () => {
    const filesOnDisk = fs
      .readdirSync(DOCS_DIR)
      .filter((f) => f.toLowerCase().endsWith('.md'))
      .sort();

    const registryFiles = DOCS_REGISTRY.map((d) => d.filename).sort();
    expect(registryFiles).toEqual(filesOnDisk);

    render(
      <MemoryRouter initialEntries={['/docs']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const sidebar = screen.getByLabelText('Documentation Sections');
    const links = within(sidebar).getAllByRole('link');
    expect(links).toHaveLength(15);

    const hrefs = links.map((link) => link.getAttribute('href'));
    for (const doc of DOCS_REGISTRY) {
      expect(hrefs).toContain(`/docs/${doc.slug}`);
    }
  });

  it('validates that every markdown cross-link across all 15 docs resolves to a valid doc route', () => {
    const linkPattern = /\[[^\]]+\]\(([^)\s]+)\)/g;

    for (const filename of REQUIRED_DOCS) {
      const content = stripFencedCodeBlocks(fs.readFileSync(path.join(DOCS_DIR, filename), 'utf8'));
      const matches = [...content.matchAll(linkPattern)];

      for (const match of matches) {
        const href = match[1];
        if (!href) continue;
        if (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('#')) {
          continue;
        }

        if (href.toLowerCase().includes('.md') || href.startsWith('/docs')) {
          const resolved = resolveDocLink(href);
          expect(resolved.isInternalDoc, `Unresolved doc link '${href}' in ${filename}`).toBe(true);

          const slugMatch = resolved.to.match(/^\/docs\/([a-z0-9-]+)(?:#.*)?$/);
          expect(slugMatch?.[1], `Invalid route '${resolved.to}' from '${href}' in ${filename}`).toBeTruthy();

          const targetDoc = getDocBySlug(slugMatch?.[1]);
          expect(targetDoc, `Broken doc target '${slugMatch?.[1]}' linked in ${filename}`).toBeDefined();
        }
      }
    }
  });

  it('renders API.md with working cross-link to AUTH_SECURITY.md (/docs/auth-security)', () => {
    render(
      <MemoryRouter initialEntries={['/docs/api']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const main = screen.getByRole('main');
    const authLinks = within(main).getAllByRole('link', { name: /AUTH_SECURITY\.md/i });
    expect(authLinks.length).toBeGreaterThanOrEqual(1);
    expect(authLinks[0]).toHaveAttribute('href', '/docs/auth-security');
  });

  it('renders all 15 documentation routes cleanly with active sidebar highlight and H1', () => {
    for (const doc of DOCS_REGISTRY) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[`/docs/${doc.slug}`]}>
          <AppRoutes />
        </MemoryRouter>,
      );

      const sidebar = screen.getByLabelText('Documentation Sections');
      const activeLink = within(sidebar).getByRole('link', { name: doc.title });
      expect(activeLink).toHaveAttribute('aria-current', 'page');

      const main = screen.getByRole('main');
      expect(within(main).getByRole('heading', { level: 1 })).toBeInTheDocument();

      unmount();
    }
  });
});
