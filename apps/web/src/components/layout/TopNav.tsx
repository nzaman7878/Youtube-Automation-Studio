import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  Columns3,
  FileEdit,
  FileDown,
  FlaskConical,
  FolderOpen,
  LayoutDashboard,
  Lightbulb,
  Menu,
  MessageSquare,
  Moon,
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

  return (
    <header className="border-b border-studio-border-subtle bg-studio-surface-glass backdrop-blur-md sticky top-0 z-50">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center space-x-3">
          {showMobileMenuToggle && (
            <button
              type="button"
              onClick={onToggleMobileMenu}
              aria-label={isMobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={isMobileMenuOpen}
              className="lg:hidden p-2 rounded-lg border border-studio-border-subtle bg-studio-surface-1 text-studio-text-secondary hover:text-studio-text-primary hover:border-studio-border-medium transition-colors"
            >
              {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          )}

          <Link to="/" className="flex items-center space-x-3 group">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-studio-accent-red to-[#B30006] flex items-center justify-center shadow-glow-red group-hover:scale-105 transition-transform">
              <Youtube className="w-5 h-5 text-white" />
            </div>
            <div className="flex items-center">
              <span className="text-base sm:text-lg font-bold tracking-tight text-studio-text-primary">
                YT Automation Studio
              </span>
              <span className="hidden sm:inline-block ml-2 text-xs font-mono uppercase px-2 py-0.5 rounded bg-studio-surface-2 text-studio-accent-cyan border border-studio-border-subtle">
                v1.0 Pro
              </span>
            </div>
          </Link>

          <nav aria-label="Primary" className="hidden md:flex items-center space-x-1 ml-6 pl-6 border-l border-studio-border-subtle">
            <Link
              to="/"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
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
                !isReportsActive
                  ? 'bg-studio-surface-2 text-studio-text-primary border border-studio-border-subtle'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              Command Center
            </Link>
            <Link
              to="/dashboard"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isDashboardActive
                  ? 'bg-studio-accent-emerald/10 text-studio-accent-emerald border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <LayoutDashboard className="w-4 h-4" />
              <span>Dashboard</span>
            </Link>
            <Link
              to="/pipeline"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isPipelineActive
                  ? 'bg-studio-accent-amber/10 text-studio-accent-amber border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <Columns3 className="w-4 h-4" />
              <span>Pipeline</span>
            </Link>
            <Link
              to="/ideas"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isIdeasActive
                  ? 'bg-studio-accent-amber/10 text-studio-accent-amber border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <Lightbulb className="w-4 h-4" />
              <span>Idea Inbox</span>
            </Link>
            <Link
              to="/scripts"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isScriptsActive
                  ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <FileEdit className="w-4 h-4" />
              <span>Scripts</span>
            </Link>
            <Link
              to="/assets"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isAssetsActive
                  ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <FolderOpen className="w-4 h-4" />
              <span>Assets</span>
            </Link>
            <Link
              to="/upload"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isUploadActive
                  ? 'bg-studio-accent-red/10 text-studio-accent-red border border-studio-border-accent'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <UploadCloud className="w-4 h-4" />
              <span>Upload</span>
            </Link>
            <Link
              to="/calendar"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isCalendarActive
                  ? 'bg-studio-accent-emerald/10 text-studio-accent-emerald border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <CalendarDays className="w-4 h-4" />
              <span>Calendar</span>
            </Link>
            <Link
              to="/comments"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isCommentsActive
                  ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Comments</span>
            </Link>
            <Link
              to="/analytics"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isAnalyticsActive
                  ? 'bg-studio-accent-emerald/10 text-studio-accent-emerald border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span>Analytics</span>
            </Link>
            <Link
              to="/ab-tests"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isABTestsActive
                  ? 'bg-studio-accent-amber/10 text-studio-accent-amber border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <FlaskConical className="w-4 h-4" />
              <span>A/B Tests</span>
            </Link>
            <Link
              to="/competitors"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isCompetitorsActive
                  ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <Radar className="w-4 h-4" />
              <span>Competitors</span>
            </Link>
            <Link
              to="/automation/runs"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isAutomationActive
                  ? 'bg-studio-accent-cyan/10 text-studio-accent-cyan border border-studio-border-medium'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <Activity className="w-4 h-4" />
              <span>Run History</span>
            </Link>
            <Link
              to="/docs"
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition-colors ${
                isDocsActive
                  ? 'bg-studio-accent-red/10 text-studio-accent-red border border-studio-border-accent'
                  : 'text-studio-text-secondary hover:text-studio-text-primary'
              }`}
            >
              <BookOpen className="w-4 h-4" />
              <span>Docs</span>
            </Link>
          </nav>
        </div>

        <div className="flex items-center space-x-2 sm:space-x-3">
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
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Search docs...</span>
              <kbd className="hidden md:inline-block px-1.5 py-0.5 text-[10px] font-mono bg-studio-surface-2 rounded border border-studio-border-subtle">
                Ctrl K
              </kbd>
            </button>
          )}

          <Link
            to="/reports"
            aria-label="Reports & Exports"
            title="Reports & Exports"
            className={`p-2 rounded-lg border transition-colors ${
              isReportsActive
                ? 'bg-studio-accent-cyan/15 border-studio-accent-cyan/50 text-studio-accent-cyan'
                : 'bg-studio-surface-1 border-studio-border-subtle hover:border-studio-border-medium text-studio-text-secondary hover:text-studio-text-primary'
            }`}
          >
            <FileDown className="w-4 h-4" />
          </Link>

          <Link
            to="/notifications"
            aria-label="Notifications Center"
            title="Notifications Center"
            className={`p-2 rounded-lg border transition-colors ${
              isNotificationsActive
                ? 'bg-studio-accent-cyan/15 border-studio-accent-cyan/50 text-studio-accent-cyan'
                : 'bg-studio-surface-1 border-studio-border-subtle hover:border-studio-border-medium text-studio-text-secondary hover:text-studio-text-primary'
            }`}
          >
            <Bell className="w-4 h-4" />
          </Link>

          <Link
            to="/settings"
            aria-label="Workspace Settings"
            title="Workspace Settings"
            className={`p-2 rounded-lg border transition-colors ${
              isSettingsActive
                ? 'bg-studio-accent-cyan/15 border-studio-accent-cyan/50 text-studio-accent-cyan'
                : 'bg-studio-surface-1 border-studio-border-subtle hover:border-studio-border-medium text-studio-text-secondary hover:text-studio-text-primary'
            }`}
          >
            <Settings className="w-4 h-4" />
          </Link>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 rounded-lg bg-studio-surface-1 border border-studio-border-subtle hover:border-studio-border-medium text-studio-text-secondary hover:text-studio-text-primary transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {!isDocsActive && (
            <Link
              to="/docs"
              className="md:hidden px-3 py-1.5 rounded-lg bg-studio-surface-1 border border-studio-border-subtle text-xs font-medium text-studio-text-secondary hover:text-studio-text-primary"
            >
              Docs
            </Link>
          )}

          <button
            type="button"
            className="hidden sm:flex px-4 py-2 rounded-lg bg-studio-accent-red hover:bg-studio-accent-red-hover text-white text-sm font-semibold tracking-wide transition-all shadow-glow-red hover:scale-[1.02] active:scale-[0.98] items-center space-x-2"
          >
            <Play className="w-4 h-4 fill-white" />
            <span>New Pipeline</span>
          </button>
        </div>
      </div>
    </header>
  );
};
