import React from 'react';
import { useParams } from 'react-router-dom';
import { DocsLayout } from '../components/docs/DocsLayout';
import { MarkdownRenderer } from '../components/docs/MarkdownRenderer';
import architectureMd from '../../../../docs/ARCHITECTURE.md?raw';
import prdMd from '../../../../docs/PRD.md?raw';

export const DocsPage: React.FC = () => {
  const { '*': docSlug } = useParams();

  const previewContent = docSlug?.toLowerCase().includes('architecture') ? architectureMd : prdMd;
  const activeTitle = docSlug || 'PRD';

  return (
    <DocsLayout
      breadcrumbs={
        <div className="flex items-center space-x-2 text-xs font-mono text-studio-text-muted">
          <span>Docs</span>
          <span>/</span>
          <span className="text-studio-text-primary">{activeTitle}</span>
        </div>
      }
    >
      <MarkdownRenderer content={previewContent} />
    </DocsLayout>
  );
};
