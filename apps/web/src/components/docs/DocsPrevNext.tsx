import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { getAdjacentDocs } from '../../config/docs.registry';

export interface DocsPrevNextProps {
  activeSlug: string;
}

export const DocsPrevNext: React.FC<DocsPrevNextProps> = ({ activeSlug }) => {
  const { prev, next } = getAdjacentDocs(activeSlug);

  if (!prev && !next) return null;

  return (
    <nav
      aria-label="Previous and Next Documents"
      className="grid grid-cols-1 sm:grid-cols-2 gap-4"
    >
      {prev ? (
        <Link
          to={`/docs/${prev.slug}`}
          className="glass-panel rounded-xl p-4 flex items-center space-x-3 hover:border-studio-border-highlight transition-all group"
        >
          <ArrowLeft className="w-4 h-4 text-studio-text-muted group-hover:text-studio-accent-red group-hover:-translate-x-0.5 transition-all shrink-0" />
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-wider text-studio-text-muted">
              Previous · {prev.group}
            </p>
            <p className="text-sm font-semibold text-studio-text-primary truncate group-hover:text-studio-accent-red transition-colors">
              {prev.title}
            </p>
          </div>
        </Link>
      ) : (
        <div />
      )}

      {next ? (
        <Link
          to={`/docs/${next.slug}`}
          className="glass-panel rounded-xl p-4 flex items-center justify-end text-right space-x-3 hover:border-studio-border-highlight transition-all group"
        >
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-wider text-studio-text-muted">
              Next · {next.group}
            </p>
            <p className="text-sm font-semibold text-studio-text-primary truncate group-hover:text-studio-accent-cyan transition-colors">
              {next.title}
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-studio-text-muted group-hover:text-studio-accent-cyan group-hover:translate-x-0.5 transition-all shrink-0" />
        </Link>
      ) : (
        <div />
      )}
    </nav>
  );
};
