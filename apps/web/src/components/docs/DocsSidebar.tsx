import React from 'react';
import { Link } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { getDocsGrouped } from '../../config/docs.registry';
import { isDocSeeded } from '../../utils/docs-loader';

export interface DocsSidebarProps {
  activeSlug: string;
  onNavigate?: () => void;
}

export const DocsSidebar: React.FC<DocsSidebarProps> = ({ activeSlug, onNavigate }) => {
  const groups = getDocsGrouped();

  return (
    <nav aria-label="Documentation Sections" className="space-y-6">
      {groups.map(({ group, items }) => (
        <div key={group} className="space-y-1.5">
          <h2 className="px-2.5 text-[11px] font-mono uppercase tracking-wider font-semibold text-studio-text-muted">
            {group}
          </h2>
          <ul className="space-y-0.5">
            {items.map((item) => {
              const isActive = item.slug === activeSlug;
              const seeded = isDocSeeded(item.filename);

              return (
                <li key={item.slug}>
                  <Link
                    to={`/docs/${item.slug}`}
                    onClick={onNavigate}
                    aria-current={isActive ? 'page' : undefined}
                    className={`group flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium transition-all ${
                      isActive
                        ? 'bg-studio-accent-red/10 text-studio-accent-red border border-studio-border-accent shadow-sm'
                        : 'text-studio-text-secondary hover:text-studio-text-primary hover:bg-studio-surface-2/60 border border-transparent'
                    }`}
                  >
                    <span className="flex items-center space-x-2 min-w-0">
                      <FileText
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isActive
                            ? 'text-studio-accent-red'
                            : 'text-studio-text-muted group-hover:text-studio-text-secondary'
                        }`}
                      />
                      <span className="truncate">{item.title}</span>
                    </span>
                    <span
                      title={seeded ? 'Available' : 'Scheduled for Phase 15 seed'}
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ml-2 ${
                        seeded
                          ? isActive
                            ? 'bg-studio-accent-red'
                            : 'bg-studio-accent-emerald/70'
                          : 'bg-studio-text-muted/40'
                      }`}
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
};
