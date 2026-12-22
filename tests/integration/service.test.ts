import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { VIEW_KINDS } from '@mailnest/core';
import { createDemoProvider } from '@mailnest/demo-provider';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../packages/demo-provider/src/demo-mail.json';
import { resolveAppFile, serveAppFile } from '../../apps/desktop/src/main/app-protocol';
import { registerIpc } from '../../apps/desktop/src/main/ipc';
import { MailService } from '../../apps/desktop/src/main/mail-service';
import { readTheme, writeTheme } from '../../apps/desktop/src/main/theme-file';
import type { MailListing, Result } from '../../apps/desktop/src/shared/api';
import { CHANNELS } from '../../apps/desktop/src/shared/channels';

const inbox = { view: { kind: 'inbox' as const }, mode: 'grouped' as const, search: null };
const all = { ...inbox, view: { kind: 'all' as const } };
const draft = (extra = {}) => ({ name: 'New', senders: [] as string[], includeSubdomains: false, subjectPhrases: [], messageIds: [] as string[], ...extra });
const group = (listing: MailListing, name: string) => listing.rows.find((row) => row.type === 'group' && row.name === name);
const ids = (row: ReturnType<typeof group>) => (row?.type === 'group' ? row.items.map((item) => item.id) : []);

describe('the supplied fixture', () => {
  it('produces the expected rows from rules, without reading groupId', async () => {
    const service = new MailService({ createDemo: () => createDemoProvider({ baseOnly: true }) });
    await service.startDemo();
    const listing = service.list(inbox);
    expect(listing.rows.map((row) => (row.type === 'group' ? row.groupId : row.item.id))).toEqual(fixture.expected.groupedRows);
    expect(listing.rows[0]).toMatchObject({ unread: fixture.expected.g1Unread });
    expect(ids(listing.rows[0])).toEqual(fixture.expected.g1Children);
    const single = service.list({ ...inbox, mode: 'individual' }).rows.map((row) => row.type === 'single' && row.item);
    for (const item of single) expect(item).toMatchObject({ groupId: fixture.messages.find((mail) => item && mail.id === item.id)!.groupId });
  });
});

describe('demo mailbox', () => {
  let service: MailService;
  beforeEach(async () => {
    service = new MailService({ createDemo: createDemoProvider });
    await service.startDemo();
  });

  it('refuses to list mail before an account is open', () => {
    expect(() => new MailService({ createDemo: createDemoProvider }).list(inbox)).toThrow('No mailbox is open');
  });
  it('keeps the archived message out of the inbox group and the look-alike out of both', () => {
    expect(ids(group(service.list(inbox), 'Valorant'))).toEqual(['m1', 'm3', 'm5']);
    expect(ids(group(service.list(all), 'Valorant'))).toEqual(['m1', 'm3', 'm5', 'x8']);
  });
  it('shows no message twice in any view or mode', () => {
    for (const kind of VIEW_KINDS) {
      for (const mode of ['grouped', 'individual'] as const) {
        const listing = service.list({ view: { kind }, mode, search: null });
        const seen = listing.rows.flatMap((row) => (row.type === 'group' ? row.items.map((item) => item.id) : [row.item.id]));
        expect(new Set(seen).size).toBe(seen.length);
        expect(seen).toHaveLength(listing.messageCount);
        expect(listing.messageCount).toBe(listing.counts[kind]);
      }
    }
  });
  it('renames a group, refusing a blank or taken name', () => {
    const [valorant, other] = service.list(inbox).groups;
    expect(service.renameGroup(valorant!.id, '  Riot  ')).toEqual({ name: 'Riot' });
    expect(group(service.list(inbox), 'Riot')).toBeTruthy();
    expect(() => service.renameGroup(valorant!.id, other!.name.toUpperCase())).toThrow('already exists');
    expect(() => service.renameGroup(valorant!.id, '   ')).toThrow('Give the group a name');
    expect(() => service.renameGroup('nothing', 'X')).toThrow('no longer exists');
    expect(() => service.create(draft({ name: 'riot', senders: ['a.example'] }))).toThrow('already exists');
  });
  it('deletes a group without touching its mail', () => {
    const before = service.list(all);
    const valorant = before.groups.find((each) => each.name === 'Valorant')!;
    service.assign(['x8'], valorant.id);
    expect(service.deleteGroup(valorant.id)).toEqual({ released: 4 });
    const after = service.list(all);
    expect(after.groups.map((each) => each.id)).not.toContain(valorant.id);
    expect(after.messageCount).toBe(before.messageCount);
    expect(service.list({ ...all, mode: 'individual' }).rows.flatMap((row) => (row.type === 'single' && row.item.groupId === valorant.id ? [row] : []))).toEqual([]);
    expect(() => service.deleteGroup(valorant.id)).toThrow('no longer exists');
    expect(() => service.assign(['m1'], valorant.id)).toThrow('no longer exists');
  });
  it('adds arrivals once and keeps corrections through a sync', async () => {
    service.remove(['m5']);
    expect([await service.sync(), await service.sync(), await service.sync()].map((result) => result.added)).toEqual([1, 1, 0]);
    expect(ids(group(service.list(inbox), 'Valorant'))).toEqual(['n1', 'm1', 'm3']);
  });
  it('moves a message by hand and back out again', () => {
    const zepto = service.list(inbox).groups.find((item) => item.name === 'Zepto')!.id;
    service.assign(['x3'], zepto);
    expect(ids(group(service.list(inbox), 'Zepto'))).toEqual(['m4', 'x3']);
    service.remove(['x3']);
    expect(ids(group(service.list(inbox), 'Zepto'))).toEqual(['m4']);
    expect(service.remove(['x3']).changed).toBe(0);
  });
  it('previews exactly what creating the group then does', () => {
    const university = draft({ name: 'University', senders: ['university.example'] });
    expect(service.preview(university)).toMatchObject({ matched: 2, toReview: 0, leaving: [] });
    service.create(university);
    expect(ids(group(service.list(inbox), 'University'))).toEqual(['m2', 'x7']);
  });
  it('warns about conflicts, then sends them to review', () => {
    const billing = draft({ name: 'Billing', senders: ['riot-billing.example'] });
    expect(service.preview(billing)).toMatchObject({ matched: 0, toReview: 1, leaving: [{ groupName: 'Valorant', count: 1 }] });
    service.create(billing);
    expect(service.list(inbox).counts.review).toBe(1);
  });
  it('rejects bad groups with a clear reason', () => {
    expect(() => service.create(draft({ name: ' ' }))).toThrow('Give the group a name');
    expect(() => service.create(draft({ name: 'zepto', senders: ['a.example'] }))).toThrow('already exists');
    expect(() => service.create(draft())).toThrow('at least one sender');
    expect(() => service.create(draft({ senders: ['nope'] }))).toThrow('nope');
    expect(() => service.assign(['m1'], 'missing')).toThrow('no longer exists');
    expect(() => service.assign(['missing'], 'g1')).toThrow('no longer available');
  });
  it('does not mark a message read when it is opened', async () => {
    expect((await service.get('m1')).item.unread).toBe(true);
    expect(service.list(inbox).counts.unread).toBe(service.list({ ...inbox, view: { kind: 'unread' } }).messageCount);
    expect((await service.get('m1')).item.unread).toBe(true);
  });
  it('has demo mail behind every sidebar view except review', () => {
    const { counts } = service.list(inbox);
    expect(VIEW_KINDS.filter((kind) => counts[kind] === 0)).toEqual(['review']);
  });
  it('never puts body text in a listing', () => expect(JSON.stringify(service.list(all))).not.toContain('bodyText'));
});

describe('IPC', () => {
  type Handler = (event: unknown, input?: unknown) => Promise<Result<unknown>>;
  const setup = (trusted = true) => {
    const handlers = new Map<string, Handler>();
    const service = new MailService({ createDemo: createDemoProvider });
    registerIpc({ handle: (channel, handler) => void handlers.set(channel, handler as Handler) }, service, { pickSignInFile: async () => null, openInBrowser: async () => {}, copyText: () => {}, theme: () => 'system', setTheme: (theme) => theme }, () => trusted);
    return { service, handlers, call: (channel: string, input?: unknown) => handlers.get(channel)!({}, input) };
  };

  it('registers exactly the listed channels', () => {
    expect([...setup().handlers.keys()].sort()).toEqual(Object.values(CHANNELS).sort());
  });
  it('refuses an untrusted frame on every channel', async () => {
    const { handlers, call } = setup(false);
    for (const channel of handlers.keys()) expect(await call(channel)).toMatchObject({ ok: false });
  });
  it('refuses malformed input', async () => {
    const { call } = setup();
    await call(CHANNELS.accountStartDemo);
    for (const input of [undefined, {}, { ...inbox, view: { kind: 'secret' } }, { ...inbox, extra: 1 }, { ...inbox, view: { kind: 'group', groupId: '' } }]) {
      expect(await call(CHANNELS.mailList, input)).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
    }
    expect(await call(CHANNELS.mailGet, { messageId: 'x'.repeat(200) })).toMatchObject({ ok: false });
    expect(await call(CHANNELS.mailList, inbox)).toMatchObject({ ok: true });
  });
  it('hides internal error details', async () => {
    const { service, call } = setup();
    vi.spyOn(service, 'status').mockImplementation(() => { throw new Error('private subject line'); });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(JSON.stringify(await call(CHANNELS.accountStatus))).not.toContain('private');
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
    log.mockRestore();
  });
  it('takes only the three looks', async () => {
    const { call } = setup();
    expect(await call(CHANNELS.appTheme)).toEqual({ ok: true, data: 'system' });
    expect(await call(CHANNELS.appSetTheme, { theme: 'dark' })).toEqual({ ok: true, data: 'dark' });
    for (const input of [undefined, {}, { theme: 'blue' }, { theme: 'dark', extra: 1 }, 'dark']) {
      expect(await call(CHANNELS.appSetTheme, input)).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
    }
  });
});

describe('appearance file', () => {
  const folder = () => mkdtempSync(join(tmpdir(), 'mailnest-theme-'));
  it('starts as the Windows look and remembers a choice', () => {
    const file = join(folder(), 'appearance.json');
    expect(readTheme(file)).toBe('system');
    expect(writeTheme(file, 'dark')).toBe(true);
    expect(readTheme(file)).toBe('dark');
    expect(writeTheme(file, 'light')).toBe(true);
    expect(readTheme(file)).toBe('light');
  });
  it('falls back to the Windows look when the file is damaged or strange', () => {
    const file = join(folder(), 'appearance.json');
    for (const text of ['', 'not json', '{"theme":"blue"}', '[]', 'null']) {
      writeFileSync(file, text);
      expect(readTheme(file)).toBe('system');
    }
  });
  it('says so when the choice cannot be saved', () => {
    expect(writeTheme(join(folder(), 'missing', 'appearance.json'), 'dark')).toBe(false);
  });
});

describe('app:// files', () => {
  const root = resolve('apps/desktop/src/renderer');
  it('serves files inside the app folder only', () => {
    expect(resolveAppFile(root, 'app://mailnest/')).toBe(resolve(root, 'index.html'));
    for (const url of ['app://mailnest/..%2f..%2fmain%2findex.js', 'app://mailnest/%2e%2e%5c%2e%2e%5cmain%5cindex.js', 'app://other/index.html', 'https://mailnest/index.html', 'app://mailnest/%00.html', 'app://mailnest/notes.txt', 'app://mailnest/%zz.html']) {
      expect(resolveAppFile(root, url)).toBeNull();
    }
  });
  it('sends a strict content policy', async () => {
    const response = await serveAppFile(root, new Request('app://mailnest/index.html'));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect((await serveAppFile(root, new Request('app://mailnest/missing.html'))).status).toBe(404);
  });
});
