import type { ElectronApplication, Page } from '@playwright/test';
import { enterDemo, expect, groupRow, launch, nested, resize, shot, test } from './fixtures';

test('welcome is honest about Gmail and the window is locked down', async ({ app, page }) => {
  await expect(page.getByRole('button', { name: 'Connect Gmail' })).toBeFocused();
  await shot(page, '01-welcome');
  expect(page.url()).toBe('app://mailnest/index.html');
  const exposed = await page.evaluate(() => ({
    node: typeof (globalThis as Record<string, unknown>)['process'] + typeof (globalThis as Record<string, unknown>)['require'],
    api: Object.keys((globalThis as unknown as { mailnest: object }).mailnest).length,
  }));
  expect(exposed).toEqual({ node: 'undefinedundefined', api: 27 });
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> };
    const { sandbox, contextIsolation, nodeIntegration } = contents.getLastWebPreferences();
    return { sandbox, contextIsolation, nodeIntegration };
  });
  expect(prefs).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false });
  await page.evaluate(() => { window.open('https://blocked.example'); location.href = 'https://blocked.example'; });
  expect(page.url()).toBe('app://mailnest/index.html');
  expect(app.windows()).toHaveLength(1);
});

test('groups expand in place, open in the reader and return to the same row', async ({ page }) => {
  await enterDemo(page);
  const valorant = groupRow(page, 'Valorant');
  await expect(valorant).toHaveAttribute('aria-expanded', 'false');
  await shot(page, '02-inbox');
  await valorant.click();
  await expect(nested(page, 'Valorant').locator('.subject')).toHaveText(['Verification notification', 'New account sign-in', 'Payment receipt']);
  await expect(nested(page, 'Valorant').locator('time')).toHaveText([/^21 Dec, /, /^20 Dec, /, /^18 Dec, /]);
  await shot(page, '03-expanded');
  await nested(page, 'Valorant').nth(1).click();
  await expect(page.getByRole('heading', { name: 'New account sign-in' })).toBeFocused();
  await expect(page.locator('.address')).toHaveText('account@valorant.example');
  await expect(page.locator('.envelope time')).toContainText('20 Dec 2026');
  await shot(page, '04-reader');
  await page.getByRole('button', { name: 'Next message' }).click();
  await expect(page.getByRole('heading', { name: 'Payment receipt' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(nested(page, 'Valorant').nth(2)).toBeFocused();
  await page.getByRole('button', { name: 'Individual' }).click();
  await expect(page.locator('.nest')).toHaveCount(0);
  await expect(page.locator('.row')).toHaveCount(12);
  await shot(page, '05-individual');
});

test('sidebar views open the right mail', async ({ page }) => {
  await enterDemo(page);
  const nav = page.getByRole('navigation', { name: 'Mail' });
  const open = (name: string) => nav.getByRole('button', { name, exact: true }).click();
  const subjects = page.locator('.row .subject');
  await open('Starred');
  await expect(subjects).toHaveText(['Two books are due on 22 December', 'Weekend trek plan']);
  await open('Sent');
  await expect(page.locator('.row .sender')).toHaveText(['To: office', 'To: nila.rao']);
  await nav.getByRole('button', { name: /^Drafts/ }).click();
  await expect(page.locator('.row .draft')).toHaveText(['Draft']);
  await open('Purchases');
  await expect(page.locator('.row .sender').first()).toContainText('Zepto');
  await expect(nav.getByRole('button', { name: 'Spam' })).toHaveCount(0);
  await open('More');
  await open('Spam');
  await expect(subjects).toHaveText(['Your parcel is on hold']);
  await shot(page, '11-more-views');
});

test('works from the keyboard alone', async ({ page }) => {
  await enterDemo(page);
  await groupRow(page, 'Valorant').focus();
  await page.keyboard.press('Enter');
  await expect(nested(page, 'Valorant')).toHaveCount(3);
  await page.keyboard.press('ArrowDown');
  await expect(nested(page, 'Valorant').first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await expect(nested(page, 'Valorant')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(page.getByLabel('Search mail and groups')).toBeFocused();
});

test('search covers groups, senders and the options panel', async ({ page }) => {
  await enterDemo(page);
  const box = page.getByLabel('Search mail and groups');
  await box.fill('zepto');
  await expect(page.getByText('2 results in All mail')).toBeVisible();
  await box.fill('nothing like this');
  await expect(page.getByRole('heading', { name: 'No messages match' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(groupRow(page, 'Valorant')).toBeVisible();
  await page.getByRole('button', { name: 'Show search options' }).click();
  await shot(page, '06-search-panel');
  await page.getByRole('checkbox', { name: 'Has attachment' }).check();
  await page.getByLabel('of this date').fill('2026-12-16');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.locator('.row .subject')).toHaveText(['Weekend trek plan']);
  await page.getByRole('button', { name: 'Clear search' }).click();
  await page.getByRole('button', { name: 'Show search options' }).click();
  await page.getByLabel('Size amount').fill('1');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.locator('.row .subject')).toHaveText(['Project slides for the review']);
});

test('creates a group with a preview and corrects a message', async ({ page }) => {
  await enterDemo(page);
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await page.getByLabel('Name').fill('University');
  await page.getByLabel('Senders').fill('university.example');
  await expect(page.getByRole('heading', { name: '2 messages will join this group' })).toBeVisible();
  await shot(page, '07-new-group');
  await page.getByRole('button', { name: 'Create group', exact: true }).click();
  await expect(page.getByText('University created')).toBeVisible();
  await expect(nested(page, 'University')).toHaveCount(2);

  await page.getByLabel('Select Your refund request was received from Zepto Support').check();
  await page.getByRole('button', { name: 'Add to group', exact: true }).click();
  await shot(page, '08-add-to-group');
  await page.locator('.menu').getByRole('button', { name: 'Zepto' }).click();
  await expect(page.getByText('1 message added to Zepto')).toBeVisible();
  await groupRow(page, 'Zepto').click();
  await expect(nested(page, 'Zepto')).toHaveCount(2);

  await page.getByLabel('Select Your refund request was received from Zepto Support').check();
  await page.getByRole('button', { name: 'Remove from group', exact: true }).click();
  await expect(nested(page, 'Zepto')).toHaveCount(1);
});

test('renames and deletes a group from its own view', async ({ page }) => {
  await enterDemo(page);
  const nav = page.getByRole('navigation', { name: 'Mail' });
  const dialog = page.getByRole('dialog');
  await nav.locator('.nav-item', { hasText: 'Zepto' }).click();
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  const name = dialog.getByLabel('Name');
  await expect(name).toHaveValue('Zepto');
  await name.fill('valorant');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('A group named “valorant” already exists.');
  await name.fill('Groceries');
  await shot(page, '10-rename-group');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByText('Renamed to Groceries')).toBeVisible();
  await expect(nav.locator('.nav-item', { hasText: 'Groceries' })).toBeVisible();
  await expect(nav.locator('.nav-item', { hasText: 'Zepto' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Delete group', exact: true }).click();
  await expect(dialog.getByRole('heading')).toHaveText('Delete Groceries?');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await shot(page, '11-delete-group');
  await dialog.getByRole('button', { name: 'Delete group' }).click();
  await expect(page.getByText('Groceries deleted')).toBeVisible();
  await expect(nav.locator('.nav-item', { hasText: 'Groceries' })).toHaveCount(0);
  await expect(nav.getByRole('button', { name: 'Inbox' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.app')).toContainText('Your refund request was received');
});

test('refresh adds sample mail once and settings can leave the demo', async ({ page }) => {
  await enterDemo(page);
  const refresh = page.getByRole('button', { name: 'Check for new demo mail' });
  await refresh.click();
  await expect(groupRow(page, 'Valorant').locator('.count')).toContainText('4');
  await refresh.click();
  await expect(groupRow(page, 'Zepto').locator('.count')).toContainText('2');
  await refresh.click();
  await expect(page.getByText('No new demo mail')).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Comfortable').check();
  await shot(page, '09-settings');
  await page.getByRole('button', { name: 'Back to mail' }).click();
  expect((await page.locator('.row').first().boundingBox())!.height).toBeGreaterThan(40);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Leave demo' }).click();
  await expect(page.getByRole('button', { name: 'Explore demo' })).toBeVisible();
});

test('the sidebar drags wider or folds, and groups can be found by name', async ({ app, page }) => {
  await resize(app, 1280, 800);
  await enterDemo(page);
  const nav = page.getByRole('navigation', { name: 'Mail' });
  const sidebar = page.locator('.sidebar');
  const edge = page.getByRole('separator', { name: 'Resize sidebar' });
  const shown = () => sidebar.evaluate((element) => Math.round(element.getBoundingClientRect().width));
  const drag = async (by: number) => {
    const box = (await edge.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + by, y, { steps: 6 });
    await page.mouse.up();
  };

  const before = await shown();
  await drag(90);
  await expect.poll(shown).toBeGreaterThan(before + 70);
  await expect(edge).not.toHaveAttribute('aria-valuenow', '216');
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  await shot(page, '12-wide-sidebar');

  await drag(-400);
  await expect(page.locator('.app')).toHaveAttribute('data-collapsed');
  await shot(page, '12b-folded-sidebar');
  await drag(150);
  await expect(page.locator('.app')).not.toHaveAttribute('data-collapsed');

  await edge.focus();
  await page.keyboard.press('Home');
  await expect(edge).toHaveAttribute('aria-valuenow', '168');
  await page.keyboard.press('End');
  await expect(edge).toHaveAttribute('aria-valuenow', '420');
  await edge.dblclick();
  await expect(edge).toHaveAttribute('aria-valuenow', '216');

  const names = nav.locator('li .folder + .label');
  const all = await names.count();
  expect(all).toBeGreaterThan(1);
  const colours = await nav.locator('li .folder').evaluateAll((icons) => new Set(icons.map((icon) => getComputedStyle(icon).color)).size);
  expect(colours).toBe(1);

  await nav.getByRole('button', { name: 'Search groups' }).click();
  const find = nav.getByRole('searchbox', { name: 'Search groups by name' });
  await expect(find).toBeFocused();
  await find.fill('valo');
  await expect(names).toHaveText(['Valorant']);
  await expect(nav.getByRole('button', { name: 'Not in a group' })).toHaveCount(0);
  await shot(page, '13-group-search');
  await find.fill('nothing like this');
  await expect(nav.getByRole('status')).toHaveText('No group named “nothing like this”');
  await page.keyboard.press('Escape');
  await expect(find).toHaveCount(0);
  await expect(names).toHaveCount(all);
});

test('blur private details hides senders, subjects and message text but not group names', async ({ page }) => {
  await enterDemo(page);
  const hidden = (selector: string) => page.locator(selector).first().evaluate((element) => {
    const style = getComputedStyle(element);
    return style.filter.includes('blur') && style.getPropertyValue('-webkit-text-security') === 'disc';
  });

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('checkbox', { name: 'Blur private details' }).check();
  await page.getByRole('button', { name: 'Back to mail' }).click();
  await groupRow(page, 'Valorant').click();
  await shot(page, '14-blurred-inbox');

  expect(await hidden('.row .subject')).toBe(true);
  expect(await hidden('.row .snippet .private')).toBe(true);
  expect(await hidden('.nest-items .sender .clip')).toBe(true);
  expect(await hidden('.nest > .row .sender .clip')).toBe(false);
  await expect(page.locator('.nest-items .sender .clip').first()).not.toHaveAttribute('title');

  await nested(page, 'Valorant').nth(1).click();
  await expect(page.getByRole('heading', { name: 'New account sign-in' })).toBeFocused();
  expect(await hidden('.message h1 .private')).toBe(true);
  expect(await hidden('.address')).toBe(true);
  expect(await hidden('.body-text .private')).toBe(true);
  expect(await hidden('.group-tag')).toBe(false);
  await shot(page, '15-blurred-reader');

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('checkbox', { name: 'Blur private details' }).uncheck();
  await page.getByRole('button', { name: 'Back to mail' }).click();
  expect(await hidden('.row .subject')).toBe(false);
});

test('the look can be light, dark or follow Windows, and is remembered after a restart', async ({ app, page, profile, google }) => {
  const dark = (on: Page) => on.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const source = (on: ElectronApplication) => on.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  const choice = (name: string) => page.getByRole('radio', { name, exact: true });
  // Playwright pins the page to light unless told otherwise; the app itself must decide here.
  await page.emulateMedia({ colorScheme: null });

  await enterDemo(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(choice('System default')).toBeChecked();
  expect(await source(app)).toBe('system');

  await choice('Dark').check();
  await expect.poll(() => dark(page)).toBe(true);
  expect(await source(app)).toBe('dark');
  await expect.poll(() => page.locator('.brand-mark').evaluate((image: HTMLImageElement) => image.currentSrc)).toContain('/mark-dark');
  const darkBackground = await background();
  await shot(page, '16-theme-dark-settings');

  await choice('Light').check();
  await expect.poll(() => dark(page)).toBe(false);
  expect(await source(app)).toBe('light');
  expect(await background()).not.toBe(darkBackground);
  await expect(choice('Light')).toBeChecked();

  await choice('Dark').check();
  await expect.poll(() => dark(page)).toBe(true);
  await app.close();

  const again = await launch(profile, google);
  try {
    expect(await source(again)).toBe('dark');
    const window = await again.firstWindow();
    await window.emulateMedia({ colorScheme: null });
    expect(await dark(window)).toBe(true);
    expect(await again.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor())).toBe('#13151C');
    await window.getByRole('button', { name: 'Explore demo' }).click();
    await window.getByRole('button', { name: 'Settings' }).click();
    await expect(window.getByRole('radio', { name: 'Dark', exact: true })).toBeChecked();
  } finally {
    await again.close();
  }
});

test('fits smaller windows without sideways scrolling', async ({ app, page }) => {
  await enterDemo(page);
  await groupRow(page, 'Valorant').click();
  for (const [width, height] of [[1024, 768], [720, 520], [1912, 906]] as const) {
    await resize(app, width, height);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(width);
    const overflow = await page.evaluate(() => [document.documentElement, document.querySelector('.scroll')!].some((element) => element.scrollWidth > element.clientWidth));
    expect(overflow, `${width}px`).toBe(false);
    await shot(page, `10-width-${width}`);
  }
});
