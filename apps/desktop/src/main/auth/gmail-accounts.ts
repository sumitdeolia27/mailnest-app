import { GmailClient, GmailProvider, readEmail, type ClientOptions, type Fetch } from '@mailnest/gmail-provider';
import type { MailProvider } from '@mailnest/provider-contract';
import { AuthError, GoogleTokens, parseClientFile, signIn, type GoogleEndpoints, type OAuthClient } from './oauth';
import type { Vault } from './vault';

export interface GmailAccount { email: string; provider: MailProvider }

interface Options {
  vault: Vault;
  endpoints: GoogleEndpoints;
  fetch: Fetch;
  openBrowser(url: string): Promise<void>;
  /** The sign-in client built into this copy of MailNest. A file the person chose comes first. */
  builtInClient?: OAuthClient | null;
  /** Tests shorten waits here. */
  tuning?: Pick<ClientOptions, 'limiter' | 'sleep'> & { signInTimeoutMs?: number };
}

/** Owns the Google sign-in. Tokens never leave this folder of the code. */
export class GmailAccounts {
  private current: (GmailAccount & { tokens: GoogleTokens }) | null = null;

  constructor(private readonly options: Options) {}

  async hasClient(): Promise<boolean> {
    return (await this.options.vault.read()).client !== null || !!this.options.builtInClient;
  }

  async saveClient(fileText: string): Promise<void> {
    const client = parseClientFile(fileText);
    const { account } = await this.options.vault.read();
    await this.options.vault.write({ client, account });
  }

  /** Opens the account from last time, without any network use. */
  async resume(): Promise<GmailAccount | null> {
    const { client: chosen, account } = await this.options.vault.read();
    const client = chosen ?? this.options.builtInClient ?? null;
    if (!client || !account) return null;
    const { endpoints, fetch } = this.options;
    return this.open(account.email, GoogleTokens.saved(client, account.refreshToken, endpoints, fetch));
  }

  /** Signing in to the same account again keeps the same provider, so what is loaded stays loaded. */
  async connect(signal: AbortSignal): Promise<GmailAccount> {
    const { vault, endpoints, fetch, openBrowser, tuning } = this.options;
    const client = (await vault.read()).client ?? this.options.builtInClient ?? null;
    if (!client) throw new AuthError('bad_client');
    const fresh = await signIn({ client, endpoints, fetch, openBrowser, signal, timeoutMs: tuning?.signInTimeoutMs });
    const tokens = new GoogleTokens(client, fresh, endpoints, fetch);
    try {
      const email = await readEmail(this.api(tokens), signal);
      await vault.write({ client, account: { email, refreshToken: fresh.refresh } });
      if (this.current?.email === email) {
        this.current.tokens.replace(fresh);
        return this.current;
      }
      return this.open(email, tokens);
    } catch (error) {
      // Nothing was saved, so don't leave Google thinking MailNest is connected.
      if (this.current === null) await tokens.revoke();
      throw signal.aborted ? new AuthError('cancelled') : error;
    }
  }

  /** Forgets the account here first, then withdraws access at Google. The setup file is kept. */
  async disconnect(): Promise<{ revoked: boolean }> {
    const account = this.current;
    this.current = null;
    const { client } = await this.options.vault.read();
    // If Windows can't encrypt any more, the whole file goes: a saved sign-in must never survive this.
    await this.options.vault.write({ client, account: null }).catch(() => this.options.vault.clear());
    return { revoked: account ? await account.tokens.revoke() : false };
  }

  private open(email: string, tokens: GoogleTokens): GmailAccount {
    this.current = { email, tokens, provider: new GmailProvider(email, this.api(tokens)) };
    return this.current;
  }

  private api(tokens: GoogleTokens): GmailClient {
    const { endpoints, fetch, tuning } = this.options;
    return new GmailClient({ baseUrl: endpoints.gmail, tokens, fetch, limiter: tuning?.limiter, sleep: tuning?.sleep });
  }
}
