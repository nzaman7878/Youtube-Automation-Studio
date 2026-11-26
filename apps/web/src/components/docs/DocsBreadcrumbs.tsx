import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Home } from 'lucide-react';
import { getFirstDocInGroup, type DocEntry } from '../../config/docs.registry';

export interface DocsBreadcrumbsProps {
  doc: DocEntry | null;
  fallbackSlug?: string;
}

export const DocsBreadcrumbs: React.FC<DocsBreadcrumbsProps> = ({ doc, fallbackSlug }) => {
  const groupTarget = doc ? getFirstDocInGroup(doc.group) : undefined;

  return (
    <nav
      aria-label="Breadcrumb"
      className="flex items-center flex-wrap gap-1.5 text-xs font-mono text-studio-text-muted"
    >
      <Link
        to="/docs"
        className="inline-flex items-center space-x-1 hover:text-studio-text-primary transition-colors"
      >
        <Home className="w-3.5 h-3.5" />
        <span>Docs</span>
      </Link>

      {doc ? (
        <>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          {groupTarget ? (
            <Link
              to={`/docs/${groupTarget.slug}`}
              className="hover:text-studio-text-primary transition-colors"
            >
              {doc.group}
            </Link>
          ) : (
            <span>{doc.group}</span>
          )}
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          <span className="text-studio-text-primary font-semibold">{doc.title}</span>
        </>
      ) : (
        <>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          <span className="text-studio-accent-red">Not Found ({fallbackSlug})</span>
        </>
      )}
    </nav>
  );
};
