import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { DOCS_REGISTRY, DOC_GROUPS } from '../config/docs.registry';
import { getAllLoadedDocs } from '../utils/docs-loader';

const REQUIRED_15_FILENAMES = [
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

describe('Phase 13: Sidebar Navigation & Routes for All 15 Docs', () => {
  it('registers all 15 required documentation files across 6 logical groups', () => {
    expect(DOCS_REGISTRY).toHaveLength(15);
    expect(DOC_GROUPS).toEqual([
      'Getting Started',
      'Architecture',
      'Security',
      'Build',
      'Quality',
      'Launch',
    ]);

    const registeredFiles = DOCS_REGISTRY.map((d) => d.filename);
    for (const required of REQUIRED_15_FILENAMES) {
      expect(registeredFiles).toContain(required);
    }
  });

  it('renders grouped sidebar navigation with links to all 15 doc routes', () => {
    render(
      <MemoryRouter initialEntries={['/docs']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const sidebarNav = screen.getByLabelText('Documentation Sections');
    expect(sidebarNav).toBeInTheDocument();

    for (const group of DOC_GROUPS) {
      expect(sidebarNav).toHaveTextContent(group);
    }

    for (const doc of DOCS_REGISTRY) {
      const link = screen.getByRole('link', { name: doc.title });
      expect(link).toHaveAttribute('href', `/docs/${doc.slug}`);
    }
  });

  it('navigates between seeded doc routes via sidebar clicks', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/docs/prd']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const prdLink = screen.getByRole('link', { name: 'Product Requirements (PRD)' });
    expect(prdLink).toHaveAttribute('aria-current', 'page');

    const setupLink = screen.getByRole('link', { name: 'Setup & Local Dev' });
    await user.click(setupLink);

    expect(setupLink).toHaveAttribute('aria-current', 'page');
    expect(
      screen.getByRole('heading', { level: 1, name: /Developer Environment & System Setup Guide/i }),
    ).toBeInTheDocument();

    const designLink = screen.getByRole('link', { name: 'Design System (Obsidian)' });
    await user.click(designLink);

    expect(designLink).toHaveAttribute('aria-current', 'page');
    expect(
      screen.getByRole('heading', { level: 1, name: /Design System & Token Specification/i }),
    ).toBeInTheDocument();
  });

  it('seeds and loads real markdown content for all 15 documentation files', () => {
    const loadedDocs = getAllLoadedDocs();
    expect(loadedDocs).toHaveLength(15);
    for (const doc of loadedDocs) {
      expect(doc.isSeeded, `Expected ${doc.entry.filename} to be seeded`).toBe(true);
      expect(doc.content?.trim().length).toBeGreaterThan(100);
    }

    render(
      <MemoryRouter initialEntries={['/docs/auth-security']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Authentication, Cryptography & Security Architecture/i,
      }),
    ).toBeInTheDocument();
  });

  it('renders 404 Document Not Found state for unknown doc slugs', () => {
    render(
      <MemoryRouter initialEntries={['/docs/non-existent-doc']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Document Not Found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Go to PRD/i })).toHaveAttribute('href', '/docs/prd');
  });
});
