import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Fetch, TokenSource } from '@mailnest/gmail-provider';
import { ProviderError } from '@mailnest/provider-contract';
import { z } from 'zod';
import { answerPage, answerPolicy, type AnswerKind } from './answer-page';

export interface GoogleEndpoints { authorize: string; token: string; revoke: string; gmail: string }

export const GOOGLE: GoogleEndpoints = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  gmail: 'https://gmail.googleapis.com/gmail/v1/users/me',
};

/** The only permission MailNest asks for. It cannot send, delete, label or mark mail as read. */
export const READ_ONLY = 'https://www.googleapis.com/auth/gmail.readonly';

const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
/** Renew early, so a token never runs out halfway through a request. */
const EARLY_MS = 60_000;

export type AuthProblem = 'cancelled' | 'denied' | 'timeout' | 'no_permission' | 'offline' | 'bad_client' | 'web_client' | 'bad_file' | 'storage' | 'failed';

export class AuthError extends Error {
  constructor(readonly problem: AuthProblem) {
    super(`Sign-in problem: ${problem}`);
    this.name = 'AuthError';
  }
}

export interface OAuthClient { id: string; secret: string | null }
export interface Tokens { refresh: string; access: string; expiresAtMs: number }

const clientFileSchema = z.object({
  installed: z.object({
    client_id: z.string().regex(/^[\w-]+\.apps\.googleusercontent\.com$/),
    client_secret: z.string().max(200).optional(),
  }),
});

/** Reads only the client ID and secret. Addresses in the file are ignored, so it cannot redirect a sign-in. */
export function parseClientFile(text: string): OAuthClient {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AuthError('bad_file');
  }
  const parsed = clientFileSchema.safeParse(json);
  if (parsed.success) return { id: parsed.data.installed.client_id, secret: parsed.data.installed.client_secret ?? null };
  throw new AuthError(typeof json === 'object' && json !== null && 'web' in json ? 'web_client' : 'bad_file');
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
});
const tokenErrorSchema = z.object({ error: z.string() });

type TokenAnswer = { ok: true; data: z.infer<typeof tokenSchema> } | { ok: false; error: string; status: number };

async function askForTokens(fetch: Fetch, url: string, client: OAuthClient, fields: Record<string, string>): Promise<TokenAnswer> {
  const body = new URLSearchParams({ client_id: client.id, ...(client.secret ? { client_secret: client.secret } : {}), ...fields });
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: 'offline', status: 0 };
  }
  const json: unknown = await response.json().catch(() => null);
  const parsed = tokenSchema.safeParse(json);
  if (response.ok && parsed.success) return { ok: true, data: parsed.data };
  const problem = tokenErrorSchema.safeParse(json);
  return { ok: false, error: problem.success ? problem.data.error : 'failed', status: response.status };
}

/** Waits on this computer only for the single answer that carries our random state value. */
async function waitForAnswer(state: string, signal: AbortSignal, timeoutMs: number): Promise<{ redirectUri: string; code: Promise<string>; close(): void; finish(signedIn: boolean): void }> {
  const server: Server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', () => reject(new AuthError('failed')));
    server.listen(0, '127.0.0.1', resolve);
  });
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  let close = () => {};
  // The tab that brought the code waits until MailNest knows whether signing in worked, so it never says welcome too early.
  let finish = (_signedIn: boolean) => {};
  let received = false;

  const code = new Promise<string>((resolve, reject) => {
    const cancel = () => reject(new AuthError('cancelled'));
    const timer = setTimeout(() => reject(new AuthError('timeout')), timeoutMs);
    signal.addEventListener('abort', cancel, { once: true });
    close = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      server.close();
      server.closeIdleConnections();
    };

    server.on('request', (request, response) => {
      const answer = (status: number, kind: AnswerKind) => {
        const nonce = randomBytes(18).toString('base64');
        response.writeHead(status, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': answerPolicy(nonce),
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          Connection: 'close',
        });
        response.end(answerPage(kind, nonce));
      };
      const url = URL.canParse(request.url ?? '', `http://${host}`) ? new URL(request.url!, `http://${host}`) : null;
      if (request.method !== 'GET' || request.headers.host !== host || url?.pathname !== '/') return answer(404, 'nothing');
      const given = Buffer.from(url.searchParams.get('state') ?? '');
      const expected = Buffer.from(state);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return answer(400, 'mismatch');
      // Only the first real answer counts.
      if (received) return answer(400, 'mismatch');
      received = true;

      const code = url.searchParams.get('code');
      if (code) {
        finish = (signedIn) => {
          finish = () => {};
          answer(200, signedIn ? 'welcome' : 'failed');
        };
        resolve(code);
      } else {
        const denied = url.searchParams.get('error') === 'access_denied';
        answer(200, denied ? 'denied' : 'failed');
        reject(new AuthError(denied ? 'denied' : 'failed'));
      }
    });
  });
  // The caller may close before reading the answer.
  code.catch(() => {});
  if (signal.aborted) { close(); throw new AuthError('cancelled'); }
  return { redirectUri: `http://${host}`, code, close: () => close(), finish: (signedIn) => finish(signedIn) };
}

export interface SignInOptions {
  client: OAuthClient;
  endpoints: GoogleEndpoints;
  fetch: Fetch;
  openBrowser(url: string): Promise<void>;
  signal: AbortSignal;
  timeoutMs?: number | undefined;
}

/** Google's sign-in for desktop apps: the user's own browser, PKCE, and a one-time answer on this computer. */
export async function signIn({ client, endpoints, fetch, openBrowser, signal, timeoutMs = SIGN_IN_TIMEOUT_MS }: SignInOptions): Promise<Tokens> {
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const answer = await waitForAnswer(state, signal, timeoutMs);
  let code: string;
  try {
    const url = new URL(endpoints.authorize);
    url.search = new URLSearchParams({
      client_id: client.id,
      redirect_uri: answer.redirectUri,
      response_type: 'code',
      scope: READ_ONLY,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    await openBrowser(url.href).catch(() => { throw new AuthError('failed'); });
    code = await answer.code;
  } finally {
    answer.close();
  }

  let signedIn = false;
  try {
    const result = await askForTokens(fetch, endpoints.token, client, {
      grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: answer.redirectUri,
    });
    if (signal.aborted) throw new AuthError('cancelled');
    if (!result.ok) {
      if (result.error === 'offline') throw new AuthError('offline');
      throw new AuthError(['invalid_client', 'unauthorized_client', 'deleted_client'].includes(result.error) ? 'bad_client' : 'failed');
    }
    const { access_token: access, refresh_token: refresh, expires_in: seconds, scope } = result.data;
    // Google lets people untick a permission and still finish signing in.
    if (scope !== undefined && !scope.split(' ').includes(READ_ONLY)) throw new AuthError('no_permission');
    if (!refresh) throw new AuthError('failed');
    signedIn = true;
    return { refresh, access, expiresAtMs: Date.now() + seconds * 1000 };
  } finally {
    answer.finish(signedIn);
  }
}

/** Hands out a working access token and renews it when needed. Access tokens stay in memory. */
export class GoogleTokens implements TokenSource {
  private pending: Promise<string> | null = null;

  constructor(private readonly client: OAuthClient, private tokens: Tokens, private readonly endpoints: GoogleEndpoints, private readonly fetch: Fetch) {}

  static saved(client: OAuthClient, refresh: string, endpoints: GoogleEndpoints, fetch: Fetch): GoogleTokens {
    return new GoogleTokens(client, { refresh, access: '', expiresAtMs: 0 }, endpoints, fetch);
  }

  replace(tokens: Tokens): void {
    this.tokens = tokens;
    this.pending = null;
  }

  invalidate(token: string): void {
    if (this.tokens.access === token) this.tokens = { ...this.tokens, expiresAtMs: 0 };
  }

  async accessToken(): Promise<string> {
    if (this.tokens.expiresAtMs - EARLY_MS > Date.now()) return this.tokens.access;
    // Many requests can find the token expired at once. They share one renewal.
    this.pending ??= this.renew().finally(() => { this.pending = null; });
    return this.pending;
  }

  /** Withdraws MailNest's access at Google. False when Google could not be reached or refused. */
  async revoke(): Promise<boolean> {
    try {
      const response = await this.fetch(this.endpoints.revoke, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: this.tokens.refresh }).toString(),
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  private async renew(): Promise<string> {
    const { refresh } = this.tokens;
    const result = await askForTokens(this.fetch, this.endpoints.token, this.client, { grant_type: 'refresh_token', refresh_token: refresh });
    if (!result.ok) {
      if (result.error === 'offline') throw new ProviderError('offline');
      if (result.error === 'invalid_grant') throw new ProviderError('signin');
      throw new ProviderError(result.status >= 500 || result.status === 429 ? 'busy' : 'setup');
    }
    // A new sign-in may have finished while this was running. Its tokens win.
    if (this.tokens.refresh === refresh) this.tokens = { refresh, access: result.data.access_token, expiresAtMs: Date.now() + result.data.expires_in * 1000 };
    return this.tokens.access;
  }
}
