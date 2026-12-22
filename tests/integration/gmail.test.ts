import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EMPTY_SEARCH } from '@mailnest/core';
import { HIDDEN_PREVIEW, QuotaLimiter } from '@mailnest/gmail-provider';
import { createDemoProvider } from '@mailnest/demo-provider';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GmailAccounts } from '../../apps/desktop/src/main/auth/gmail-accounts';
import { parseClientFile } from '../../apps/desktop/src/main/auth/oauth';
import { Vault, type Cipher } from '../../apps/desktop/src/main/auth/vault';
import { EncryptedGroupStore } from '../../apps/desktop/src/main/group-store';
import { EncryptedMailCache } from '../../apps/desktop/src/main/mail-cache';
import { MailService } from '../../apps/desktop/src/main/mail-service';
import { CLIENT_FILE, EMAIL, StandInGoogle, textPart } from '../support/stand-in-google';

const inbox = { view: { kind: 'inbox' as const }, mode: 'individual' as const, search: null };
const all = { ...inbox, view: { kind: 'all' as const } };
const flip = (data: Buffer) => Buffer.from(data.map((byte) => byte ^ 0x5a));
const cipher: Cipher = { available: async () => true, encrypt: async (text) => flip(Buffer.from(text)), decrypt: async (data) => flip(data).toString() };

let google: StandInGoogle;
let folder: string;
let service: MailService;
let changes = 0;
let waits: number[] = [];

let notes: { title: string; body: string }[] = [];
let online = true;

function build(options: { cipher?: Cipher; browse?: (url: string) => Promise<void>; signInTimeoutMs?: number; backfillGapMs?: number; builtIn?: boolean } = {}): MailService {
  const gmail = new GmailAccounts({
    vault: new Vault(join(folder, 'account.bin'), options.cipher ?? cipher),
    endpoints: google.endpoints,
    fetch: (url, init) => (online ? fetch(url, init) : Promise.reject(new TypeError('fetch failed'))),
    openBrowser: options.browse ?? google.browse,
    builtInClient: options.builtIn ? parseClientFile(CLIENT_FILE) : null,
    tuning: {
      limiter: new QuotaLimiter(1e9, 1e9, 5),
      sleep: async (ms) => { waits.push(ms); },
      ...(options.signInTimeoutMs ? { signInTimeoutMs: options.signInTimeoutMs } : {}),
    },
  });
  const store = new EncryptedGroupStore(join(folder, 'groups.bin'), options.cipher ?? cipher);
  const mailCache = new EncryptedMailCache(join(folder, 'mail-cache.bin'), options.cipher ?? cipher);
  return new MailService({ createDemo: createDemoProvider, gmail, store, mailCache, mailSaveMs: 1, backfillGapMs: options.backfillGapMs ?? 600_000, notify: (note) => notes.push(note), onChange: () => { changes += 1; }, pollMs: 1e8 });
}

const settled = async (target = service) => { while ((await target.status()).working) await new Promise((done) => setTimeout(done, 5)); };
const connect = async () => {
  await service.useClientFile(CLIENT_FILE);
  await service.connect();
  await settled();
};
const ids = (request: Parameters<MailService['list']>[0] = all) => service.list(request).rows.map((row) => (row.type === 'single' ? row.item.id : row.key));
const find = (messageId: string) => service.list(all).rows.flatMap((row) => (row.type === 'single' && row.item.id === messageId ? [row.item] : []))[0];

beforeEach(async () => {
  google = await new StandInGoogle().start();
  folder = mkdtempSync(join(tmpdir(), 'mailnest-gmail-'));
  changes = 0;
  waits = [];
  notes = [];
  online = true;
  service = build();
});
afterEach(async () => {
  service.close();
  // Whatever a test did, MailNest must only ever have read from Gmail.
  expect(google.requests.filter(({ method, path }) => path.startsWith('/gmail') && method !== 'GET')).toEqual([]);
  await google.stop();
  rmSync(folder, { recursive: true, force: true });
});

describe('signing in', () => {
  it('signs in with the client built into the app, without a file', async () => {
    google.fill(3);
    service = build({ builtIn: true });
    expect(await service.status()).toMatchObject({ mode: 'none', clientReady: true });
    await service.connect();
    await settled();
    expect(await service.status()).toMatchObject({ mode: 'gmail', email: EMAIL, problem: null });
    await service.disconnect();
    expect(await service.status()).toMatchObject({ mode: 'none', clientReady: true });
    service.close();
    service = build({ builtIn: true });
    await service.resume();
    expect((await service.status()).mode).toBe('none');
  });
  it('connects, asks for read-only access and stores nothing readable', async () => {
    google.fill(3);
    await connect();
    expect(await service.status()).toMatchObject({ mode: 'gmail', email: EMAIL, clientReady: true, problem: null });
    const asked = google.requests.find(({ path }) => path === '/authorize')!.query;
    expect(asked.get('scope')).toBe('https://www.googleapis.com/auth/gmail.readonly');
    expect(asked.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    // The sign-in, and the mail list once saved. Both encrypted; the list never holds tokens.
    await new Promise((done) => setTimeout(done, 20));
    await service.saving;
    expect(readdirSync(folder).filter((file) => file !== 'mail-cache.bin')).toEqual(['account.bin']);
    for (const file of readdirSync(folder)) {
      const raw = readFileSync(join(folder, file), 'latin1');
      for (const secret of ['refresh-', 'access-', 'stand-in-secret', EMAIL]) expect(raw).not.toContain(secret);
    }
    const stored = readFileSync(join(folder, 'account.bin'), 'latin1');
    for (const secret of ['refresh-', 'access-', 'stand-in-secret', EMAIL]) expect(stored).not.toContain(secret);
    expect(flip(readFileSync(join(folder, 'account.bin'))).toString()).not.toContain('access-');
  });
  it.each([
    ['deny', 'Access wasn’t given'], ['untick', 'didn’t get permission'],
  ] as const)('stays disconnected when the person chooses to %s', async (decision, message) => {
    google.decision = decision;
    await service.useClientFile(CLIENT_FILE);
    await expect(service.connect()).rejects.toThrow(message);
    expect(await service.status()).toMatchObject({ mode: 'none', signingIn: false });
  });
  it('can be cancelled, and gives up on its own', async () => {
    service = build({ browse: async () => {} });
    await service.useClientFile(CLIENT_FILE);
    const attempt = expect(service.connect()).rejects.toMatchObject({ code: 'cancelled' });
    await Promise.resolve();
    expect((await service.status()).signingIn).toBe(true);
    await expect(service.connect()).rejects.toThrow('already open');
    await service.cancelConnect();
    await attempt;
    service = build({ browse: async () => {}, signInTimeoutMs: 30 });
    await expect(service.connect()).rejects.toThrow('five minutes');
  });
  it('ignores answers that are forged, misdirected or from another site', async () => {
    const replies: number[] = [];
    service = build({
      browse: async (url) => {
        const back = new URL(new URL(url).searchParams.get('redirect_uri')!);
        const state = new URL(url).searchParams.get('state')!;
        for (const path of ['/?code=stolen&state=wrong', '/?code=stolen', `/other?code=stolen&state=${state}`, '/favicon.ico']) replies.push((await fetch(back.origin + path)).status);
        replies.push((await fetch(`${back.origin}/?code=stolen&state=${state}`, { method: 'POST' })).status);
        const page = await fetch(`${back.origin}/?state=wrong`);
        expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
        await google.browse(url);
      },
    });
    await connect();
    expect(replies).toEqual([400, 400, 404, 404, 404]);
    expect((await service.status()).mode).toBe('gmail');
  });
  it('welcomes in the browser only once signing in has worked, with a way back to MailNest', async () => {
    let tab: Promise<Response> | undefined;
    const browse = async (url: string) => {
      const next = (await fetch(url, { redirect: 'manual' })).headers.get('location')!;
      tab = fetch(next);
    };
    service = build({ browse });
    await connect();
    const welcome = await tab!;
    const html = await welcome.text();
    expect(html).toContain('<h1>Welcome to MailNest</h1>');
    expect(html).toContain('href="mailnest://open"');
    expect(html).not.toMatch(/<script|https?:\/\//i);
    const policy = welcome.headers.get('content-security-policy')!;
    const nonce = /'nonce-([^']+)'/.exec(policy)![1]!;
    expect(policy).toContain("default-src 'none'");
    expect(html).toContain(`<style nonce="${nonce}">`);

    await service.disconnect();
    google.fail(/token/, 400, 'invalid_grant');
    await expect(service.connect()).rejects.toThrow();
    const failed = await (await tab!).text();
    expect(failed).toContain('<h1>Gmail wasn’t connected</h1>');
    expect(failed).not.toContain('Welcome');
  });
  it('explains a switched-off Gmail API and withdraws the unused access', async () => {
    google.fail(/profile/, 403, 'accessNotConfigured');
    await service.useClientFile(CLIENT_FILE);
    await expect(service.connect()).rejects.toThrow('Gmail API is turned on');
    expect(google.revoked).toHaveLength(1);
    expect(flip(readFileSync(join(folder, 'account.bin'))).toString()).not.toContain('refresh-');
  });
  it('saves nothing when Windows can’t encrypt', async () => {
    service = build({ cipher: { ...cipher, available: async () => false } });
    await expect(service.useClientFile(CLIENT_FILE)).rejects.toThrow('securely');
    expect(readdirSync(folder)).toEqual([]);
  });
});

describe('loading mail', () => {
  it('loads the newest 500, then older mail on request, with no repeats', async () => {
    google.fill(620);
    await connect();
    const listing = service.list(all);
    expect(listing).toMatchObject({ messageCount: 500, hasOlder: true });
    expect(ids()[0]).toBe('m0');
    expect(ids().at(-1)).toBe('m499');
    expect(await service.loadOlder()).toEqual({ added: 120 });
    expect(service.list(all)).toMatchObject({ messageCount: 620, hasOlder: false });
    expect(new Set(ids()).size).toBe(620);
    expect(changes).toBeGreaterThan(20);
  });
  it('shows the first messages before the rest has loaded', async () => {
    google.fill(200);
    await service.useClientFile(CLIENT_FILE);
    await service.connect();
    let first = 0;
    while (!first) { first = service.list(all).messageCount; await new Promise((done) => setTimeout(done, 1)); }
    expect(first).toBeLessThan(200);
    expect((await service.status()).progress?.total).toBe(200);
    await settled();
    expect(service.list(all).messageCount).toBe(200);
  });
  it('catches mail that arrives while loading', async () => {
    google.fill(60);
    google.before = { match: /messages\/m30/, run: () => google.add({ id: 'late', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now(), subject: 'Late' }) };
    await connect();
    expect(ids(inbox)[0]).toBe('late');
  });
  it('maps Gmail’s facts and leaves out views it can’t fill', async () => {
    const at = Date.UTC(2026, 11, 20);
    google.add({ id: 'a', labelIds: ['INBOX', 'UNREAD', 'STARRED', 'IMPORTANT'], internalDate: at, from: '"Shop" <a@shop.example>', subject: '=?utf-8?Q?Caf=C3=A9?=', snippet: 'Tom &amp; Jerry', purchase: true }, false);
    google.add({ id: 'b', labelIds: [], internalDate: at - 1, snoozed: true, payload: { mimeType: 'multipart/mixed', parts: [{ filename: 'a.pdf', mimeType: 'application/pdf', body: { attachmentId: 'x', size: 9 } }] } }, false);
    google.add({ id: 'c', labelIds: ['SENT'], internalDate: at - 2, from: EMAIL, to: 'a@x.example, B <b@x.example>' }, false);
    google.add({ id: 'otp', labelIds: ['INBOX'], internalDate: at - 3, subject: 'Sign in', snippet: 'Your code is 482913' }, false);
    google.add({ id: 'spam', labelIds: ['SPAM'], internalDate: at }, false);
    await connect();
    expect(find('a')).toMatchObject({ unread: true, starred: true, inInbox: true, labels: ['important', 'purchase'], subject: 'Café', snippet: 'Tom & Jerry', from: { name: 'Shop', address: 'a@shop.example' }, hasAttachments: false });
    expect(find('b')).toMatchObject({ labels: ['snoozed'], hasAttachments: true, subject: '', from: { name: null, address: null } });
    expect(find('c')).toMatchObject({ labels: ['sent'], to: ['a@x.example', 'b@x.example'] });
    expect(find('otp')!.snippet).toBe(HIDDEN_PREVIEW);
    expect(JSON.stringify(service.list(all))).not.toContain('482913');
    expect(find('spam')).toBeUndefined();
    const { views } = service.list(all);
    expect(views).toContain('purchases');
    for (const missing of ['spam', 'bin', 'scheduled'] as const) expect(views).not.toContain(missing);
  });
  it('drops a view when Gmail refuses its search', async () => {
    google.fill(2);
    google.fail(/q=in%3Asnoozed/, 400, 'invalidArgument', 99);
    await connect();
    expect(service.list(all).views).not.toContain('snoozed');
    expect(service.list(all).messageCount).toBe(2);
  });
  it('opens a message without marking it read, and asks Gmail only once', async () => {
    google.add({ id: 'a', labelIds: ['INBOX', 'UNREAD'], internalDate: 1 }, false);
    await connect();
    expect(await service.get('a')).toMatchObject({ bodyText: 'Body of a', item: { unread: true }, attachments: [] });
    await service.get('a');
    expect(google.requests.filter(({ query }) => query.get('format') === 'full')).toHaveLength(1);
    expect(google.mail.get('a')!.labelIds).toContain('UNREAD');
  });
});

describe('staying up to date', () => {
  it('applies arrivals, label changes and deletions, over several history pages', async () => {
    google.fill(8);
    await connect();
    google.add({ id: 'new', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now() });
    google.add({ id: 'brief', labelIds: ['INBOX'], internalDate: Date.now() });
    google.remove('brief');
    google.label('m1', ['UNREAD', 'STARRED']);
    google.label('m2', [], ['INBOX']);
    google.label('m3', ['TRASH'], ['INBOX']);
    google.remove('m4');
    expect(await service.sync()).toEqual({ added: 1 });
    expect(ids(inbox)).toEqual(['new', 'm0', 'm1', 'm5', 'm6', 'm7']);
    expect(find('m1')).toMatchObject({ unread: true, starred: true });
    expect(find('m2')!.inInbox).toBe(false);
    expect(find('m3')).toBeUndefined();
    expect(await service.sync()).toEqual({ added: 0 });
  });
  it('keeps its place when a check fails halfway, then catches up', async () => {
    google.fill(3);
    await connect();
    google.add({ id: 'new', labelIds: ['INBOX'], internalDate: Date.now() });
    google.fail(/messages\/new/, 500, undefined, 6);
    await expect(service.sync()).rejects.toThrow('slow down');
    expect((await service.status()).problem?.kind).toBe('busy');
    expect(service.list(all).messageCount).toBe(3);
    expect(await service.sync()).toEqual({ added: 1 });
    expect((await service.status()).problem).toBeNull();
  });
  it('rebuilds when Gmail has forgotten its place', async () => {
    google.fill(5);
    await connect();
    google.remove('m0');
    google.label('m1', ['STARRED']);
    google.add({ id: 'new', labelIds: ['INBOX'], internalDate: Date.now() });
    google.oldestHistory = 1000;
    await service.sync();
    expect(ids()).toEqual(['new', 'm1', 'm2', 'm3', 'm4']);
    expect(find('m1')!.starred).toBe(true);
  });
  it('keeps groups and corrections through a check', async () => {
    google.fill(14);
    await connect();
    const { groupId } = service.create({ name: 'Shop', senders: ['shop1.example'], includeSubdomains: false, subjectPhrases: [], messageIds: ['m0'] });
    service.remove(['m8']);
    google.add({ id: 'new', from: 'x@shop1.example', labelIds: ['INBOX'], internalDate: Date.now() });
    google.label('m8', ['UNREAD']);
    await service.sync();
    expect(ids({ ...all, view: { kind: 'group', groupId } })).toEqual(['new', 'm0', 'm1']);
  });
});

describe('trouble', () => {
  it('waits longer each time, and as long as Gmail asks', async () => {
    google.fill(1);
    google.fail(/messages\/m0/, 429, 'rateLimitExceeded', 1, { 'retry-after': '7' });
    google.fail(/messages\/m0/, 403, 'userRateLimitExceeded', 1);
    google.fail(/messages\/m0/, 503, undefined, 1);
    await connect();
    expect(service.list(all).messageCount).toBe(1);
    expect(waits).toHaveLength(3);
    expect(waits[0]).toBe(7000);
    expect(waits[1]).toBeGreaterThanOrEqual(2000);
    expect(waits[2]).toBeGreaterThanOrEqual(4000);
  });
  it('renews an expired token once for many requests', async () => {
    google.fill(40);
    await connect();
    google.expireAccess();
    for (let index = 0; index < 20; index += 1) google.label(`m${index}`, ['STARRED']);
    await service.sync();
    expect(google.refreshes).toBe(1);
    expect(service.list({ ...inbox, view: { kind: 'starred' } }).messageCount).toBe(20);
  });
  it('keeps mail on screen when access runs out, and carries on after signing in again', async () => {
    google.fill(4);
    await connect();
    const { groupId } = service.create({ name: 'Shop', senders: ['shop1.example'], includeSubdomains: false, subjectPhrases: [], messageIds: [] });
    google.expireAccess();
    google.refreshTokenWorks = false;
    await expect(service.sync()).rejects.toThrow('sign in again');
    expect(await service.status()).toMatchObject({ mode: 'gmail', problem: { kind: 'signin' } });
    expect(service.list(all).messageCount).toBe(4);
    const before = google.requests.length;
    service.poll();
    expect(google.requests).toHaveLength(before);
    await service.connect();
    await settled();
    expect((await service.status()).problem).toBeNull();
    expect(service.list(all).groups[0]!.id).toBe(groupId);
  });
  it('starts clean when a different account signs in', async () => {
    google.fill(4);
    await connect();
    google.email = 'other@mailbox.example';
    google.mail.clear();
    google.add({ id: 'other', labelIds: ['INBOX'], internalDate: 1 }, false);
    await service.connect();
    await settled();
    expect(await service.status()).toMatchObject({ email: 'other@mailbox.example' });
    expect(ids()).toEqual(['other']);
  });
  it('says so when offline and recovers by itself', async () => {
    google.fill(2);
    await connect();
    const port = Number(new URL(google.url).port);
    await google.stop();
    await expect(service.sync()).rejects.toThrow('can’t reach Gmail');
    expect(service.list(all).messageCount).toBe(2);
    await new Promise<void>((done) => (google as unknown as { server: { listen(port: number, host: string, ready: () => void): void } }).server.listen(port, '127.0.0.1', done));
    service.poll();
    await settled();
    expect((await service.status()).problem).toBeNull();
  });
  it('reopens the account at the next start without signing in', async () => {
    google.fill(2);
    await connect();
    service.close();
    service = build({ browse: async () => { throw new Error('should not open a browser'); } });
    await service.resume();
    expect(await service.status()).toMatchObject({ mode: 'gmail', email: EMAIL });
    await settled();
    expect(service.list(all).messageCount).toBe(2);
  });
  it('disconnects completely, even when Google can’t be reached', async () => {
    google.fill(2);
    await connect();
    expect(await service.disconnect()).toEqual({ revoked: true });
    expect(google.revoked[0]).toMatch(/^refresh-/);
    expect(await service.status()).toMatchObject({ mode: 'none', email: null, clientReady: true });
    expect(() => service.list(all)).toThrow('No mailbox');
    expect(google.mail.size).toBe(2);
    await service.connect();
    await settled();
    google.fail(/revoke/, 503);
    expect(await service.disconnect()).toEqual({ revoked: false });
    await service.resume();
    expect((await service.status()).mode).toBe('none');
  });
});

describe('saved groups', () => {
  const draft = { name: 'Shops', senders: ['shop1.example'], includeSubdomains: false, subjectPhrases: [], messageIds: [] };
  const reopen = async () => {
    service.close();
    service = build();
    await service.resume();
    await settled();
  };
  const groupOf = (messageId: string) => find(messageId)?.groupName ?? null;

  it('brings back groups, corrections and the switch after a restart', async () => {
    google.fill(14);
    await connect();
    expect(groupOf('m0')).toBe('Sender 0');
    const { groupId } = service.create(draft);
    service.remove(['m0']);
    service.assign(['m2'], groupId);
    service.setAutomatic(false);
    await service.saving;
    expect((await service.status()).groupsSaved).toBe('saved');
    // Nothing readable on disk: names, senders and IDs are all encrypted.
    const raw = readFileSync(join(folder, 'groups.bin'));
    for (const secret of ['Shops', 'shop1.example', 'm2']) expect(raw.includes(Buffer.from(secret))).toBe(false);

    await reopen();
    expect(await service.status()).toMatchObject({ mode: 'gmail', automaticGroups: false, groupsSaved: 'saved' });
    expect(groupOf('m1')).toBe('Shops');
    expect(groupOf('m2')).toBe('Shops');
    expect(groupOf('m0')).toBeNull();
    expect(google.count(/authorize/)).toBe(1);
  });

  it('keeps renamed and deleted automatic groups after a restart, and brings deleted ones back', async () => {
    google.fill(14);
    await connect();
    const [first, second] = service.list(all).groups.filter((each) => each.automatic);
    const inSecond = service.list({ view: { kind: 'group', groupId: second!.id }, mode: 'individual', search: null }).rows.map((row) => (row.type === 'single' ? row.item.id : ''));
    service.renameGroup(first!.id, 'Paper shop');
    expect(service.deleteGroup(second!.id).released).toBe(inSecond.length);
    await service.saving;
    expect(readFileSync(join(folder, 'groups.bin')).includes(Buffer.from('Paper shop'))).toBe(false);

    await reopen();
    const groups = service.list(all).groups;
    expect(groups.find((each) => each.id === first!.id)?.name).toBe('Paper shop');
    expect(groups.map((each) => each.id)).not.toContain(second!.id);
    expect(groupOf(inSecond[0]!)).toBeNull();
    expect((await service.status()).deletedGroups).toBe(1);

    expect(service.restoreGroups()).toEqual({ restored: 1 });
    expect(groupOf(inSecond[0]!)).toBe(second!.name);
    expect((await service.status()).deletedGroups).toBe(0);
  });

  it('forgets them on disconnect, and not for another account', async () => {
    google.fill(4);
    await connect();
    service.create(draft);
    await service.saving;
    await service.disconnect();
    expect(readdirSync(folder)).not.toContain('groups.bin');
    await new EncryptedGroupStore(join(folder, 'groups.bin'), cipher).save({ account: 'someone@else.example', automatic: false, groups: [], manual: [], exclusions: [] });
    await connect();
    expect(await service.status()).toMatchObject({ automaticGroups: true });
    expect(service.list(all).groups.every((group) => group.automatic)).toBe(true);
  });

  it('starts clean from a damaged file and says when saving fails', async () => {
    google.fill(4);
    writeFileSync(join(folder, 'groups.bin'), 'not encrypted at all');
    await connect();
    expect(service.list(all).groups.every((group) => group.automatic)).toBe(true);
    service.close();
    service = build({ cipher: { ...cipher, available: async () => false } });
    await service.resume().catch(() => {});
    await settled();
    service.create(draft);
    await service.saving;
    expect((await service.status()).groupsSaved).toBe('failed');
    expect(find('m1')?.groupName).toBe('Shops');
  });
});

describe('new mail', () => {
  const grouped = { ...inbox, mode: 'grouped' as const };

  it('moves the group to the top and shows one notification', async () => {
    google.fill(14);
    await connect();
    expect(notes).toEqual([]);
    const oldest = service.list(grouped).rows.at(-1)!;
    expect(oldest.type).toBe('group');
    const shop = oldest.type === 'group' ? oldest.items[0]!.from.address! : '';
    google.add({ id: 'fresh', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now(), from: `Shop Team <${shop}>`, subject: 'Your order is packed' });
    expect(await service.sync()).toEqual({ added: 1 });
    const top = service.list(grouped).rows[0]!;
    expect(top).toMatchObject({ type: 'group', key: oldest.key, unread: 1 });
    expect(top.type === 'group' && top.items[0]!.id).toBe('fresh');
    expect(notes).toEqual([{ title: oldest.type === 'group' ? oldest.name : '', body: 'Shop Team: Your order is packed' }]);
    await service.sync();
    expect(notes).toHaveLength(1);
  });

  it('hides a subject that may hold a code, sums up many, and stays quiet when off', async () => {
    google.fill(2);
    await connect();
    google.add({ id: 'otp', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now(), from: 'Bank <alerts@bank.example>', subject: 'Your OTP is 482913' });
    await service.sync();
    expect(notes.at(-1)).toEqual({ title: 'Bank', body: 'Subject hidden because it may contain a code' });
    expect(JSON.stringify(notes)).not.toContain('482913');

    for (const [index, from] of ['a@one.example', 'b@two.example', 'c@three.example', 'd@four.example'].entries()) {
      google.add({ id: `n${index}`, labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now() + index, from, subject: 'Hi' });
    }
    google.add({ id: 'read', labelIds: ['INBOX'], internalDate: Date.now(), from: 'e@five.example', subject: 'Already read' });
    await service.sync();
    expect(notes.at(-1)).toEqual({ title: '4 new messages', body: 'From d@four.example, c@three.example, b@two.example and 1 more' });

    service.setNotifications(false);
    expect((await service.status()).notifications).toBe(false);
    google.add({ id: 'quiet', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now(), from: 'q@quiet.example', subject: 'Shh' });
    await service.sync();
    expect(notes).toHaveLength(2);
  });

  it('names the code in a notification only when codes are shown', async () => {
    google.fill(2);
    await connect();
    service.setShowCodes(true);
    google.add({ id: 'otp', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now(), from: 'Netflix <info@netflix.example>', subject: 'Sign in to Netflix', snippet: 'Use 482913 to sign in.' });
    await service.sync();
    expect(notes.at(-1)).toEqual({ title: 'Netflix', body: 'Sign in to Netflix\nCode 482913' });
  });
});

describe('saved mail', () => {
  const saved = async () => { await new Promise((done) => setTimeout(done, 20)); await service.saving; };
  const reopen = async () => {
    await saved();
    service.close();
    service = build();
    await service.resume();
    await settled();
  };

  it('shows one-time codes only when asked, offers the code to copy, and never saves it', async () => {
    google.fill(2);
    google.add({ id: 'otp', labelIds: ['INBOX'], internalDate: Date.now(), subject: 'Sign in to Netflix', snippet: 'Use 482913 to sign in.', payload: textPart('Hi,\nUse 482913 to sign in.\nThe Netflix team') }, false);
    await connect();
    expect(find('otp')!.snippet).toBe('Preview hidden because it may contain a code');
    expect(service.list({ ...all, search: { ...EMPTY_SEARCH, words: '482913' } }).rows).toHaveLength(0);
    expect(await service.get('otp')).toMatchObject({ code: '482913' });
    expect(await service.get('m0')).toMatchObject({ code: null });

    service.setShowCodes(true);
    expect(find('otp')!.snippet).toBe('Use 482913 to sign in.');
    expect((await service.status()).showCodes).toBe(true);
    await saved();
    expect(flip(readFileSync(join(folder, 'mail-cache.bin'))).toString()).not.toContain('482913');

    online = false;
    await reopen();
    expect((await service.status()).showCodes).toBe(true);
    expect(find('otp')!.snippet).toBe('Preview hidden because it may contain a code');
  });

  it('opens with saved mail and asks Gmail only for what changed', async () => {
    google.fill(30);
    google.add({ id: 'otp', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now(), from: 'Bank <a@bank.example>', subject: 'Your OTP is 482913', snippet: 'Use 482913' }, false);
    await connect();
    await saved();
    const raw = readFileSync(join(folder, 'mail-cache.bin'));
    for (const secret of ['Message 3', 'Sender 3', 'shop3.example', '482913']) expect(raw.includes(Buffer.from(secret))).toBe(false);
    const plain = flip(raw).toString();
    expect(plain).toContain('Message 3');
    expect(plain).not.toContain('482913');
    expect(plain).not.toContain('Body of');

    // Full listings, not the small searches that tell which messages are purchases or snoozed.
    const fullLists = () => google.requests.filter(({ path, query }) => path.endsWith('/messages') && !query.has('q')).length;
    const listed = fullLists();
    const fetched = google.count(/\/messages\/m\d+$/);
    google.add({ id: 'later', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now() + 5, from: 'x@later.example', subject: 'While closed' });
    await reopen();
    expect(fullLists()).toBe(listed);
    expect(google.count(/\/messages\/m\d+$/)).toBe(fetched);
    expect(find('later')?.subject).toBe('While closed');
    expect(find('m3')?.subject).toBe('Message 3');
    // The code subject was not saved, so it was read from Gmail again.
    expect(find('otp')?.subject).toBe('Your OTP is 482913');
    expect(notes).toEqual([{ title: 'x@later.example', body: 'While closed' }]);
  });

  it('hides codes in mail saved by an older version, and leaves them out of the next save', async () => {
    google.fill(3);
    await connect();
    await saved();
    const cache = new EncryptedMailCache(join(folder, 'mail-cache.bin'), cipher);
    const old = (await cache.load(EMAIL))!;
    const [first] = old.state.messages;
    old.state.messages[0] = { ...first!, subject: '482913 is your Instagram code', snippet: 'Use 482913 to sign in' };
    await cache.save(EMAIL, old.state);
    online = false;
    await reopen();
    expect(find(first!.id)?.snippet).toBe('Preview hidden because it may contain a code');
    await saved();
    expect(flip(readFileSync(join(folder, 'mail-cache.bin'))).toString()).not.toContain('482913');
  });

  it('shows saved mail offline and catches up when the connection returns', async () => {
    google.fill(12);
    await connect();
    await saved();
    online = false;
    await reopen();
    expect(await service.status()).toMatchObject({ mode: 'gmail', problem: { kind: 'offline' } });
    expect(service.list(all).messageCount).toBe(12);
    await expect(service.get('m1')).rejects.toMatchObject({ code: 'provider' });
    online = true;
    google.add({ id: 'back', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now(), from: 'y@back.example', subject: 'Back online' });
    expect(await service.sync()).toEqual({ added: 1 });
    expect((await service.status()).problem).toBeNull();
  });

  it('keeps the regular check off the screen, and forgets saved mail on disconnect', async () => {
    google.fill(5);
    await connect();
    service.poll();
    expect((await service.status()).working).toBe(false);
    await settled();
    await saved();
    await service.disconnect();
    expect(readdirSync(folder)).not.toContain('mail-cache.bin');
  });
});

describe('all mail', () => {
  const pause = () => new Promise((done) => setTimeout(done, 5));
  /** Waits until the background has saved every older message. */
  const filled = async () => { for (let status = await service.status(); status.allMail || status.working; status = await service.status()) await pause(); };
  const gets = () => google.count(/\/messages\/[^/]+$/);
  const keepAll = () => { service.close(); service = build({ backfillGapMs: 1 }); };

  it('saves older mail quietly in the background until the whole mailbox is here', async () => {
    keepAll();
    google.fill(620);
    await connect();
    const status = await service.status();
    expect(status).toMatchObject({ keepAllMail: true, working: false, allMail: { total: 620 } });
    await filled();
    expect(service.list(all)).toMatchObject({ messageCount: 620, hasOlder: false });
    expect(new Set(ids()).size).toBe(620);
    expect(gets()).toBe(620);
    expect(notes).toEqual([]);
    expect(changes).toBeLessThan(200);

    await new Promise((done) => setTimeout(done, 20));
    await service.saving;
    service.close();
    service = build({ backfillGapMs: 1 });
    await service.resume();
    await settled();
    await filled();
    expect(service.list(all).messageCount).toBe(620);
    expect(gets()).toBe(620);
  });

  it('checks for new mail between background steps, and announces it', async () => {
    keepAll();
    google.fill(900);
    await connect();
    google.add({ id: 'fresh', labelIds: ['INBOX', 'UNREAD'], internalDate: Date.now(), from: 'News <n@paper.example>', subject: 'Morning edition' });
    service.poll();
    await filled();
    expect(service.list(all).messageCount).toBe(901);
    expect(notes).toEqual([{ title: 'News', body: 'Morning edition' }]);
  });

  it('stops when turned off, and older mail can still be loaded by hand', async () => {
    keepAll();
    google.fill(620);
    await connect();
    expect(service.setKeepAll(false)).toBe(false);
    await new Promise((done) => setTimeout(done, 50));
    const status = await service.status();
    expect(status).toMatchObject({ keepAllMail: false, allMail: null });
    const listing = service.list(all);
    expect(listing.hasOlder).toBe(true);
    expect(listing.messageCount).toBeLessThan(620);
    await service.loadOlder();
    while (service.list(all).hasOlder) await service.loadOlder();
    expect(service.list(all).messageCount).toBe(620);
    expect(gets()).toBe(620);
  });

  it('after a long time away re-reads only the newest mail, and keeps the rest', async () => {
    keepAll();
    google.fill(900);
    await connect();
    await filled();
    const before = gets();
    google.remove('m850');
    google.add({ id: 'new1', labelIds: ['INBOX'], internalDate: Date.now(), from: 'a@b.example', subject: 'Hello' });
    google.fail(/\/history/, 404, 'notFound');
    await service.sync();
    expect(gets() - before).toBe(500);
    const shown = new Set(ids());
    expect(shown.size).toBe(900);
    expect(shown.has('m850')).toBe(false);
    expect(shown.has('m899')).toBe(true);
  });

  it('sends the screen one page at a time, with big groups cut short', async () => {
    keepAll();
    google.fill(1600);
    await connect();
    await filled();
    const grouped = service.list({ ...all, mode: 'grouped', page: 0 });
    expect(grouped).toMatchObject({ rowCount: 7, page: 0, pageSize: 50, messageCount: 1600 });
    const big = grouped.rows[0]!;
    expect(big.type === 'group' && [big.count, big.items.length]).toEqual([229, 200]);
    const single = service.list({ ...all, mode: 'individual', page: 99 });
    expect(single).toMatchObject({ rowCount: 1600, page: 31 });
    expect(single.rows).toHaveLength(50);
    expect(service.list({ ...all, mode: 'individual' }).rows).toHaveLength(1600);
  });
});
