import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { useThemeStore } from '../stores/theme.store';

describe('Phase 11: Docs Page Shell & Layout', () => {
  beforeEach(() => {
    useThemeStore.getState().setTheme('dark');
  });

  it('renders Command Center on root route with navigation to /docs', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(screen.getByText('AI YouTube Operations Command Center')).toBeInTheDocument();
    const docsLinks = screen.getAllByRole('link', { name: /docs/i });
    expect(docsLinks.length).toBeGreaterThanOrEqual(1);
    expect(docsLinks[0]).toHaveAttribute('href', '/docs');
  });

  it('renders 3-column DocsLayout shell on /docs route', () => {
    render(
      <MemoryRouter initialEntries={['/docs']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Product Requirements Document \(PRD\) — YT Automation Studio/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Documentation Navigation')).toBeInTheDocument();
    expect(screen.getByLabelText('On This Page')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /search documentation/i })).toBeInTheDocument();
  });

  it('displays dynamic route slug in breadcrumbs on /docs/architecture', () => {
    render(
      <MemoryRouter initialEntries={['/docs/architecture']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const breadcrumb = screen.getByLabelText('Breadcrumb');
    expect(breadcrumb).toHaveTextContent('Architecture');
    expect(breadcrumb).toHaveTextContent('System Architecture');
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /System Architecture Specification/i,
      }),
    ).toBeInTheDocument();
  });

  it('toggles between dark and light theme modes', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/docs']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const toggleBtn = screen.getByRole('button', { name: /switch to light mode/i });
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    await user.click(toggleBtn);
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(screen.getByRole('button', { name: /switch to dark mode/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /switch to dark mode/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('toggles mobile navigation drawer open and closed', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/docs']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const menuBtn = screen.getByRole('button', { name: /open navigation menu/i });
    expect(menuBtn).toHaveAttribute('aria-expanded', 'false');

    await user.click(menuBtn);
    const closeBtn = screen.getByRole('button', { name: /close navigation menu/i });
    expect(closeBtn).toHaveAttribute('aria-expanded', 'true');

    await user.click(closeBtn);
    expect(screen.getByRole('button', { name: /open navigation menu/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });
});
