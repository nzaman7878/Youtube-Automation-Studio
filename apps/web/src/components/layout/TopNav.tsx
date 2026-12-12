import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  Columns3,
  FileDown,
  FileEdit,
  FlaskConical,
  FolderOpen,
  LayoutDashboard,
  Lightbulb,
  Menu,
  MessageSquare,
  Moon,
  Palette,
  Play,
  Radar,
  Search,
  Settings,
  Sun,
  UploadCloud,
  X,
  Youtube,
} from 'lucide-react';
import { useThemeStore } from '../../stores/theme.store';
import { ChannelSwitcher } from '../channels/ChannelSwitcher';

export interface TopNavProps {
  showMobileMenuToggle?: boolean;
  isMobileMenuOpen?: boolean;
  onToggleMobileMenu?: () => void;
  onSearchClick?: () => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  showMobileMenuToggle = false,
  isMobileMenuOpen = false,
  onToggleMobileMenu,
  onSearchClick,
}) => {
  const location = useLocation();
  const { theme, toggleTheme } = useThemeStore();
  const [isStudioDrawerOpen, setIsStudioDrawerOpen] = useState(false);

  const isDocsActive = location.pathname.startsWith('/docs');
  const isDashboardActive = location.pathname.startsWith('/dashboard');
  const isPipelineActive = location.pathname.startsWith('/pipeline');
  const isIdeasActive = location.pathname.startsWith('/ideas');
  const isScriptsActive = location.pathname.startsWith('/scripts');
  const isAssetsActive = location.pathname.startsWith('/assets');
  const isUploadActive = location.pathname.startsWith('/upload');
  const isCalendarActive = location.pathname.startsWith('/calendar');
  const isCommentsActive = location.pathname.startsWith('/comments');
  const isAnalyticsActive = location.pathname.startsWith('/analytics');
  const isABTestsActive = location.pathname.startsWith('/ab-tests');
  const isCompetitorsActive = location.pathname.startsWith('/competitors');
  const isNotificationsActive = location.pathname.startsWith('/notifications');
  const isSettingsActive = location.pathname.startsWith('/settings');
  const isReportsActive = location.pathname.startsWith('/reports');
  const isAutomationActive = location.pathname.startsWith('/automation');
  const isDesignSystemActive = location.pathname.startsWith('/design-system');

  const isHomeActive =
    !isDocsActive &&
    !isAutomationActive &&
    !isDashboardActive &&
    !isPipelineActive &&
    !isIdeasActive &&
    !isScriptsActive &&
    !isAssetsActive &&
    !isUploadActive &&
    !isCalendarActive &&
    !isCommentsActive &&
    !isAnalyticsActive &&
    !isABTestsActive &&
    !isCompetitorsActive &&
    !isNotificationsActive &&
    !isSettingsActive &&
    !isReportsActive &&
    !isDesignSystemActive;

  useEffect(() => {
    setIsStudioDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!isStudioDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsStudioDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isStudioDrawerOpen]);

  return (
    <header className="border-b border-studio-border-subtle bg-studio-surface-glass backdrop-blur-md sticky top-0 z-50">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-studio-accent-cyan focus:text-studio-base focus:text-xs focus:font-bold focus:shadow-elevation-2"
      >
        Skip to main content
      </a>

      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center space-x-3 min-w-0">
          {showMobileMenuToggle ? (
            <button
              type="button"
              onClick={onToggleMobileMenu}
              aria-label={isMobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={isMobileMenuOpen}
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center p-2 rounded-lg border border-studio-border-subtle bg-studio-surface-1 text-studio-text-secondary hover:text-studio-text-primary hover:border-studio-border-medium transition-colors"
            >
              {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsStudioDrawerOpen((prev) => !prev)}
              aria-label={isStudioDrawerOpen ? 'Close studio navigation' : 'Open studio navigation'}
              aria-expanded={isStudioDrawerOpen}
              aria-controls="mobile-studio-nav"
              className="md:hidden min-h-[40px] min-w-[40px] flex items-center justify-center p-2 rounded-lg border border-studio-border-subtle bg-studio-surface-1 text-studio-text-secondary hover:text-studio-text-primary hover:border-studio-border-medium transition-colors"
            >
              {isStudioDrawerOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          )}

          <Link to="/" className="flex items-center space-x-3 group shrink-0">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-studio-accent-red to-[#B30006] flex items-center justify-center shadow-glow-red group-hover:scale-105 transition-transform">
              <Youtube className="w-5 h-5 text-white" aria-hidden="true" />
            </div>
            <div className="flex items-center">
              <span className="text-base sm:text-lg font-bold tracking-tight text-studio-text-primary whitespace-nowrap">
                YT Automation Studio
              </span>
              <span className="hidden xl:inline-block ml-2 text-xs font-mono uppercase px-2 py-0.5 rounded bg-studio-surface-2 text-studio-accent-cyan border border-studio-border-subtle">
                v1.0 Pro
              </span>
            </div>
          </Link>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center space-x-1 ml-4 pl-4 border-l border-studio-border-subtle overflow-x-auto whitespace-nowrap"
          >
            <Link
              to="/"
              aria-current={isHomeActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                isHomeActive
                  ? 'bg-studio-surface-2 text-studio-text-primary border border-studio-border-subtle'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              Command Center
            </Link>
            <Link
              to="/dashboard"
              aria-current={isDashboardActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isDashboardActive
                  ? 'bg-studio-accent-emerald/10 text-studio-accent-emerald border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
              <span>Dashboard</span>
            </Link>
            <Link
              to="/pipeline"
              aria-current={isPipelineActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isPipelineActive
                  ? 'bg-studio-accent-amber/10 text-studio-accent-amber border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <Columns3 className="w-4 h-4" aria-hidden="true" />
              <span>Pipeline</span>
            </Link>
            <Link
              to="/ideas"
              aria-current={isIdeasActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isIdeasActive
                  ? 'bg-studio-accent-amber/10 text-studio-accent-amber border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <Lightbulb className="w-4 h-4" aria-hidden="true" />
              <span>Idea Inbox</span>
            </Link>
            <Link
              to="/scripts"
              aria-current={isScriptsActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isScriptsActive
                  ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <FileEdit className="w-4 h-4" aria-hidden="true" />
              <span>Scripts</span>
            </Link>
            <Link
              to="/assets"
              aria-current={isAssetsActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isAssetsActive
                  ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <FolderOpen className="w-4 h-4" aria-hidden="true" />
              <span>Assets</span>
            </Link>
            <Link
              to="/upload"
              aria-current={isUploadActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isUploadActive
                  ? 'bg-studio-accent-red/10 text-studio-accent-red border border-studio-border-accent'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <UploadCloud className="w-4 h-4" aria-hidden="true" />
              <span>Upload</span>
            </Link>
            <Link
              to="/calendar"
              aria-current={isCalendarActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isCalendarActive
                  ? 'bg-studio-accent-emerald/10 text-studio-accent-emerald border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <CalendarDays className="w-4 h-4" aria-hidden="true" />
              <span>Calendar</span>
            </Link>
            <Link
              to="/comments"
              aria-current={isCommentsActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isCommentsActive
                  ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <MessageSquare className="w-4 h-4" aria-hidden="true" />
              <span>Comments</span>
            </Link>
            <Link
              to="/analytics"
              aria-current={isAnalyticsActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isAnalyticsActive
                  ? 'bg-studio-accent-emerald/10 text-studio-accent-emerald border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <BarChart3 className="w-4 h-4" aria-hidden="true" />
              <span>Analytics</span>
            </Link>
            <Link
              to="/ab-tests"
              aria-current={isABTestsActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isABTestsActive
                  ? 'bg-studio-accent-amber/10 text-studio-accent-amber border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <FlaskConical className="w-4 h-4" aria-hidden="true" />
              <span>A/B Tests</span>
            </Link>
            <Link
              to="/competitors"
              aria-current={isCompetitorsActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isCompetitorsActive
                  ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <Radar className="w-4 h-4" aria-hidden="true" />
              <span>Competitors</span>
            </Link>
            <Link
              to="/automation/runs"
              aria-current={isAutomationActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isAutomationActive
                  ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <Activity className="w-4 h-4" aria-hidden="true" />
              <span>Run History</span>
            </Link>
            <Link
              to="/docs"
              aria-current={isDocsActive ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isDocsActive
                  ? 'bg-studio-accent-red/10 text-studio-accent-red border border-studio-border-accent'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <BookOpen className="w-4 h-4" aria-hidden="true" />
              <span>Docs</span>
            </Link>
          </nav>
        </div>

        <div className="flex items-center space-x-2 sm:space-x-3 shrink-0">
          <div className="hidden lg:block">
            <ChannelSwitcher />
          </div>

          {isDocsActive && (
            <button
              type="button"
              onClick={onSearchClick}
              aria-label="Search documentation"
              className="flex items-center space-x-2 px-3 py-1.5 rounded-lg bg-studio-surface-1 border border-studio-border-subtle hover:border-studio-border-medium text-xs text-studio-text-secondary hover:text-studio-text-primary transition-colors"
            >
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Search docs...</span>
              <kbd className="hidden md:inline-block px-1.5 py-0.5 text-[10px] font-mono bg-studio-surface-2 rounded border border-studio-border-subtle">
                Ctrl K
              </kbd>
            </button>
          )}

          <Link
            to="/reports"
            aria-label="Reports & Exports"
            aria-current={isReportsActive ? 'page' : undefined}
            title="Reports & Exports"
            className={`p-2 rounded-lg border transition-colors ${
              isReportsActive
                ? 'bg-studio-accent-cyan/15 border-studio-accent-cyan/50 text-studio-accent-cyan'
                : 'bg-studio-surface-1 border-studio-border-subtle hover:border-studio-border-medium text-studio-text-secondary hover:text-studio-text-primary'
            }`}
          >
            <FileDown className="w-4 h-4" aria-hidden="true" />
          </Link>

          <Link
            to="/notifications"
            aria-label="Notifications Center"
            aria-current={isNotificationsActive ? 'page' : undefined}
            title="Notifications Center"
            className={`p-2 rounded-lg border transition-colors ${
              isNotificationsActive
                ? 'bg-studio-accent-cyan/15 border-studio-accent-cyan/50 text-studio-accent-cyan'
                : 'bg-studio-surface-1 border-studio-border-subtle hover:border-studio-border-medium text-studio-text-secondary hover:text-studio-text-primary'
            }`}
          >
            <Bell className="w-4 h-4" aria-hidden="true" />
          </Link>

          <Link
            to="/settings"
            aria-label="Workspace Settings"
            aria-current={isSettingsActive ? 'page' : undefined}
            title="Workspace Settings"
            className={`p-2 rounded-lg border transition-colors ${
              isSettingsActive
                ? 'bg-studio-accent-cyan/15 border-studio-accent-cyan/50 text-studio-accent-cyan'
                : 'bg-studio-surface-1 border-studio-border-subtle hover:border-studio-border-medium text-studio-text-secondary hover:text-studio-text-primary'
            }`}
          >
            <Settings className="w-4 h-4" aria-hidden="true" />
          </Link>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 rounded-lg bg-studio-surface-1 border border-studio-border-subtle hover:border-studio-border-medium text-studio-text-secondary hover:text-studio-text-primary transition-colors"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          {!isDocsActive && (
            <Link
              to="/docs"
              className="md:hidden px-3 py-1.5 rounded-lg bg-studio-surface-1 border border-studio-border-subtle text-xs font-medium text-studio-text-secondary hover:text-studio-text-primary"
            >
              Docs
            </Link>
          )}

          <Link
            to="/pipeline"
            className="hidden sm:flex px-4 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-sm font-semibold tracking-wide transition-all shadow-glow-red hover:scale-[1.02] active:scale-[0.98] items-center space-x-2"
          >
            <Play className="w-4 h-4 fill-white" aria-hidden="true" />
            <span>New Pipeline</span>
          </Link>
        </div>
      </div>

      {/* Responsive Mobile Studio Navigation Drawer */}
      {isStudioDrawerOpen && !showMobileMenuToggle && (
        <nav
          id="mobile-studio-nav"
          aria-label="Mobile Studio Navigation"
          className="md:hidden border-t border-studio-border-subtle bg-studio-surface-1 px-4 py-4 space-y-3 motion-enter"
        >
          <div className="pb-2 border-b border-studio-border-subtle">
            <ChannelSwitcher />
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs font-medium">
            {[
              { to: '/', label: 'Command Center', icon: <Youtube className="w-3.5 h-3.5" /> },
              { to: '/dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
              { to: '/pipeline', label: 'Pipeline Board', icon: <Columns3 className="w-3.5 h-3.5" /> },
              { to: '/ideas', label: 'Idea Inbox', icon: <Lightbulb className="w-3.5 h-3.5" /> },
              { to: '/scripts', label: 'Scripts', icon: <FileEdit className="w-3.5 h-3.5" /> },
              { to: '/assets', label: 'Assets', icon: <FolderOpen className="w-3.5 h-3.5" /> },
              { to: '/upload', label: 'Upload Studio', icon: <UploadCloud className="w-3.5 h-3.5" /> },
              { to: '/calendar', label: 'Calendar', icon: <CalendarDays className="w-3.5 h-3.5" /> },
              { to: '/comments', label: 'Comments', icon: <MessageSquare className="w-3.5 h-3.5" /> },
              { to: '/analytics', label: 'Analytics', icon: <BarChart3 className="w-3.5 h-3.5" /> },
              { to: '/ab-tests', label: 'A/B Tests', icon: <FlaskConical className="w-3.5 h-3.5" /> },
              { to: '/competitors', label: 'Competitors', icon: <Radar className="w-3.5 h-3.5" /> },
              { to: '/reports', label: 'Reports', icon: <FileDown className="w-3.5 h-3.5" /> },
              { to: '/notifications', label: 'Notifications', icon: <Bell className="w-3.5 h-3.5" /> },
              { to: '/settings', label: 'Settings', icon: <Settings className="w-3.5 h-3.5" /> },
              { to: '/design-system', label: 'UI Library', icon: <Palette className="w-3.5 h-3.5" /> },
            ].map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setIsStudioDrawerOpen(false)}
                className="min-h-[40px] flex items-center space-x-2 px-3 py-2 rounded-lg bg-studio-surface-2 border border-studio-border-subtle text-studio-text-primary hover:border-studio-accent-cyan/50"
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
};
