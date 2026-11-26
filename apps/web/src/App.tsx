import React from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { StudioHomePage } from './pages/StudioHomePage';
import { DocsPage } from './pages/DocsPage';

export const AppRoutes: React.FC = () => {
  return (
    <Routes>
      <Route path="/" element={<StudioHomePage />} />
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
