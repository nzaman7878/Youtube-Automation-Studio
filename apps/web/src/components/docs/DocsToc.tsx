import React, { useEffect, useState } from 'react';
import { ListTree } from 'lucide-react';
import type { DocHeading } from '../../utils/docs-headings';

export interface DocsTocProps {
  headings: DocHeading[];
}

export const DocsToc: React.FC<DocsTocProps> = ({ headings }) => {
  const [activeId, setActiveId] = useState<string>(headings[0]?.id ?? '');

  useEffect(() => {
    setActiveId(headings[0]?.id ?? '');
    if (headings.length === 0 || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveId(entry.target.id);
            break;
          }
        }
      },
      { rootMargin: '-80px 0px -70% 0px', threshold: 0.1 },
    );

    for (const heading of headings) {
      const el = document.getElementById(heading.id);
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [headings]);

  if (headings.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-xs font-mono uppercase tracking-wider text-studio-text-muted flex items-center space-x-1.5">
          <ListTree className="w-3.5 h-3.5" />
          <span>On this page</span>
        </p>
        <p className="text-xs text-studio-text-muted">No sub-headings in this document.</p>
      </div>
    );
  }

  return (
    <nav aria-label="Table of contents" className="space-y-3">
      <p className="text-[11px] font-mono uppercase tracking-wider font-semibold text-studio-text-muted flex items-center space-x-1.5">
        <ListTree className="w-3.5 h-3.5" />
        <span>On this page</span>
      </p>

      <ul className="space-y-1 border-l border-studio-border-subtle">
        {headings.map((heading) => {
          const isActive = activeId === heading.id;
          return (
            <li key={heading.id}>
              <a
                href={`#${heading.id}`}
                onClick={() => setActiveId(heading.id)}
                className={`block py-1 text-xs leading-snug transition-colors -ml-px border-l-2 ${
                  heading.level === 3 ? 'pl-5' : 'pl-3'
                } ${
                  isActive
                    ? 'border-studio-accent-red text-studio-accent-red font-semibold'
                    : 'border-transparent text-studio-text-muted hover:text-studio-text-primary hover:border-studio-border-highlight'
                }`}
              >
                {heading.text}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};
