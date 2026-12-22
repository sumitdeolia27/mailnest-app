import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test';
import { StandInGoogle } from '../support/stand-in-google';

const shots = process.env['MAILNEST_SHOTS'];
/** Saves a screenshot when MAILNEST_SHOTS names a folder. It waits for animations to end, unless the moment is the point. */
export const shot = async (page: Page, name: string, { settle = true } = {}) => {
  if (!shots) return;
  if (settle) await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await page.screenshot({ path: join(shots, `${name}.png`) });
};

interface Fixtures {
  /** A data folder of its own, so no test can see another test's sign-in or the real app's. */
  profile: string;
  google: StandInGoogle;
  app: ElectronApplication;
  page: Page;
  /** Console messages a test causes on purpose. */
  expected: RegExp | null;
}

/** Starts the app cut off from the desktop: no test may open the real browser or a real file picker. */
export async function launch(profile: string, google: StandInGoogle): Promise<ElectronApplication> {
  const app = await _electron.launch({
    args: ['apps/desktop', `--user-data-dir=${profile}`],
    env: { ...process.env as Record<string, string>, MAILNEST_STAND_IN_GOOGLE: google.url },
  });
  await app.evaluate(({ dialog, shell }) => {
    const opened: string[] = (globalThis as unknown as { opened: string[] }).opened = [];
    shell.openExternal = async (url) => { opened.push(url); };
    dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
  });
  return app;
}

/** Addresses the app asked the browser to open. */
export const openedPages = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);

export const test = base.extend<Fixtures>({
  profile: async ({}, use) => {
    const profile = mkdtempSync(join(tmpdir(), 'mailnest-e2e-'));
    await use(profile);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },
  google: async ({}, use) => {
    const google = await new StandInGoogle().start();
    await use(google);
    expect(google.requests.filter(({ method, path }) => path.startsWith('/gmail') && method !== 'GET')).toEqual([]);
    await google.stop();
  },
  app: async ({ profile, google }, use) => {
    const app = await launch(profile, google);
    await use(app);
    await app.close();
  },
  expected: [null, { option: true }],
  page: async ({ app, expected }, use) => {
    const page = await app.firstWindow();
    const problems: string[] = [];
    page.on('console', (entry) => { if (entry.type() === 'error' || entry.type() === 'warning') problems.push(entry.text()); });
    page.on('pageerror', (error) => problems.push(error.message));
    await use(page);
    expect(problems.filter((problem) => !expected?.test(problem))).toEqual([]);
  },
});

export const enterDemo = (page: Page) => page.getByRole('button', { name: 'Explore demo' }).click();
export const groupRow = (page: Page, name: string) => page.locator('.nest .row-main', { hasText: name }).first();
export const nested = (page: Page, name: string) => page.getByRole('list', { name: `Messages in ${name}` }).locator('.row-main');
export const resize = (app: ElectronApplication, width: number, height: number) =>
  app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size[0]!, size[1]!), [width, height]);

export { expect };
