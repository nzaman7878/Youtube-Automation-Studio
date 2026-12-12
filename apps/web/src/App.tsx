import React from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { StudioHomePage } from './pages/StudioHomePage';
import { DocsPage } from './pages/DocsPage';
import { AutomationRunsPage } from './pages/AutomationRunsPage';
import { DashboardOverviewPage } from './pages/DashboardOverviewPage';
import { ChannelOnboardingWizardPage } from './pages/ChannelOnboardingWizardPage';
import { PipelineBoardPage } from './pages/PipelineBoardPage';
import { IdeaInboxPage } from './pages/IdeaInboxPage';
import { ScriptEditorPage } from './pages/ScriptEditorPage';
import { AssetManagerPage } from './pages/AssetManagerPage';
import { UploadStudioPage } from './pages/UploadStudioPage';
import { CalendarPage } from './pages/CalendarPage';
import { CommentsInboxPage } from './pages/CommentsInboxPage';
import { ChannelAnalyticsPage } from './pages/ChannelAnalyticsPage';
import { VideoAnalyticsPage } from './pages/VideoAnalyticsPage';
import { ABTestingPage } from './pages/ABTestingPage';
import { CompetitorTrackerPage } from './pages/CompetitorTrackerPage';
import { NotificationsCenterPage } from './pages/NotificationsCenterPage';
import { SettingsPage } from './pages/SettingsPage';
import { ReportsPage } from './pages/ReportsPage';
import { DesignSystemPage } from './pages/DesignSystemPage';

export const AppRoutes: React.FC = () => {
  return (
    <Routes>
      <Route path="/" element={<StudioHomePage />} />
      <Route path="/dashboard" element={<DashboardOverviewPage />} />
      <Route path="/pipeline" element={<PipelineBoardPage />} />
      <Route path="/ideas" element={<IdeaInboxPage />} />
      <Route path="/scripts" element={<ScriptEditorPage />} />
      <Route path="/assets" element={<AssetManagerPage />} />
      <Route path="/upload" element={<UploadStudioPage />} />
      <Route path="/calendar" element={<CalendarPage />} />
      <Route path="/comments" element={<CommentsInboxPage />} />
      <Route path="/analytics" element={<ChannelAnalyticsPage />} />
      <Route path="/analytics/videos" element={<VideoAnalyticsPage />} />
      <Route path="/analytics/videos/:videoId" element={<VideoAnalyticsPage />} />
      <Route path="/ab-tests" element={<ABTestingPage />} />
      <Route path="/competitors" element={<CompetitorTrackerPage />} />
      <Route path="/notifications" element={<NotificationsCenterPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/reports" element={<ReportsPage />} />
      <Route path="/design-system" element={<DesignSystemPage />} />
      <Route path="/channels/onboarding" element={<ChannelOnboardingWizardPage />} />
      <Route path="/automation/runs" element={<AutomationRunsPage />} />
      <Route path="/docs" element={<DocsPage />} />
      <Route path="/docs/:slug" element={<DocsPage />} />
    </Routes>
  );
};

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
};

export default App;
