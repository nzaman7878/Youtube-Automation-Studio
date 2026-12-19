import fs from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const SYSTEM_CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

const detectedExecutablePath =
  process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'] ||
  SYSTEM_CHROME_PATHS.find((candidate) => fs.existsSync(candidate));

const E2E_PORT = 4173;
const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] ? 1 : 0,
  workers: process.env['CI'] ? 2 : undefined,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: E2E_BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    launchOptions: detectedExecutablePath
      ? { executablePath: detectedExecutablePath }
      : undefined,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: `pnpm exec vite preview --port ${E2E_PORT} --host 127.0.0.1 --strictPort`,
    url: E2E_BASE_URL,
    reuseExistingServer: !process.env['CI'],
    timeout: 60_000,
  },
});
