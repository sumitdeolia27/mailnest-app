import type { ElectronApplication, Page } from '@playwright/test';
import type { ListRow, MailItem, MailListing, Result } from '../../apps/desktop/src/shared/api';
import { VIEW_KINDS } from '../../packages/core/src/index';
import { enterDemo, expect, groupRow, nested, test } from './fixtures';

const mail = (id: string, extra: Partial<MailItem> = {}): MailItem => ({
  id, threadId: id, from: { name: `Sender ${id}`, address: `${id}@a.example` }, to: ['you@mailbox.example'], subject: `Subject ${id}`,
  headerDate: null, internalDateMs: Date.now() - 1000, snippet: 'Text', unread: false, starred: false, inInbox: true, labels: [],
  hasAttachments: false, sizeBytes: 10, groupId: null, groupName: null, source: 'unassigned', reason: 'No group rule matches this sender', ...extra,
});
const single = (item: MailItem): ListRow => ({ type: 'single', key: `m:${item.id}`, item });
const listing = (rows: ListRow[]): Result<MailListing> => ({
  ok: true,
  data: {
    rows, messageCount: rows.length, rowCount: rows.length, page: 0, pageSize: 50, groups: [], views: [...VIEW_KINDS], hasOlder: false, syncedCount: rows.length, lastCheckedMs: null,
    counts: Object.fromEntries(VIEW_KINDS.map((kind) => [kind, 0])) as MailListing['counts'],
  },
});

/** Replaces one main-process answer, to reach states the demo mailbox never produces. */
const answer = (app: ElectronApplication, channel: string, result: unknown) =>
  app.evaluate(({ ipcMain }, given) => {
    ipcMain.removeHandler(given.channel);
    ipcMain.handle(given.channel, () => given.result);
  }, { channel, result });

/** Replaces the list answer with these rows, sent a page at a time like the real one. */
const answerList = (app: ElectronApplication, rows: ListRow[]) =>
  app.evaluate(({ ipcMain }, given) => {
    ipcMain.removeHandler('mail.list');
    ipcMain.handle('mail.list', (_event, request: { page?: number }) => {
      const pageCount = Math.max(1, Math.ceil(given.rows.length / 50));
      const page = Math.min(request?.page ?? 0, pageCount - 1);
      return { ok: true, data: { ...given.data, rows: given.rows.slice(page * 50, (page + 1) * 50), page } };
    });
  }, { rows, data: (listing(rows) as { data: MailListing }).data });

const scrollTop = (page: Page) => page.locator('.scroll').evaluate((element) => element.scrollTop);
const nav = (page: Page) => page.getByRole('navigation', { name: 'Mail' });
const box = (page: Page) => page.getByLabel('Search mail and groups');

test('pages through a long list from the top each time', async ({ app, page }) => {
  await answerList(app, Array.from({ length: 120 }, (_, index) => single(mail(`m${index}`))));
  await enterDemo(page);
  await expect(page.locator('.range')).toHaveText('1–50 of 120');
  await expect(page.getByRole('button', { name: 'Newer messages' })).toBeDisabled();
  await page.locator('.scroll').evaluate((element) => element.scrollTo(0, 9999));
  await page.getByRole('button', { name: 'Older messages' }).click();
  await expect(page.locator('.range')).toHaveText('51–100 of 120');
  expect(await scrollTop(page)).toBe(0);
  await page.getByRole('button', { name: 'Older messages' }).click();
  await expect(page.locator('.range')).toHaveText('101–120 of 120');
  await expect(page.getByRole('button', { name: 'Older messages' })).toBeDisabled();
  await page.getByLabel('Select all messages in this list').check();
  await expect(page.locator('.selection')).toHaveText('20 selected');
});

test('starts at the top after changing view, and keeps its place after reading', async ({ app, page }) => {
  await answer(app, 'mail.list', listing(Array.from({ length: 50 }, (_, index) => single(mail(`m${index}`)))));
  await answer(app, 'mail.get', { ok: true, data: { item: mail('m40'), bodyText: 'Hi', attachments: [] } });
  await enterDemo(page);
  await page.locator('[data-key="m:m40"]').click();
  await expect(page.getByRole('heading', { name: 'Subject m40' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-key="m:m40"]')).toBeFocused();
  expect(await scrollTop(page)).toBeGreaterThan(100);
  await nav(page).getByRole('button', { name: 'Starred' }).click();
  await expect.poll(() => scrollTop(page)).toBe(0);
});

test('explains a failed list and recovers', async ({ app, page }) => {
  await app.evaluate(({ ipcMain }) => {
    const counted = globalThis as { listCalls?: number };
    counted.listCalls = 0;
    ipcMain.removeHandler('mail.list');
    ipcMain.handle('mail.list', () => {
      counted.listCalls! += 1;
      return { ok: false, error: { code: 'internal', message: 'Something went wrong inside MailNest. Try again.' } };
    });
  });
  await enterDemo(page);
  await expect(page.getByRole('heading', { name: 'The list couldn’t load' })).toBeVisible();
  // Waits until the screen stops asking on its own, so only the button can bring the list back.
  const calls = () => app.evaluate(() => (globalThis as { listCalls?: number }).listCalls ?? 0);
  await expect.poll(async () => { const before = await calls(); await page.waitForTimeout(300); return (await calls()) === before; }).toBe(true);
  await answer(app, 'mail.list', listing([single(mail('back'))]));
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Subject back')).toBeVisible();
});

test('never shows technical errors', async ({ app, page }) => {
  await enterDemo(page);
  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('mail.get'));
  await groupRow(page, 'Zepto').click();
  await nested(page, 'Zepto').first().click();
  await expect(page.getByRole('alert')).toContainText('couldn’t be opened');
  await expect(page.getByRole('alert')).not.toContainText(/invoking|handler|mail\.get/i);
});

test('a slow old answer never replaces a newer one', async ({ app, page }) => {
  await enterDemo(page);
  await app.evaluate(({ ipcMain }, given) => {
    ipcMain.removeHandler('mail.list');
    ipcMain.handle('mail.list', async (_event, request: { view: { kind: string } }) => {
      if (request.view.kind === 'starred') await new Promise((done) => setTimeout(done, 700));
      return request.view.kind === 'starred' ? given.slow : given.fast;
    });
  }, { slow: listing([single(mail('slow'))]), fast: listing([single(mail('fast'))]) });
  await nav(page).getByRole('button', { name: 'Starred' }).click();
  await nav(page).getByRole('button', { name: 'Sent' }).click();
  await expect(page.getByText('Subject fast')).toBeVisible();
  await page.waitForTimeout(900);
  await expect(page.getByText('Subject slow')).toHaveCount(0);
});

test('leaving a search half-typed does not pull you back', async ({ page }) => {
  await enterDemo(page);
  await box(page).fill('zepto');
  await nav(page).getByRole('button', { name: 'Sent' }).click();
  await page.waitForTimeout(400);
  await expect(nav(page).getByRole('button', { name: 'Sent' })).toHaveAttribute('aria-current', 'page');
  await expect(box(page)).toHaveValue('');
});

test('shows hostile and awkward mail as plain text', async ({ app, page }) => {
  const nasty = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>';
  const items = [
    mail('html', { subject: nasty, from: { name: nasty, address: 'a@a.example' }, snippet: nasty }),
    mail('long', { subject: 'W'.repeat(900), from: { name: 'N'.repeat(300), address: `${'l'.repeat(60)}@a.example` } }),
    mail('empty', { subject: '  ', from: { name: null, address: null }, snippet: '' }),
    mail('emoji', { subject: 'परीक्षा की तारीख 🎓', from: { name: '👩‍🎓 आशा', address: 'asha@a.example' } }),
  ];
  await answer(app, 'mail.list', listing(items.map(single)));
  await enterDemo(page);
  await expect(page.locator('.row')).toHaveCount(4);
  await expect(page.getByText('(no subject)')).toBeVisible();
  await expect(page.getByText('Unknown sender')).toBeVisible();
  for (const item of items) {
    await answer(app, 'mail.get', { ok: true, data: { item, bodyText: `${nasty}\n${'x'.repeat(2000)}`, attachments: [] } });
    await page.locator(`[data-key="m:${item.id}"]`).click();
    await expect(page.locator('.body-text')).toContainText('<script>');
    expect(await page.evaluate(() => [...document.querySelectorAll('.message, .app')].some((element) => element.scrollWidth > element.clientWidth + 1))).toBe(false);
    if (item.id === 'emoji') await expect(page.locator('.tile')).toHaveText('👩‍🎓');
    await page.keyboard.press('Escape');
  }
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
  // Only MailNest's own logo is an image; nothing in the mail becomes one.
  await expect(page.locator('.app img:not(.brand-mark, .brand-name), .app script')).toHaveCount(0);
  await expect(page.locator('.app img')).toHaveCount(2);
});

test('nested mail from another year shows the year', async ({ app, page }) => {
  const items = [mail('new'), mail('old', { internalDateMs: new Date(2024, 10, 2, 10, 15).getTime() })];
  await answer(app, 'mail.list', listing([{ type: 'group', key: 'g:g', groupId: 'g', name: 'Club', items, unread: 0, count: items.length }]));
  await enterDemo(page);
  await groupRow(page, 'Club').click();
  await expect(nested(page, 'Club').last().locator('time')).toContainText('2024');
});

test('spam and binned mail cannot be put in a group', async ({ page }) => {
  await enterDemo(page);
  await nav(page).getByRole('button', { name: 'More' }).click();
  for (const name of ['Spam', 'Bin']) {
    await nav(page).getByRole('button', { name, exact: true }).click();
    // Waits for this view's list, which replaces the one shown before.
    await expect(page.locator('.mail-list input[type=checkbox]')).toHaveCount(1);
    await page.locator('.mail-list input[type=checkbox]').check();
    await expect(page.locator('.selection')).toHaveText('1 selected');
    await expect(page.getByRole('button', { name: 'Add to group', exact: true })).toHaveCount(0);
    await page.locator('.mail-list .row-main').click();
    await expect(page.locator('.message')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add to group', exact: true })).toHaveCount(0);
  }
});

test('a group made from sent mail does not match everything you send', async ({ page }) => {
  await enterDemo(page);
  await nav(page).getByRole('button', { name: 'Sent' }).click();
  await page.locator('.mail-list input[type=checkbox]').first().check();
  await page.getByRole('button', { name: 'Add to group', exact: true }).click();
  await page.locator('.menu').getByRole('button', { name: 'New group' }).click();
  await expect(page.getByLabel('Senders')).toHaveValue('');
  await expect(page.getByRole('heading', { name: '1 message will join this group' })).toBeVisible();
});

test('the group form explains limits and keeps commas in phrases', async ({ page }) => {
  await enterDemo(page);
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await page.getByLabel('Name').fill('Many');
  await page.getByLabel('Senders').fill(Array.from({ length: 51 }, (_, index) => `d${index}.example`).join('\n'));
  await expect(page.getByText('up to 50 senders')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create group', exact: true })).toBeDisabled();
  await page.getByLabel('Senders').fill('zepto.example');
  await page.getByLabel(/Subject must contain/).fill('Order, received');
  await expect(page.getByRole('heading', { name: 'No synced messages match yet' })).toBeVisible();
  await page.getByLabel(/Subject must contain/).fill('order received');
  await expect(page.getByRole('heading', { name: '1 message will join this group' })).toBeVisible();
  await page.getByLabel('Name').fill('  ZEPTO ');
  await expect(page.getByText('A group with this name already exists.')).toBeVisible();
});

test('Escape closes one layer at a time', async ({ page }) => {
  await enterDemo(page);
  await page.locator('[data-key="m:m2"]').click();
  await expect(page.locator('.message')).toBeVisible();
  await page.getByRole('button', { name: 'Add to group', exact: true }).click();
  await expect(page.locator('.menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toBeHidden();
  await expect(page.locator('.message')).toBeVisible();
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.locator('.message')).toBeVisible();
  await page.getByRole('button', { name: 'Show search options' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('form', { name: 'Search options' })).toBeHidden();
  await expect(page.locator('.message')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.message')).toBeHidden();
});

test('keyboard focus is never lost after a change', async ({ page }) => {
  await enterDemo(page);
  const focused = () => page.evaluate(() => document.activeElement?.tagName);
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await page.getByLabel('Name').fill('Uni');
  await page.getByLabel('Senders').fill('university.example');
  await page.getByRole('button', { name: 'Create group', exact: true }).click();
  await expect(nested(page, 'Uni')).toHaveCount(2);
  expect(await focused()).not.toBe('BODY');
  await page.getByLabel(/^Select Your refund request/).check();
  await page.getByRole('button', { name: 'Add to group', exact: true }).click();
  await page.locator('.menu').getByRole('button', { name: 'Zepto' }).click();
  await expect(page.getByText('1 message added to Zepto')).toBeVisible();
  await expect.poll(focused).not.toBe('BODY');
});

test('search options remember what they are filtering by', async ({ page }) => {
  await enterDemo(page);
  const options = page.getByRole('button', { name: 'Show search options' });
  await options.click();
  await page.getByLabel('of this date').fill('2026-12-16');
  await page.getByLabel('Size amount').fill('100');
  await page.getByLabel('Size unit').selectOption({ label: 'KB' });
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText('1 result in All mail')).toBeVisible();
  await options.click();
  await expect(page.getByLabel('of this date')).toHaveValue('2026-12-16');
  await expect(page.getByLabel('Size amount')).toHaveValue('100');
  await expect(page.getByLabel('Size unit').locator('option:checked')).toHaveText('KB');
});

test('reloading keeps the session, and a new session starts clean', async ({ page }) => {
  await enterDemo(page);
  await page.getByLabel(/^Select Your refund request/).check();
  await page.getByRole('button', { name: 'Add to group', exact: true }).click();
  await page.locator('.menu').getByRole('button', { name: 'Zepto' }).click();
  await expect(groupRow(page, 'Zepto').locator('.count')).toContainText('2');
  await page.reload();
  await expect(groupRow(page, 'Zepto').locator('.count')).toContainText('2');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Leave demo' }).click();
  await page.getByRole('button', { name: 'Explore demo' }).dblclick();
  await expect(groupRow(page, 'Zepto').locator('.count')).toContainText('1');
});
