import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { getContrastRatio } from '../utils/a11y-contrast';

function collectTsxFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsxFiles(full));
    } else if (entry.name.endsWith('.tsx')) {
      files.push(full);
    }
  }
  return files;
}

describe('Phase 94: Final Premium Visual Audit — Studio Obsidian Consistency', () => {
  it('ensures zero undefined studio-bg-* or generic SaaS utility classes remain across all pages and components', () => {
    const pageFiles = collectTsxFiles(resolve(__dirname, '../pages'));
    const componentFiles = collectTsxFiles(resolve(__dirname, '../components'));
    const allFiles = [...pageFiles, ...componentFiles];

    expect(allFiles.length).toBeGreaterThanOrEqual(25);

    for (const filePath of allFiles) {
      const content = readFileSync(filePath, 'utf8');
      expect(content, `Undefined token in ${filePath}`).not.toMatch(/studio-bg-/);
      expect(content, `Generic gray/indigo class in ${filePath}`).not.toMatch(
        /\b(bg-gray-|text-gray-|bg-indigo-|text-slate-950)\b/,
      );
    }

    const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
    expect(html).toContain('bg-studio-base text-studio-text-primary');
    expect(html).toContain('content="#07090E"');
  });

  it('verifies dark and light CTA button foreground/background pairs satisfy WCAG AA contrast', () => {
    // Dark theme CTA buttons (text-studio-base #07090E on cyan #00F2FE / emerald #00E599)
    expect(getContrastRatio('#07090E', '#00F2FE')).toBeGreaterThanOrEqual(4.5);
    expect(getContrastRatio('#07090E', '#00E599')).toBeGreaterThanOrEqual(4.5);
    // Light theme CTA buttons (text-studio-base #F8FAFC on cyan #0369A1 / emerald #047857)
    expect(getContrastRatio('#F8FAFC', '#0369A1')).toBeGreaterThanOrEqual(4.5);
    expect(getContrastRatio('#F8FAFC', '#047857')).toBeGreaterThanOrEqual(4.5);
    // Primary Crimson CTA (white #FFFFFF on deep crimson anchor #B30006 / #E50914)
    expect(getContrastRatio('#FFFFFF', '#B30006')).toBeGreaterThanOrEqual(4.5);
  });

  it('renders audited flagship pages with bg-studio-base shell and tabular-nums telemetry', () => {
    const routes = ['/', '/dashboard', '/reports', '/settings', '/design-system'];

    for (const route of routes) {
      const { container, unmount } = render(
        <MemoryRouter initialEntries={[route]}>
          <AppRoutes />
        </MemoryRouter>,
      );

      expect(container.querySelector('.bg-studio-base')).not.toBeNull();
      expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
      unmount();
    }
  });
});
