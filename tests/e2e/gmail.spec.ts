import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { CLIENT_FILE, EMAIL, textPart, type StandInGoogle } from '../support/stand-in-google';
import { expect, groupRow, launch, openedPages, nested, shot, test } from './fixtures';

/** Replaces the browser and the file picker, the two things outside the app's window. */
async function prepare(app: ElectronApplication, profile: string, google: StandInGoogle, file = CLIENT_FILE) {
  const path = join(profile, 'client_secret_test.json');
  writeFileSync(path, file);
  await app.evaluate(({ dialog, shell }, given) => {
    const { opened } = globalThis as unknown as { opened: string[] };
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [given.path] })) as typeof dialog.showOpenDialog;
    shell.openExternal = async (url) => {
      opened.push(url);
      if (!url.startsWith(given.google)) return;
      const page = await fetch(url, { redirect: 'manual' });
      const next = page.headers.get('location');
      if (next) void fetch(next);
    };
  }, { path, google: google.url });
}

function december(google: StandInGoogle) {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
  google.add({ id: 'v1', labelIds: ['INBOX', 'UNREAD'], internalDate: at(21, 9), from: 'Login Notify <no-reply@login.example>', subject: 'Verification notification', snippet: 'Your code is 482913', payload: textPart('Hello,\nYour code is 482913.\nIt expires in 10 minutes.') }, false);
  google.add({ id: 'v2', labelIds: ['INBOX'], internalDate: at(20, 9), from: '"Riot Billing" <pay@billing.example>', subject: 'Payment receipt', snippet: 'Thank you &amp; enjoy', purchase: true, payload: textPart('<table><tr><td>Points</td><td>475</td></tr></table><script>window.hacked=1</script>', 'text/html') }, false);
  google.fill(70, at(19, 9));
}

const connect = async (page: Page) => {
  await page.getByRole('button', { name: 'Connect Gmail' }).click();
  await page.getByRole('button', { name: 'Choose file' }).click();
  await page.getByRole('button', { name: 'Continue in browser' }).click();
  await expect(page.locator('.range')).toBeVisible();
};

test('connects, loads, groups, reads and disconnects', async ({ app, page, profile, google }) => {
  december(google);
  await prepare(app, profile, google);
  await page.getByRole('button', { name: 'Connect Gmail' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(5);
  await shot(page, '20-setup');
  await page.getByRole('button', { name: 'Open Google Cloud: Create the sign-in file' }).click();
  await page.getByRole('button', { name: 'Choose file' }).click();
  await shot(page, '21-connect');
  await page.getByRole('button', { name: 'Continue in browser' }).click();
  await expect(page.getByText(EMAIL)).toBeVisible();
  // 70 of the messages come from 7 shops, so they arrive already in 7 automatic groups.
  await expect(page.locator('.range')).toHaveText('1–9 of 9');
  await groupRow(page, 'Sender 3').click();
  await expect(nested(page, 'Sender 3')).toHaveCount(10);
  await nested(page, 'Sender 3').first().click();
  await expect(page.getByText('Grouped automatically: sender domain is shop3.example or a subdomain of shop3.example.')).toBeVisible();
  await page.keyboard.press('Escape');
  await groupRow(page, 'Sender 3').click();
  const opened = await openedPages(app);
  expect(opened[0]).toBe('https://console.cloud.google.com/auth/clients');
  expect(opened[1]).toContain('/authorize?');

  // The code in the first message must not reach the list.
  await expect(page.locator('.row').first()).toContainText('Preview hidden because it may contain a code');
  await expect(page.locator('.app')).not.toContainText('482913');

  // Opened, the code is shown large, and Copy code puts it on the clipboard.
  await page.locator('.row').first().click();
  await expect(page.locator('.code-value')).toHaveText('482913');
  await shot(page, '21b-code');
  await page.getByRole('button', { name: 'Copy code' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('482913');
  await page.keyboard.press('Escape');

  // With codes shown, the preview carries the code. It goes again when turned off.
  const showCodes = page.getByLabel('Show one-time codes in the list and in notifications');
  await page.getByRole('button', { name: 'Settings' }).click();
  await showCodes.click();
  await expect(showCodes).toBeChecked();
  await page.getByRole('button', { name: 'Back to mail' }).click();
  await expect(page.locator('.row').first()).toContainText('Your code is 482913');
  await page.getByRole('button', { name: 'Settings' }).click();
  await showCodes.click();
  await expect(showCodes).not.toBeChecked();
  await page.getByRole('button', { name: 'Back to mail' }).click();
  await expect(page.locator('.app')).not.toContainText('482913');
  const nav = page.getByRole('navigation', { name: 'Mail' });
  await nav.getByRole('button', { name: 'More' }).click();
  await expect(nav.getByRole('button', { name: 'Important' })).toBeVisible();
  for (const name of ['Spam', 'Bin', 'Scheduled']) await expect(nav.getByRole('button', { name, exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await page.getByLabel('Name').fill('Valorant');
  await page.getByLabel('Senders').fill('login.example\nbilling.example');
  await expect(page.getByRole('heading', { name: '2 messages will join this group' })).toBeVisible();
  await page.getByRole('button', { name: 'Create group', exact: true }).click();
  await expect(nested(page, 'Valorant')).toHaveCount(2);
  await shot(page, '22-gmail-inbox');

  await nested(page, 'Valorant').last().click();
  await expect(page.locator('.body-text')).toHaveText(/Points\s+475/);
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
  await expect(page.getByText('Shown as plain text')).toBeVisible();
  await shot(page, '23-gmail-reader');
  await page.keyboard.press('Escape');

  google.add({ id: 'v3', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now(), from: 'no-reply@login.example', subject: 'New sign-in' });
  await page.getByRole('button', { name: 'Check for new mail' }).click();
  await expect(page.getByText('1 new message')).toBeVisible();
  await expect(nested(page, 'Valorant').first()).toContainText('New sign-in');
  await page.getByRole('button', { name: 'Check for new mail' }).click();
  await expect(page.getByText('No new mail')).toBeVisible();

  // Deleting an automatic group changes nothing in Gmail, and Settings can bring it back.
  await nav.locator('.nav-item', { hasText: 'Sender 3' }).click();
  await page.getByRole('button', { name: 'Delete group', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('MailNest won’t make this group again');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete group' }).click();
  await expect(page.getByText('Sender 3 deleted')).toBeVisible();
  await expect(nav.locator('.nav-item', { hasText: 'Sender 3' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('You deleted an automatic group')).toBeVisible();
  await shot(page, '24-gmail-settings');
  await page.getByRole('button', { name: 'Bring it back' }).click();
  await expect(page.getByText('1 automatic group brought back')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bring it back' })).toHaveCount(0);
  const automatic = page.getByLabel('Group mail from the same company automatically');
  await expect(automatic).toBeChecked();
  // The switch follows the saved setting, so it changes once MailNest has applied it.
  await automatic.click();
  await expect(automatic).not.toBeChecked();
  const keepAll = page.getByLabel('Save all my mail on this computer');
  await expect(keepAll).toBeChecked();
  await keepAll.click();
  await expect(keepAll).not.toBeChecked();
  await expect(page.getByText('MailNest will save only the mail it has now and new mail')).toBeVisible();
  await keepAll.click();
  await expect(keepAll).toBeChecked();
  await page.getByRole('button', { name: 'Back to mail' }).click();
  await expect(page.locator('.range')).toHaveText('1–50 of 71');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Disconnect Gmail' }).click();
  await expect(page.getByText('Gmail is disconnected.')).toBeVisible();
  expect(google.revoked).toHaveLength(1);
  await expect(page.locator('body')).not.toContainText(EMAIL);
  // The sign-in file is kept, so signing in again is one button.
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
});

test('explains a wrong file, a refusal and a cancelled sign-in', async ({ app, page, profile, google }) => {
  await prepare(app, profile, google, '{"web":{"client_id":"1-a.apps.googleusercontent.com"}}');
  await page.getByRole('button', { name: 'Connect Gmail' }).click();
  await page.getByRole('button', { name: 'Choose file' }).click();
  await expect(page.getByRole('alert')).toContainText('Desktop app');
  await prepare(app, profile, google);
  await page.getByRole('button', { name: 'Choose file' }).click();
  google.decision = 'deny';
  await page.getByRole('button', { name: 'Continue in browser' }).click();
  await expect(page.getByRole('alert')).toContainText('Access wasn’t given');
  await app.evaluate(({ shell }) => { shell.openExternal = async () => {}; });
  await page.getByRole('button', { name: 'Continue in browser' }).click();
  await expect(page.getByRole('heading', { name: 'Finish in your browser' })).toBeVisible();
  await shot(page, '25-finish-in-browser');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Continue in browser' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('stays connected after a restart, with nothing readable on disk', async ({ app, page, profile, google }) => {
  google.fill(5);
  google.add({ id: 'private', labelIds: ['INBOX'], internalDate: Date.now(), from: 'Friend <friend@secretplace.example>', subject: 'Zebra picnic', snippet: 'Quokka plans', payload: textPart('Wombat address') }, false);
  await prepare(app, profile, google);
  await connect(page);
  await page.getByText('Zebra picnic').click();
  await expect(page.locator('.body-text')).toHaveText('Wombat address');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await page.getByLabel('Name').fill('Narwhal friends');
  await page.getByLabel('Senders').fill('friend@secretplace.example');
  await page.getByRole('button', { name: 'Create group', exact: true }).click();
  await expect(nested(page, 'Narwhal friends')).toHaveCount(1);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('Your groups and changes are saved on this computer')).toBeVisible();
  await app.close();

  const secrets = ['Narwhal friends', 'Zebra picnic', 'Quokka plans', 'Wombat address', 'secretplace', EMAIL, 'refresh-', 'access-'];
  const walk = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(folder, entry.name)) : [join(folder, entry.name)]));
  const files = walk(profile).filter((file) => !file.endsWith('client_secret_test.json'));
  expect(files.some((file) => file.endsWith('gmail-account.bin') && statSync(file).size > 50)).toBe(true);
  for (const file of files) {
    const data = readFileSync(file);
    for (const secret of secrets) for (const encoding of ['utf8', 'utf16le'] as const) expect(data.includes(Buffer.from(secret, encoding)), `${secret} in ${file}`).toBe(false);
  }

  const again = await launch(profile, google);
  const window = await again.firstWindow();
  await expect(window.getByText(EMAIL)).toBeVisible();
  await expect(window.getByText('Zebra picnic')).toBeVisible();
  await expect(window.getByRole('navigation', { name: 'Mail' }).getByRole('button', { name: 'Narwhal friends' })).toBeVisible();
  await expect(window.getByText('Zebra picnic')).toHaveAttribute('class', /./);
  expect(google.count(/authorize/)).toBe(1);
  await again.close();
});

test('asks to sign in again when access ends, and keeps mail on screen meanwhile', async ({ app, page, profile, google }) => {
  google.fill(6);
  await prepare(app, profile, google);
  await connect(page);
  await expect(page.locator('.range')).toHaveText('1–6 of 6');
  google.expireAccess();
  google.refreshTokenWorks = false;
  await page.getByRole('button', { name: 'Check for new mail' }).click();
  await expect(page.getByText('Google needs you to sign in again.').first()).toBeVisible();
  await expect(page.locator('.row')).toHaveCount(6);
  await shot(page, '26-sign-in-again');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.note')).toHaveCount(0);
  await expect(page.locator('.row')).toHaveCount(6);
});

test.describe('the page', () => {
  test.use({ expected: /Content Security Policy|gmail\.googleapis\.com/ });
  test('gets no token, no email body it did not ask for, and no way out', async ({ app, page, profile, google }) => {
  google.fill(3);
  await prepare(app, profile, google);
  await connect(page);
  const seen = await page.evaluate(async () => {
    const { mailnest } = window as unknown as { mailnest: Record<string, (input?: unknown) => Promise<unknown>> };
    const search = null;
    const answers = await Promise.all([mailnest['accountStatus']!(), mailnest['listMail']!({ view: { kind: 'all' }, mode: 'individual', search })]);
    const blocked = await fetch('https://gmail.googleapis.com/').then(() => 'open', () => 'blocked');
    const badPage = await mailnest['openSetupPage']!({ page: 'https://evil.example' });
    return { answers: JSON.stringify(answers), blocked, badPage: JSON.stringify(badPage), storage: localStorage.length + sessionStorage.length };
  });
  expect(seen.answers).not.toMatch(/refresh-|access-|stand-in-secret|Body of/);
  expect(seen).toMatchObject({ blocked: 'blocked', storage: 0 });
  expect(seen.badPage).toContain('"ok":false');
  expect((await openedPages(app)).filter((url) => url.includes('evil'))).toEqual([]);
  });
});
