import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { StudioInput } from '../components/ui';
import {
  getContrastRatio,
  meetsWcagAA,
  STUDIO_WCAG_THEME_PAIRS,
} from '../utils/a11y-contrast';

describe('Phase 93: Responsive Navigation & WCAG 2.1 AA Accessibility', () => {
  it('verifies all dark and light Studio Obsidian color token pairs satisfy WCAG AA (>= 4.5:1)', () => {
    for (const pair of STUDIO_WCAG_THEME_PAIRS) {
      const ratio = getContrastRatio(pair.foreground, pair.background);
      expect(ratio, `${pair.name} (${pair.foreground} on ${pair.background})`).toBeGreaterThanOrEqual(
        pair.minimumRatio,
      );
      expect(meetsWcagAA(pair.foreground, pair.background)).toBe(true);
    }

    const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('--text-muted: #8e9eb3');
  });

  it('provides Skip to main content link, #main-content landmark, and aria-current="page" on active nav links', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const skipLink = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skipLink).toHaveAttribute('href', '#main-content');

    const mainLandmark = screen.getByRole('main');
    expect(mainLandmark).toHaveAttribute('id', 'main-content');
    expect(mainLandmark).toHaveAttribute('tabindex', '-1');

    const activeDashboardLinks = screen
      .getAllByRole('link', { name: 'Dashboard' })
      .filter((el) => el.getAttribute('aria-current') === 'page');
    expect(activeDashboardLinks.length).toBeGreaterThanOrEqual(1);
  });

  it('opens and closes responsive mobile studio navigation drawer and closes ChannelSwitcher with Escape', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const studioMenuBtn = screen.getByRole('button', {
      name: /open studio navigation/i,
    });
    expect(studioMenuBtn).toHaveAttribute('aria-expanded', 'false');
    expect(studioMenuBtn).toHaveAttribute('aria-controls', 'mobile-studio-nav');

    await user.click(studioMenuBtn);
    expect(
      screen.getByRole('navigation', { name: 'Mobile Studio Navigation' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /close studio navigation/i }),
    ).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{Escape}');
    expect(
      screen.queryByRole('navigation', { name: 'Mobile Studio Navigation' }),
    ).not.toBeInTheDocument();

    // ChannelSwitcher opens and closes cleanly via Escape key, restoring focus
    const switcher = screen.getByRole('button', { name: 'Global Channel Switcher' });
    await user.click(switcher);
    expect(screen.getByRole('listbox', { name: 'Workspace Channels' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(
      screen.queryByRole('listbox', { name: 'Workspace Channels' }),
    ).not.toBeInTheDocument();
    expect(switcher).toHaveFocus();
  });

  it('wires StudioInput aria-invalid and aria-describedby cleanly for hints and validation alerts', () => {
    render(
      <StudioInput
        id="a11y-quota-limit"
        label="Daily Quota Limit"
        hint="Must stay above reserved upload units."
        error="Quota limit too low."
      />,
    );

    const input = screen.getByLabelText('Daily Quota Limit');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute(
      'aria-describedby',
      'a11y-quota-limit-error a11y-quota-limit-hint',
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Quota limit too low.');
  });
});
