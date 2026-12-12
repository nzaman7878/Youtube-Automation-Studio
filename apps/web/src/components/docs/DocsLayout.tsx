import React, { useState } from 'react';
import { TopNav } from '../layout/TopNav';

export interface DocsLayoutProps {
  sidebar?: React.ReactNode | ((closeMobileMenu: () => void) => React.ReactNode);
  toc?: React.ReactNode;
  breadcrumbs?: React.ReactNode;
  footerNav?: React.ReactNode;
  onSearchClick?: () => void;
  children: React.ReactNode;
}

export const DocsLayout: React.FC<DocsLayoutProps> = ({
  sidebar,
  toc,
  breadcrumbs,
  footerNav,
  onSearchClick,
  children,
}) => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const closeMobileMenu = () => setIsMobileMenuOpen(false);

  const renderedSidebar = typeof sidebar === 'function' ? sidebar(closeMobileMenu) : sidebar;

  return (
    <div className="min-h-screen bg-studio-base text-studio-text-primary flex flex-col">
      <TopNav
        showMobileMenuToggle
        isMobileMenuOpen={isMobileMenuOpen}
        onToggleMobileMenu={() => setIsMobileMenuOpen((prev) => !prev)}
        onSearchClick={onSearchClick}
      />

      <div className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 flex relative">
        {/* Mobile Drawer Backdrop */}
        {isMobileMenuOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden"
            onClick={closeMobileMenu}
            aria-hidden="true"
          />
        )}

        {/* Left Sidebar Navigation */}
        <aside
          aria-label="Documentation Navigation"
          className={`${
            isMobileMenuOpen
              ? 'fixed inset-y-0 left-0 z-50 w-72 pt-20 px-5 pb-8 bg-studio-surface-1 border-r border-studio-border-medium shadow-elevation-3 translate-x-0'
              : 'hidden lg:block lg:w-[260px] lg:shrink-0 lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] lg:py-8 lg:pr-6 lg:border-r lg:border-studio-border-subtle'
          } overflow-y-auto transition-transform duration-200`}
        >
          {renderedSidebar ?? (
            <div className="space-y-6 text-sm">
              <div>
                <p className="text-xs font-mono uppercase tracking-wider text-studio-text-muted mb-2">
                  Documentation Hub
                </p>
                <p className="text-studio-text-secondary text-xs leading-relaxed">
                  Sidebar navigation for all 15 architecture, security, API, and launch documents.
                </p>
              </div>
            </div>
          )}
        </aside>

        {/* Center Main Reading Canvas */}
        <main id="main-content" tabIndex={-1} className="flex-1 min-w-0 py-8 lg:px-10 xl:px-12">
          <div className="max-w-4xl mx-auto">
            {breadcrumbs && <div className="mb-6">{breadcrumbs}</div>}

            <article className="min-h-[60vh]">{children}</article>

            {footerNav && (
              <div className="mt-12 pt-8 border-t border-studio-border-subtle">{footerNav}</div>
            )}
          </div>
        </main>

        {/* Right "On This Page" Table of Contents */}
        <aside
          aria-label="On This Page"
          className="hidden xl:block xl:w-[240px] xl:shrink-0 xl:sticky xl:top-16 xl:h-[calc(100vh-4rem)] xl:py-8 xl:pl-6 overflow-y-auto"
        >
          {toc ?? (
            <div className="space-y-3">
              <p className="text-xs font-mono uppercase tracking-wider text-studio-text-muted">
                On this page
              </p>
              <p className="text-xs text-studio-text-muted">
                Section headings will appear automatically when viewing a document.
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
