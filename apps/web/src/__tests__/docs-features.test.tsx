import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { extractHeadings, searchDocs } from '../utils/docs-headings';

describe('Phase 14: Search, TOC, Prev/Next & Breadcrumbs', () => {
  it('extracts H2 and H3 headings while ignoring code blocks and deduplicating slugs', () => {
    const sample = `
# Document Title

## Overview
Some text

### Key **Features**

\`\`\`bash
## Not A Real Heading
### Ignored Inside Fence
\`\`\`

## Overview
Duplicate heading gets -1 suffix
`;
    const headings = extractHeadings(sample);
    expect(headings).toEqual([
      { id: 'overview', text: 'Overview', level: 2 },
      { id: 'key-features', text: 'Key Features', level: 3 },
      { id: 'overview-1', text: 'Overview', level: 2 },
    ]);
  });

  it('renders right-side "On this page" TOC from active document headings', () => {
    render(
      <MemoryRouter initialEntries={['/docs/architecture']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const tocNav = screen.getByRole('navigation', { name: 'Table of contents' });
    expect(tocNav).toBeInTheDocument();

    const tocLinks = within(tocNav).getAllByRole('link');
    expect(tocLinks.length).toBeGreaterThan(3);
    expect(within(tocNav).getByRole('link', { name: /High-Level Architectural Overview/i })).toHaveAttribute(
      'href',
      '#1-high-level-architectural-overview',
    );
  });

  it('renders accurate Prev / Next footer navigation across sequential docs', () => {
    render(
      <MemoryRouter initialEntries={['/docs/setup']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const prevNextNav = screen.getByRole('navigation', { name: 'Previous and Next Documents' });
    expect(within(prevNextNav).getByRole('link', { name: /Product Requirements \(PRD\)/i })).toHaveAttribute(
      'href',
      '/docs/prd',
    );
    expect(within(prevNextNav).getByRole('link', { name: /System Architecture/i })).toHaveAttribute(
      'href',
      '/docs/architecture',
    );
  });

  it('renders clickable group links inside breadcrumbs', () => {
    render(
      <MemoryRouter initialEntries={['/docs/design']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(breadcrumb).getByRole('link', { name: 'Docs' })).toHaveAttribute('href', '/docs');
    expect(within(breadcrumb).getByRole('link', { name: 'Build' })).toHaveAttribute(
      'href',
      '/docs/implementation-plan',
    );
    expect(breadcrumb).toHaveTextContent('Design System (Obsidian)');
  });

  it('opens search modal via button or Ctrl+K, filters docs, and navigates on click', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/docs/prd']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /search documentation/i }));
    const dialog = screen.getByRole('dialog', { name: /search documentation/i });
    expect(dialog).toBeInTheDocument();

    const input = within(dialog).getByLabelText('Search documentation input');
    await user.type(input, 'Obsidian');

    const designResult = within(dialog).getByRole('button', { name: /Design System \(Obsidian\)/i });
    await user.click(designResult);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: /Design System & Token Specification/i }),
    ).toBeInTheDocument();

    // Verify Ctrl+K shortcut opens search modal
    await user.keyboard('{Control>}k{/Control}');
    expect(screen.getByRole('dialog', { name: /search documentation/i })).toBeInTheDocument();
  });

  it('searchDocs ranks title matches and finds content matches across seeded docs', () => {
    const hits = searchDocs('AES-256-GCM');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.snippet.length).toBeGreaterThan(10);
  });
});
