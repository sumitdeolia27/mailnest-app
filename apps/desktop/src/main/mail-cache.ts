import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { ProviderState } from '@mailnest/provider-contract';
import type { Cipher } from './auth/vault';

/**
 * The list of loaded mail, kept so MailNest opens at once and works offline.
 * List details only (sender, subject, date, preview, labels). Never message text, and never a
 * subject or preview that may hold a one-time code. Encrypted by Windows like the sign-in.
 */
export interface MailCache {
  /** Null when nothing is saved for this account, or the file can't be read. */
  load(account: string): Promise<{ state: ProviderState; savedAtMs: number } | null>;
  save(account: string, state: ProviderState): Promise<void>;
  clear(): Promise<void>;
}

/** Far more than a year of mail for most people. */
export const MOST_CACHED = 50_000;

const text = (max: number) => z.string().max(max);
const messageSchema = z.object({
  accountId: text(320),
  id: text(200),
  threadId: text(200),
  from: z.object({ name: text(500).nullable(), address: text(320).nullable() }),
  to: z.array(text(320)).max(100),
  subject: text(2000),
  headerDate: text(200).nullable(),
  internalDateMs: z.number(),
  snippet: text(1000),
  unread: z.boolean(),
  starred: z.boolean(),
  inInbox: z.boolean(),
  labels: z.array(z.enum(['snoozed', 'sent', 'draft', 'purchase', 'important', 'scheduled', 'spam', 'bin'])).max(10),
  hasAttachments: z.boolean(),
  sizeBytes: z.number(),
});
const fileSchema = z.object({
  version: z.literal(1),
  account: text(320),
  savedAtMs: z.number(),
  state: z.object({
    cursor: text(100).nullable(),
    older: text(500).nullable(),
    pendingOlder: z.array(text(200)).max(1000).optional(),
    facts: z.record(z.string().max(40), z.array(text(200)).max(MOST_CACHED)),
    messages: z.array(messageSchema).max(MOST_CACHED),
    stale: z.array(text(200)).max(MOST_CACHED),
  }),
});

export class EncryptedMailCache implements MailCache {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly file: string, private readonly cipher: Cipher, private readonly now = () => Date.now()) {}

  async load(account: string): Promise<{ state: ProviderState; savedAtMs: number } | null> {
    await this.queue.catch(() => {});
    try {
      const saved = fileSchema.parse(JSON.parse(await this.cipher.decrypt(await readFile(this.file))));
      if (saved.account.toLocaleLowerCase() !== account.toLocaleLowerCase()) return null;
      return { state: saved.state, savedAtMs: saved.savedAtMs };
    } catch {
      return null;
    }
  }

  save(account: string, state: ProviderState): Promise<void> {
    const newest = [...state.messages].sort((a, b) => b.internalDateMs - a.internalDateMs).slice(0, MOST_CACHED);
    const write = async () => {
      if (!(await this.cipher.available())) throw new Error('Windows encryption isn’t available.');
      const data = await this.cipher.encrypt(JSON.stringify({ version: 1, account, savedAtMs: this.now(), state: { ...state, messages: newest } }));
      const partial = `${this.file}.new`;
      try {
        await mkdir(dirname(this.file), { recursive: true });
        await writeFile(partial, data, { mode: 0o600 });
        await rename(partial, this.file);
      } catch (error) {
        await rm(partial, { force: true }).catch(() => {});
        throw error;
      }
    };
    const next = this.queue.catch(() => {}).then(write);
    this.queue = next;
    return next;
  }

  async clear(): Promise<void> {
    await this.queue.catch(() => {});
    await rm(this.file, { force: true });
  }
}
