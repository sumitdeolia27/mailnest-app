import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { AuthError } from './oauth';

/** Encryption tied to this Windows user. */
export interface Cipher {
  available(): Promise<boolean>;
  encrypt(text: string): Promise<Buffer>;
  decrypt(data: Buffer): Promise<string>;
}

const contentsSchema = z.object({
  client: z.object({ id: z.string(), secret: z.string().nullable() }).nullable(),
  account: z.object({ email: z.string(), refreshToken: z.string() }).nullable(),
});
export type VaultContents = z.infer<typeof contentsSchema>;

/** One encrypted file. Nothing is ever written unencrypted: without encryption, saving fails. */
export class Vault {
  constructor(private readonly file: string, private readonly cipher: Cipher) {}

  /** A missing or unreadable vault counts as empty, so the worst case is signing in again. */
  async read(): Promise<VaultContents> {
    try {
      return contentsSchema.parse(JSON.parse(await this.cipher.decrypt(await readFile(this.file))));
    } catch {
      return { client: null, account: null };
    }
  }

  /** Deletes everything, including the sign-in file details. */
  async clear(): Promise<void> {
    await rm(this.file, { force: true });
  }

  async write(contents: VaultContents): Promise<void> {
    const partial = `${this.file}.new`;
    try {
      if (!(await this.cipher.available())) throw new AuthError('storage');
      const data = await this.cipher.encrypt(JSON.stringify(contents));
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(partial, data, { mode: 0o600 });
      await rename(partial, this.file);
    } catch {
      await rm(partial, { force: true }).catch(() => {});
      throw new AuthError('storage');
    }
  }
}
