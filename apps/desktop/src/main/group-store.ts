import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { MailGroup } from '@mailnest/core';
import type { Cipher } from './auth/vault';

/**
 * Keeps the person's groups, their corrections and the automatic-groups switch between runs.
 * Holds no mail: only group names, sender rules and Gmail's message IDs. Encrypted like the sign-in.
 */
export interface SavedGroups {
  account: string;
  automatic: boolean;
  notify?: boolean;
  showCodes?: boolean;
  everything?: boolean;
  groups: MailGroup[];
  manual: [string, string][];
  exclusions: [string, string[]][];
  /** Names the person gave automatic groups. */
  names?: [string, string][];
  /** Automatic groups the person deleted. */
  hidden?: string[];
}

/** Far more than anyone corrects by hand. Older entries go first. */
export const MOST_CORRECTIONS = 20_000;
/** Renamed or deleted automatic groups kept. Older entries go first. */
export const MOST_GROUPS = 5_000;

const id = z.string().min(1).max(200);
const ruleSchema = z.discriminatedUnion('kind', [
  z.object({ id, mode: z.enum(['include', 'exclude']), kind: z.literal('address'), address: z.string().max(320) }),
  z.object({
    id, mode: z.enum(['include', 'exclude']), kind: z.literal('domain'), domain: z.string().max(253),
    includeSubdomains: z.boolean(), subjectPhrases: z.array(z.string().max(200)).max(50),
  }),
  z.object({ id, mode: z.literal('include'), kind: z.literal('keyword'), phrases: z.array(z.string().max(200)).max(50) }),
]);
const savedSchema = z.object({
  version: z.literal(1),
  account: z.string().max(320),
  automatic: z.boolean(),
  notify: z.boolean().optional(),
  showCodes: z.boolean().optional(),
  everything: z.boolean().optional(),
  groups: z.array(z.object({ id, name: z.string().min(1).max(60), rules: z.array(ruleSchema).max(200) })).max(500),
  manual: z.array(z.tuple([id, id])).max(MOST_CORRECTIONS),
  exclusions: z.array(z.tuple([id, z.array(id).max(500)])).max(MOST_CORRECTIONS),
  names: z.array(z.tuple([id, z.string().min(1).max(60)])).max(MOST_GROUPS).optional(),
  hidden: z.array(id).max(MOST_GROUPS).optional(),
});

export interface GroupStore {
  /** Null when nothing is saved for this account, or the file can't be read. */
  load(account: string): Promise<SavedGroups | null>;
  save(saved: SavedGroups): Promise<void>;
  clear(): Promise<void>;
}

export class EncryptedGroupStore implements GroupStore {
  /** Saves run one after another, so an older state never lands after a newer one. */
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly file: string, private readonly cipher: Cipher) {}

  async load(account: string): Promise<SavedGroups | null> {
    await this.queue.catch(() => {});
    try {
      const { version: _version, ...saved } = savedSchema.parse(JSON.parse(await this.cipher.decrypt(await readFile(this.file))));
      return saved.account.toLocaleLowerCase() === account.toLocaleLowerCase() ? saved : null;
    } catch {
      return null;
    }
  }

  save(saved: SavedGroups): Promise<void> {
    const trimmed = {
      ...saved,
      manual: saved.manual.slice(-MOST_CORRECTIONS),
      exclusions: saved.exclusions.slice(-MOST_CORRECTIONS),
      ...(saved.names && { names: saved.names.slice(-MOST_GROUPS) }),
      ...(saved.hidden && { hidden: saved.hidden.slice(-MOST_GROUPS) }),
    };
    const write = async () => {
      if (!(await this.cipher.available())) throw new Error('Windows encryption isn’t available.');
      const data = await this.cipher.encrypt(JSON.stringify({ version: 1, ...trimmed }));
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
