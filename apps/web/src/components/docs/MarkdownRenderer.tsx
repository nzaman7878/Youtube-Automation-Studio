import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSlug from 'rehype-slug';
import { Link } from 'react-router-dom';
import { AlertCircle, AlertTriangle, Info, Lightbulb, ShieldAlert, Hash } from 'lucide-react';
import { CodeBlock } from './CodeBlock';
import { MermaidDiagram } from './MermaidDiagram';

export interface MarkdownRendererProps {
  content: string;
}

/**
 * Resolves markdown doc cross-links (e.g. `ARCHITECTURE.md`, `./SETUP.md`,
 * `file:///.../docs/API.md`, or `/docs/api`) into internal SPA routes.
 */
export function resolveDocLink(href?: string): { isInternalDoc: boolean; to: string } {
  if (!href) return { isInternalDoc: false, to: '' };

  if (href.startsWith('/docs')) {
    return { isInternalDoc: true, to: href };
  }

  const mdMatch = href.match(/(?:^|\/)([A-Za-z0-9_-]+)\.md(#.*)?$/i);
  if (mdMatch && mdMatch[1]) {
    const slug = mdMatch[1].toLowerCase().replace(/_/g, '-');
    const hash = mdMatch[2] ?? '';
    return { isInternalDoc: true, to: `/docs/${slug}${hash}` };
  }

  return { isInternalDoc: false, to: href };
}

type AlertKind = 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION';

const ALERT_STYLES: Record<
  AlertKind,
  { border: string; bg: string; text: string; label: string; icon: React.FC<{ className?: string }> }
> = {
  NOTE: {
    border: 'border-studio-accent-cyan/40',
    bg: 'bg-studio-accent-cyan/5',
    text: 'text-studio-accent-cyan',
    label: 'Note',
    icon: Info,
  },
  TIP: {
    border: 'border-studio-accent-emerald/40',
    bg: 'bg-studio-accent-emerald/5',
    text: 'text-studio-accent-emerald',
    label: 'Tip',
    icon: Lightbulb,
  },
  IMPORTANT: {
    border: 'border-studio-accent-purple/40',
    bg: 'bg-studio-accent-purple/5',
    text: 'text-studio-accent-purple',
    label: 'Important',
    icon: AlertCircle,
  },
  WARNING: {
    border: 'border-studio-accent-amber/40',
    bg: 'bg-studio-accent-amber/5',
    text: 'text-studio-accent-amber',
    label: 'Warning',
    icon: AlertTriangle,
  },
  CAUTION: {
    border: 'border-studio-accent-red/50',
    bg: 'bg-studio-accent-red/5',
    text: 'text-studio-accent-red',
    label: 'Caution',
    icon: ShieldAlert,
  },
};

function extractTextFromChildren(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractTextFromChildren).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node) && node.props.children) {
    return extractTextFromChildren(node.props.children);
  }
  return '';
}

const markdownComponents: Components = {
  h1: ({ children, id, ...props }) => (
    <h1
      id={id}
      {...props}
      className="text-3xl sm:text-4xl font-extrabold tracking-tighter text-studio-text-primary mt-2 mb-6 pb-4 border-b border-studio-border-subtle scroll-mt-24 group flex items-center gap-2"
    >
      <span>{children}</span>
      {id && (
        <a
          href={`#${id}`}
          aria-label="Link to heading"
          className="opacity-0 group-hover:opacity-100 text-studio-text-muted hover:text-studio-accent-red transition-opacity"
        >
          <Hash className="w-5 h-5" />
        </a>
      )}
    </h1>
  ),
  h2: ({ children, id, ...props }) => (
    <h2
      id={id}
      {...props}
      className="text-xl sm:text-2xl font-bold tracking-tight text-studio-text-primary mt-10 mb-4 pb-2 border-b border-studio-border-subtle scroll-mt-24 group flex items-center gap-2"
    >
      <span>{children}</span>
      {id && (
        <a
          href={`#${id}`}
          aria-label="Link to heading"
          className="opacity-0 group-hover:opacity-100 text-studio-text-muted hover:text-studio-accent-red transition-opacity"
        >
          <Hash className="w-4 h-4" />
        </a>
      )}
    </h2>
  ),
  h3: ({ children, id, ...props }) => (
    <h3
      id={id}
      {...props}
      className="text-lg font-semibold tracking-tight text-studio-text-primary mt-7 mb-3 scroll-mt-24 group flex items-center gap-2"
    >
      <span>{children}</span>
      {id && (
        <a
          href={`#${id}`}
          aria-label="Link to heading"
          className="opacity-0 group-hover:opacity-100 text-studio-text-muted hover:text-studio-accent-red transition-opacity"
        >
          <Hash className="w-4 h-4" />
        </a>
      )}
    </h3>
  ),
  h4: ({ children, id, ...props }) => (
    <h4
      id={id}
      {...props}
      className="text-base font-semibold text-studio-text-primary mt-5 mb-2 scroll-mt-24"
    >
      {children}
    </h4>
  ),
  p: ({ children, ...props }) => (
    <p {...props} className="text-sm sm:text-[15px] leading-7 text-studio-text-secondary my-4">
      {children}
    </p>
  ),
  a: ({ href, children, ...props }) => {
    const resolved = resolveDocLink(href);
    if (resolved.isInternalDoc) {
      return (
        <Link
          to={resolved.to}
          className="text-studio-accent-cyan hover:text-studio-accent-red underline underline-offset-4 decoration-studio-border-highlight transition-colors font-medium"
        >
          {children}
        </Link>
      );
    }

    if (href?.startsWith('#')) {
      return (
        <a
          href={href}
          {...props}
          className="text-studio-accent-cyan hover:text-studio-accent-red underline underline-offset-4 transition-colors"
        >
          {children}
        </a>
      );
    }

    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        {...props}
        className="text-studio-accent-cyan hover:text-studio-accent-red underline underline-offset-4 decoration-studio-border-highlight transition-colors"
      >
        {children}
      </a>
    );
  },
  ul: ({ children, ...props }) => (
    <ul {...props} className="my-4 pl-6 list-disc space-y-2 text-sm sm:text-[15px] text-studio-text-secondary">
      {children}
    </ul>
  ),
  ol: ({ children, ...props }) => (
    <ol {...props} className="my-4 pl-6 list-decimal space-y-2 text-sm sm:text-[15px] text-studio-text-secondary">
      {children}
    </ol>
  ),
  li: ({ children, ...props }) => (
    <li {...props} className="leading-relaxed">
      {children}
    </li>
  ),
  hr: (props) => <hr {...props} className="my-8 border-studio-border-subtle" />,
  table: ({ children, ...props }) => (
    <div className="my-6 w-full overflow-x-auto rounded-xl border border-studio-border-medium bg-studio-surface-1 shadow-elevation-1">
      <table {...props} className="w-full text-left border-collapse text-sm">
        {children}
      </table>
    </div>
  ),
  thead: ({ children, ...props }) => (
    <thead {...props} className="bg-studio-surface-2/80 border-b border-studio-border-medium">
      {children}
    </thead>
  ),
  th: ({ children, ...props }) => (
    <th
      {...props}
      className="px-4 py-3 text-xs font-mono uppercase tracking-wider font-semibold text-studio-text-primary"
    >
      {children}
    </th>
  ),
  td: ({ children, ...props }) => (
    <td {...props} className="px-4 py-3 text-xs sm:text-sm text-studio-text-secondary border-t border-studio-border-subtle">
      {children}
    </td>
  ),
  blockquote: ({ children, ...props }) => {
    const rawText = extractTextFromChildren(children).trim();
    const alertMatch = rawText.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i);

    if (alertMatch && alertMatch[1]) {
      const kind = alertMatch[1].toUpperCase() as AlertKind;
      const style = ALERT_STYLES[kind];
      const Icon = style.icon;
      const bodyText = rawText.replace(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i, '');

      return (
        <div
          role="note"
          className={`my-5 rounded-xl border ${style.border} ${style.bg} p-4 space-y-1.5`}
        >
          <div className={`flex items-center space-x-2 text-xs font-mono uppercase tracking-wider font-bold ${style.text}`}>
            <Icon className="w-4 h-4" />
            <span>{style.label}</span>
          </div>
          <p className="text-sm text-studio-text-secondary leading-relaxed">{bodyText}</p>
        </div>
      );
    }

    return (
      <blockquote
        {...props}
        className="my-5 pl-4 border-l-2 border-studio-accent-red bg-studio-surface-1/50 py-2 pr-4 rounded-r-lg text-sm text-studio-text-secondary italic"
      >
        {children}
      </blockquote>
    );
  },
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children, ...props }) => {
    const match = /language-([a-zA-Z0-9_-]+)/.exec(className || '');
    const rawCode = String(children).replace(/\n$/, '');
    const isBlock = Boolean(match) || rawCode.includes('\n');

    if (match?.[1]?.toLowerCase() === 'mermaid') {
      return <MermaidDiagram chart={rawCode} />;
    }

    if (isBlock) {
      return <CodeBlock language={match?.[1]} code={rawCode} />;
    }

    return (
      <code
        {...props}
        className="px-1.5 py-0.5 mx-0.5 rounded bg-studio-surface-2 border border-studio-border-subtle text-studio-accent-cyan font-mono text-[12.5px]"
      >
        {children}
      </code>
    );
  },
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  return (
    <div className="markdown-body max-w-none">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSlug]}
        components={markdownComponents}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
