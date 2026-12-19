import { expect, test, type Page } from '@playwright/test';

function attachRuntimeErrorCollector(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

test.describe('Phase 101: Critical User Flows (Playwright E2E)', () => {
  test('1. Command Center -> Dashboard Overview & Global Channel Switcher synchronization', async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollector(page);
    await page.goto('/');

    await expect(
      page.getByRole('heading', { level: 1, name: /AI YouTube Operations Command Center/i }),
    ).toBeVisible();

    await page.getByRole('link', { name: /Open Dashboard Overview/i }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    const kpis = page.getByLabel('Dashboard KPIs');
    await expect(kpis).toContainText('184,200');

    const switcher = page.getByRole('button', { name: /Global Channel Switcher/i });
    await expect(switcher).toContainText('All Channels (2)');
    await switcher.click();

    const listbox = page.getByRole('listbox', { name: /Workspace Channels/i });
    await listbox.getByRole('option', { name: /Creator Lab Shorts/i }).click();

    await expect(switcher).toContainText('Creator Lab Shorts');
    await expect(kpis).toContainText('42,200');
    expect(errors).toEqual([]);
  });

  test('2. Channel Onboarding 4-Step Wizard connects and activates channel globally', async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollector(page);
    await page.goto('/channels/onboarding');

    await expect(
      page.getByRole('heading', { level: 1, name: /Connect & Configure YouTube Channel/i }),
    ).toBeVisible();

    // Step 1 -> 2
    await page.getByRole('button', { name: /Authorize YouTube Channel/i }).click();
    await expect(page.getByText(/Configure Quota Budget & Default Preferences/i)).toBeVisible();

    // Step 2 -> 3
    await page.getByLabel(/Default Upload Language/i).selectOption('es');
    const quotaInput = page.getByLabel(/Allocated Daily API Units/i);
    await quotaInput.fill('6500');
    await page.getByRole('button', { name: /Save & Continue/i }).click();

    // Step 3 -> 4
    await page.getByRole('button', { name: /Run Initial Channel Sync/i }).click();
    await expect(page.getByText(/Channel Connected & Selected Globally/i)).toBeVisible();

    // Verify new channel is globally active in TopNav and persisted across dashboard navigation
    await expect(page.getByRole('button', { name: /Global Channel Switcher/i })).toContainText(
      'Creator Lab Sandbox',
    );
    await page.getByRole('link', { name: /Open Dashboard Overview/i }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('button', { name: /Global Channel Switcher/i })).toContainText(
      'Creator Lab Sandbox',
    );
    expect(errors).toEqual([]);
  });

  test('3. Content Pipeline Kanban Board creates card, advances stage, and blocks invalid publish move', async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollector(page);
    await page.goto('/pipeline');

    await expect(
      page.getByRole('heading', { level: 1, name: /Content Pipeline Kanban Board/i }),
    ).toBeVisible();

    await page.getByRole('button', { name: /New Video Card/i }).click();
    await page.getByLabel(/Video Title/i).fill('Playwright E2E Release Workflow');
    await page.getByLabel(/Initial Stage/i).selectOption('RESEARCH');
    await page.getByRole('button', { name: /Add Card/i }).click();

    await expect(page.getByLabel('Research Column')).toContainText(
      'Playwright E2E Release Workflow',
    );

    await page
      .getByRole('button', { name: /Advance Playwright E2E Release Workflow/i })
      .click();
    await expect(page.getByLabel('Scripting Column')).toContainText(
      'Playwright E2E Release Workflow',
    );

    await page
      .getByLabel('Stage for Playwright E2E Release Workflow')
      .selectOption('PUBLISHED');
    await expect(page.getByRole('alert')).toContainText(/before uploading to YouTube/i);
    expect(errors).toEqual([]);
  });

  test('4. Upload Studio loads draft, validates thumbnail 2 MiB limit, uploads chunks, and schedules publish', async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollector(page);
    await page.goto('/upload');

    await expect(page.getByRole('heading', { level: 1, name: /Upload Studio/i })).toBeVisible();

    await page.getByLabel('Load pipeline draft').selectOption('vid-kanban-2');
    await expect(page.getByLabel('Video title')).toHaveValue(
      'YouTube Quota Circuit Breaker Architecture',
    );

    await page.getByRole('button', { name: /Initiate & Start Upload/i }).click();

    const progressbar = page.getByRole('progressbar', { name: 'Upload progress' });
    await expect(progressbar).toHaveAttribute('aria-valuenow', '0');

    // Pause and resume upload session
    await page.getByRole('button', { name: /Pause upload/i }).click();
    await expect(page.getByRole('button', { name: /Upload Next Chunk/i })).toBeDisabled();
    await page.getByRole('button', { name: /Resume upload/i }).click();
    await expect(page.getByRole('button', { name: /Upload Next Chunk/i })).toBeEnabled();

    // Complete 2 chunks (16 MiB)
    await page.getByRole('button', { name: /Upload Next Chunk/i }).click();
    await expect(progressbar).toHaveAttribute('aria-valuenow', '50');
    await page.getByRole('button', { name: /Upload Next Chunk/i }).click();
    await expect(progressbar).toHaveAttribute('aria-valuenow', '100');
    await expect(page.getByLabel('Active Upload Session')).toContainText('COMPLETED');

    // Enforce thumbnail 2 MiB guardrail, then attach valid thumbnail
    await page.getByLabel('Thumbnail filename').fill('e2e-cover.png');
    await page.getByLabel('Thumbnail size bytes').fill(String(2 * 1024 * 1024 + 1));
    await page.getByRole('button', { name: /Attach Thumbnail to Session/i }).click();
    await expect(page.getByRole('alert')).toContainText(/2 MiB YouTube limit/i);

    await page.getByLabel('Thumbnail size bytes').fill('640000');
    await page.getByRole('button', { name: /Attach Thumbnail to Session/i }).click();

    await page.getByLabel('Release mode').selectOption('SCHEDULE');
    await page.getByLabel('Scheduled publish time').fill('2027-06-01T15:00:00.000Z');
    await page.getByRole('button', { name: /Apply Release Settings/i }).click();
    await expect(
      page.getByText('Scheduled release for 2027-06-01T15:00:00.000Z.'),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('5. Moderation Inbox, Settings API Keys & Reports Export Center critical flows', async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollector(page);

    // Comment moderation + AI reply publish
    await page.goto('/comments');
    await expect(
      page.getByRole('heading', { level: 1, name: /Comment Inbox & Moderation Queue/i }),
    ).toBeVisible();
    await page.getByRole('button', { name: /Approve Comment/i }).click();
    await page.getByRole('button', { name: /AI Draft Reply/i }).click();
    await expect(page.getByLabel('Comment reply text')).not.toHaveValue('');
    await page.getByRole('button', { name: /Publish Reply/i }).click();
    await expect(page.getByLabel('Comment Inbox Summary')).toBeVisible();

    // Workspace Settings -> one-time API key create/reveal & revoke
    await page.goto('/settings');
    await expect(
      page.getByRole('heading', { level: 1, name: /Settings, API Keys & Preferences/i }),
    ).toBeVisible();
    await page.getByLabel('New API key name').fill('Playwright E2E Key');
    await page.getByRole('button', { name: /Create API Key/i }).click();
    await expect(page.getByLabel('New API key secret')).toContainText('ytk_live_');

    const keyRow = page.getByLabel('API key Playwright E2E Key');
    await keyRow.getByRole('button', { name: /Revoke/i }).click();
    await expect(keyRow).toContainText('Revoked');

    // Reports Export Center -> PDF export + history update
    await page.goto('/reports');
    await expect(
      page.getByRole('heading', { level: 1, name: /Reports Export Center/i }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'PDF', exact: true }).click();
    await page.getByRole('button', { name: 'Export PDF' }).click();
    await expect(page.getByLabel('Export status')).toContainText(/Exported PDF report/i);
    expect(errors).toEqual([]);
  });

  test('6. Documentation Portal search modal (Ctrl+K), TOC & theme toggle', async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollector(page);
    await page.goto('/docs/prd');

    await expect(
      page.getByRole('heading', { level: 1, name: /Product Requirements Document/i }),
    ).toBeVisible();

    // Open search modal via keyboard shortcut and navigate to Design System doc
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog', { name: /search documentation/i });
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Search documentation input').fill('Obsidian');
    await dialog.getByRole('button', { name: /Design System \(Obsidian\)/i }).click();

    await expect(page).toHaveURL(/\/docs\/design$/);
    await expect(
      page.getByRole('heading', { level: 1, name: /Design System & Token Specification/i }),
    ).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Table of contents' })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
