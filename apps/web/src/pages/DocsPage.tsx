import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ChevronRight, FileClock } from 'lucide-react';
import { DocsLayout } from '../components/docs/DocsLayout';
import { DocsSidebar } from '../components/docs/DocsSidebar';
import { MarkdownRenderer } from '../components/docs/MarkdownRenderer';
import { loadDocContent } from '../utils/docs-loader';

export const DocsPage: React.FC = () => {
  const { slug } = useParams<{ slug?: string }>();
  const activeSlug = (slug || 'prd').toLowerCase().trim();
  const loadedDoc = loadDocContent(activeSlug);

  return (
    <DocsLayout
      sidebar={(closeMobileMenu) => (
        <DocsSidebar activeSlug={activeSlug} onNavigate={closeMobileMenu} />
      )}
      breadcrumbs={
        <nav aria-label="Breadcrumb" className="flex items-center space-x-1.5 text-xs font-mono text-studio-text-muted">
          <Link to="/docs" className="hover:text-studio-text-primary transition-colors">
            Docs
          </Link>
          {loadedDoc ? (
            <>
              <ChevronRight className="w-3.5 h-3.5" />
              <span>{loadedDoc.entry.group}</span>
              <ChevronRight className="w-3.5 h-3.5" />
              <span className="text-studio-text-primary font-semibold">{loadedDoc.entry.title}</span>
            </>
          ) : (
            <>
              <ChevronRight className="w-3.5 h-3.5" />
              <span className="text-studio-accent-red">Not Found ({activeSlug})</span>
            </>
          )}
        </nav>
      }
    >
      {!loadedDoc ? (
        <div className="glass-panel-elevated rounded-2xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-studio-accent-red/10 border border-studio-border-accent flex items-center justify-center mx-auto text-studio-accent-red">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-studio-text-primary">Document Not Found</h1>
          <p className="text-sm text-studio-text-secondary max-w-md mx-auto">
            No documentation file matches route <code>/docs/{activeSlug}</code>. Choose a document
            from the sidebar or return to the Product Requirements Document.
          </p>
          <div className="pt-2">
            <Link
              to="/docs/prd"
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-sm font-semibold transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Go to PRD</span>
            </Link>
          </div>
        </div>
      ) : loadedDoc.isSeeded && loadedDoc.content ? (
        <MarkdownRenderer content={loadedDoc.content} />
      ) : (
        <div className="glass-panel rounded-2xl p-8 space-y-4">
          <div className="inline-flex items-center space-x-2 px-2.5 py-1 rounded-full bg-studio-accent-amber/10 border border-studio-accent-amber/30 text-studio-accent-amber text-xs font-mono">
            <FileClock className="w-3.5 h-3.5" />
            <span>Scheduled for Phase 15 Seeding</span>
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-studio-text-primary">
            {loadedDoc.entry.title}
          </h1>
          <p className="text-sm text-studio-text-secondary leading-relaxed">
            {loadedDoc.entry.description}
          </p>
          <div className="p-4 rounded-xl bg-studio-surface-2 border border-studio-border-subtle text-xs font-mono text-studio-text-muted space-y-1">
            <p>Target File: /docs/{loadedDoc.entry.filename}</p>
            <p>Section Group: {loadedDoc.entry.group}</p>
            <p>Route: /docs/{loadedDoc.entry.slug}</p>
          </div>
        </div>
      )}
    </DocsLayout>
  );
};
