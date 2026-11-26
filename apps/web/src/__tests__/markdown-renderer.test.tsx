import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import mermaid from 'mermaid';
import { MarkdownRenderer, resolveDocLink } from '../components/docs/MarkdownRenderer';

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (_id: string, text: string) => ({
      svg: `<svg data-testid="mocked-mermaid-svg"><text>${text}</text></svg>`,
    })),
  },
}));

describe('Phase 12: MarkdownRenderer, Code Highlight & Mermaid', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders headings with deterministic rehype-slug anchor IDs', () => {
    const md = '# System Architecture\n\n## Quota Engine';
    render(
      <MemoryRouter>
        <MarkdownRenderer content={md} />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { level: 1, name: /System Architecture/i })).toHaveAttribute(
      'id',
      'system-architecture',
    );
    expect(screen.getByRole('heading', { level: 2, name: /Quota Engine/i })).toHaveAttribute(
      'id',
      'quota-engine',
    );
  });

  it('renders GitHub Flavored Markdown tables and task lists', () => {
    const md = `
| Service | Port |
| :--- | :--- |
| API | 4000 |

- [x] Monorepo setup
- [ ] Sidebar nav
`;
    render(
      <MemoryRouter>
        <MarkdownRenderer content={md} />
      </MemoryRouter>,
    );

    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('4000')).toBeInTheDocument();
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).not.toBeChecked();
  });

  it('renders syntax-highlighted code blocks with copy-to-clipboard functionality', async () => {
    const user = userEvent.setup();
    const writeTextMock = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const md = '```typescript\nconst quotaLimit: number = 10000;\n```';

    render(
      <MemoryRouter>
        <MarkdownRenderer content={md} />
      </MemoryRouter>,
    );

    expect(screen.getByText('typescript')).toBeInTheDocument();
    const copyBtn = screen.getByRole('button', { name: /copy code to clipboard/i });
    await user.click(copyBtn);

    expect(writeTextMock).toHaveBeenCalledWith('const quotaLimit: number = 10000;');
    expect(screen.getByText('Copied')).toBeInTheDocument();
  });

  it('renders Mermaid diagrams via mermaid.render', async () => {
    const md = '```mermaid\nflowchart LR\n  A[API] --> B[Redis]\n```';

    render(
      <MemoryRouter>
        <MarkdownRenderer content={md} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mermaid.initialize).toHaveBeenCalled();
      expect(mermaid.render).toHaveBeenCalled();
      expect(screen.getByTestId('mermaid-svg-container')).toBeInTheDocument();
    });
  });

  it('resolves cross-document markdown links into internal SPA routes', () => {
    expect(resolveDocLink('ARCHITECTURE.md')).toEqual({
      isInternalDoc: true,
      to: '/docs/architecture',
    });
    expect(resolveDocLink('file:///c:/Projects/Youtube%20Automation%20Studio/docs/AUTH_SECURITY.md#jwt')).toEqual({
      isInternalDoc: true,
      to: '/docs/auth-security#jwt',
    });
    expect(resolveDocLink('https://developers.google.com/youtube/v3')).toEqual({
      isInternalDoc: false,
      to: 'https://developers.google.com/youtube/v3',
    });

    const md = 'Read [Security Spec](AUTH_SECURITY.md) and [YouTube Docs](https://youtube.com).';
    render(
      <MemoryRouter>
        <MarkdownRenderer content={md} />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Security Spec' })).toHaveAttribute(
      'href',
      '/docs/auth-security',
    );
    expect(screen.getByRole('link', { name: 'YouTube Docs' })).toHaveAttribute(
      'target',
      '_blank',
    );
  });

  it('renders GitHub-style alert callouts cleanly', () => {
    const md = '> [!IMPORTANT] Never log OAuth refresh tokens or secrets.';
    render(
      <MemoryRouter>
        <MarkdownRenderer content={md} />
      </MemoryRouter>,
    );

    const note = screen.getByRole('note');
    expect(note).toBeInTheDocument();
    expect(screen.getByText('Important')).toBeInTheDocument();
    expect(screen.getByText('Never log OAuth refresh tokens or secrets.')).toBeInTheDocument();
  });
});
