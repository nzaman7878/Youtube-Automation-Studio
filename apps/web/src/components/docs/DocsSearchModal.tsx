import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileText, Hash, Search, X } from 'lucide-react';
import { searchDocs, type DocSearchHit } from '../../utils/docs-headings';

export interface DocsSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DocsSearchModal: React.FC<DocsSearchModalProps> = ({ isOpen, onClose }) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const results = useMemo(() => searchDocs(query), [query]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const navigateToHit = (hit: DocSearchHit) => {
    const hash = hit.heading ? `#${hit.heading.id}` : '';
    void navigate(`/docs/${hit.entry.slug}${hash}`);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        results.length > 0 ? (prev - 1 + results.length) % results.length : 0,
      );
      return;
    }

    if (e.key === 'Enter' && results[selectedIndex]) {
      e.preventDefault();
      navigateToHit(results[selectedIndex]);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search documentation"
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 px-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-studio-border-medium bg-studio-surface-1 shadow-elevation-3 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center px-4 py-3 border-b border-studio-border-subtle space-x-3">
          <Search className="w-4 h-4 text-studio-accent-cyan shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search across all 15 docs, headings, and architecture specs..."
            aria-label="Search documentation input"
            className="flex-1 bg-transparent text-sm text-studio-text-primary placeholder:text-studio-text-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="p-1 rounded-md text-studio-text-muted hover:text-studio-text-primary hover:bg-studio-surface-2 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2 space-y-1">
          {results.length === 0 ? (
            <div className="py-10 text-center text-sm text-studio-text-muted">
              No documentation matches found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            results.map((hit, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={`${hit.entry.slug}-${hit.heading?.id ?? 'doc'}`}
                  type="button"
                  onClick={() => navigateToHit(hit)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl flex items-start space-x-3 transition-colors ${
                    isSelected
                      ? 'bg-studio-accent-red/10 border border-studio-border-accent'
                      : 'border border-transparent hover:bg-studio-surface-2/60'
                  }`}
                >
                  <div className="mt-0.5 p-1.5 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-studio-accent-cyan shrink-0">
                    {hit.matchType === 'heading' ? (
                      <Hash className="w-3.5 h-3.5" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-studio-text-primary truncate">
                        {hit.entry.title}
                      </span>
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-studio-surface-2 text-studio-text-muted shrink-0">
                        {hit.entry.group}
                      </span>
                    </div>
                    <p className="text-xs text-studio-text-secondary line-clamp-1">{hit.snippet}</p>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 bg-studio-surface-2/50 border-t border-studio-border-subtle flex items-center justify-between text-[11px] font-mono text-studio-text-muted">
          <span>↑↓ navigate · ↵ open · esc close</span>
          <span>{results.length} results</span>
        </div>
      </div>
    </div>
  );
};
