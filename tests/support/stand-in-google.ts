import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GoogleEndpoints } from '../../apps/desktop/src/main/auth/oauth';

export const CLIENT_ID = '1234-standin.apps.googleusercontent.com';
export const CLIENT_FILE = JSON.stringify({ installed: { client_id: CLIENT_ID, client_secret: 'stand-in-secret', auth_uri: 'https://evil.example/auth', token_uri: 'https://evil.example/token' } });
export const EMAIL = 'tester@mailbox.example';
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

export interface StandInMessage {
  id: string;
  threadId?: string;
  from?: string;
  to?: string;
  subject?: string;
  snippet?: string;
  labelIds: string[];
  internalDate: number;
  purchase?: boolean;
  snoozed?: boolean;
  payload?: Record<string, unknown>;
}

interface Failure { match: RegExp; status: number; reason?: string; headers?: Record<string, string>; times: number }

const text = (value: string) => Buffer.from(value, 'utf8').toString('base64url');
export const textPart = (value: string, mimeType = 'text/plain', charset = 'utf-8') =>
  ({ mimeType, filename: '', headers: [{ name: 'Content-Type', value: `${mimeType}; charset=${charset}` }], body: { size: value.length, data: text(value) } });

/** Behaves like the parts of Google that MailNest uses, on this computer only. All of its mail is made up. */
export class StandInGoogle {
  readonly mail = new Map<string, StandInMessage>();
  readonly requests: { method: string; path: string; query: URLSearchParams }[] = [];
  readonly failures: Failure[] = [];
  readonly revoked: string[] = [];
  /** What the person does on Google's page. */
  decision: 'allow' | 'deny' | 'untick' = 'allow';
  email = EMAIL;
  refreshTokenWorks = true;
  oldestHistory = 1;
  refreshes = 0;
  /** Runs once, just before the given request is answered. */
  before: { match: RegExp; run(): void } | null = null;
  private history: { id: number; kind: 'messagesAdded' | 'messagesDeleted' | 'labelsAdded' | 'labelsRemoved'; messageId: string }[] = [];
  private lastHistory = 100;
  private readonly codes = new Map<string, { challenge: string; redirectUri: string }>();
  private access = new Set<string>();
  private readonly server = createServer((request, response) => {
    void this.answer(request).then(({ status, body, headers }) => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      response.end(typeof body === 'string' ? body : JSON.stringify(body));
    });
  });

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return this;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  get endpoints(): GoogleEndpoints {
    return { authorize: `${this.url}/authorize`, token: `${this.url}/token`, revoke: `${this.url}/revoke`, gmail: `${this.url}/gmail` };
  }

  /** Stands in for the person's browser: opens Google's page and follows it back. */
  browse = async (url: string): Promise<void> => {
    const page = await fetch(url, { redirect: 'manual' });
    const next = page.headers.get('location');
    if (next) void fetch(next).catch(() => {});
  };

  add(message: StandInMessage, logged = true): void {
    this.mail.set(message.id, message);
    if (logged) this.log('messagesAdded', message.id);
  }

  fill(count: number, startMs = Date.UTC(2026, 11, 20)): void {
    for (let index = 0; index < count; index += 1) {
      this.add({
        id: `m${index}`, labelIds: ['INBOX'], internalDate: startMs - index * 60_000,
        from: `Sender ${index % 7} <hello@shop${index % 7}.example>`, subject: `Message ${index}`, snippet: `Text of message ${index}`,
      }, false);
    }
  }

  label(messageId: string, add: string[], remove: string[] = []): void {
    const message = this.mail.get(messageId)!;
    message.labelIds = [...new Set([...message.labelIds.filter((label) => !remove.includes(label)), ...add])];
    if (add.length) this.log('labelsAdded', messageId);
    if (remove.length) this.log('labelsRemoved', messageId);
  }

  remove(messageId: string): void {
    this.mail.delete(messageId);
    this.log('messagesDeleted', messageId);
  }

  expireAccess(): void {
    this.access.clear();
  }

  fail(match: RegExp, status: number, reason?: string, times = 1, headers: Record<string, string> = {}): void {
    this.failures.push({ match, status, times, headers, ...(reason ? { reason } : {}) });
  }

  count(match: RegExp): number {
    return this.requests.filter((request) => match.test(request.path)).length;
  }

  private log(kind: 'messagesAdded' | 'messagesDeleted' | 'labelsAdded' | 'labelsRemoved', messageId: string): void {
    this.lastHistory += 1;
    this.history.push({ id: this.lastHistory, kind, messageId });
  }

  private async answer(request: IncomingMessage): Promise<{ status: number; body: unknown; headers?: Record<string, string> }> {
    const url = new URL(request.url!, this.url);
    const path = url.pathname;
    this.requests.push({ method: request.method!, path, query: url.searchParams });
    if (this.before?.match.test(path)) { const { run } = this.before; this.before = null; run(); }
    const failure = this.failures.find((item) => item.times > 0 && item.match.test(path + url.search));
    if (failure) {
      failure.times -= 1;
      return { status: failure.status, headers: failure.headers ?? {}, body: { error: { code: failure.status, message: 'private detail', errors: failure.reason ? [{ reason: failure.reason }] : [] } } };
    }
    if (path === '/authorize') return this.authorize(url.searchParams);
    if (path === '/token') return this.token(new URLSearchParams(await readAll(request)));
    if (path === '/revoke') { this.revoked.push(new URLSearchParams(await readAll(request)).get('token') ?? ''); return { status: 200, body: {} }; }
    if (!path.startsWith('/gmail/')) return { status: 404, body: {} };
    if (request.method !== 'GET') return { status: 405, body: {} };
    if (!this.access.has(request.headers.authorization?.replace('Bearer ', '') ?? '')) return { status: 401, body: { error: { code: 401, errors: [{ reason: 'authError' }] } } };
    return this.gmail(path.slice('/gmail'.length), url.searchParams);
  }

  private authorize(query: URLSearchParams) {
    const redirectUri = query.get('redirect_uri') ?? '';
    const valid = query.get('client_id') === CLIENT_ID && query.get('response_type') === 'code' && query.get('scope') === SCOPE
      && query.get('code_challenge_method') === 'S256' && /^http:\/\/127\.0\.0\.1:\d+$/.test(redirectUri);
    if (!valid) return { status: 400, body: { error: 'invalid_request' } };
    const back = new URL(redirectUri);
    back.searchParams.set('state', query.get('state') ?? '');
    if (this.decision === 'deny') back.searchParams.set('error', 'access_denied');
    else {
      const code = randomUUID();
      this.codes.set(code, { challenge: query.get('code_challenge') ?? '', redirectUri });
      back.searchParams.set('code', code);
    }
    return { status: 302, body: '', headers: { location: back.href } };
  }

  private token(form: URLSearchParams) {
    if (form.get('client_id') !== CLIENT_ID) return { status: 401, body: { error: 'invalid_client' } };
    const access = `access-${randomUUID()}`;
    if (form.get('grant_type') === 'refresh_token') {
      this.refreshes += 1;
      if (!this.refreshTokenWorks || !form.get('refresh_token')?.startsWith('refresh-')) return { status: 400, body: { error: 'invalid_grant' } };
      this.access.add(access);
      return { status: 200, body: { access_token: access, expires_in: 3599, scope: SCOPE, token_type: 'Bearer' } };
    }
    const issued = this.codes.get(form.get('code') ?? '');
    this.codes.delete(form.get('code') ?? '');
    const proof = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
    if (!issued || issued.challenge !== proof || issued.redirectUri !== form.get('redirect_uri')) return { status: 400, body: { error: 'invalid_grant' } };
    this.access.add(access);
    this.refreshTokenWorks = true;
    return { status: 200, body: { access_token: access, refresh_token: `refresh-${randomUUID()}`, expires_in: 3599, scope: this.decision === 'untick' ? 'openid' : SCOPE, token_type: 'Bearer' } };
  }

  private gmail(path: string, query: URLSearchParams): { status: number; body: unknown } {
    if (path === '/profile') return { status: 200, body: { emailAddress: this.email, messagesTotal: this.mail.size, historyId: String(this.lastHistory) } };
    if (path === '/messages') return { status: 200, body: this.list(query) };
    if (path === '/history') {
      const start = Number(query.get('startHistoryId'));
      if (start < this.oldestHistory) return { status: 404, body: { error: { code: 404, errors: [{ reason: 'notFound' }] } } };
      const records = this.history.filter((record) => record.id > start);
      const from = Number(query.get('pageToken') ?? 0);
      const page = records.slice(from, from + 3);
      return {
        status: 200,
        body: {
          ...(page.length ? { history: page.map((record) => ({ id: String(record.id), messages: [{ id: record.messageId }], [record.kind]: [{ message: { id: record.messageId } }] })) } : {}),
          historyId: String(this.lastHistory),
          ...(from + 3 < records.length ? { nextPageToken: String(from + 3) } : {}),
        },
      };
    }
    const attachment = /^\/messages\/([^/]+)\/attachments\/([^/]+)$/.exec(path);
    if (attachment) return { status: 200, body: { size: 5, data: text('Text kept apart') } };
    const message = this.mail.get(/^\/messages\/([^/]+)$/.exec(path)?.[1] ?? '');
    return message ? { status: 200, body: this.message(message, query) } : { status: 404, body: { error: { code: 404, errors: [{ reason: 'notFound' }] } } };
  }

  private list(query: URLSearchParams) {
    const q = query.get('q');
    const matches = [...this.mail.values()]
      .filter((message) => !message.labelIds.some((label) => label === 'SPAM' || label === 'TRASH'))
      .filter((message) => !q || (q === 'in:snoozed' ? message.snoozed : q === 'category:purchases' ? message.purchase : JSON.stringify(message.payload ?? {}).includes('attachmentId')))
      .sort((a, b) => b.internalDate - a.internalDate);
    const from = Number(query.get('pageToken') ?? 0);
    const size = Number(query.get('maxResults') ?? 100);
    const page = matches.slice(from, from + size);
    return {
      ...(page.length ? { messages: page.map(({ id, threadId }) => ({ id, threadId: threadId ?? id })) } : {}),
      ...(from + size < matches.length ? { nextPageToken: String(from + size) } : {}),
      resultSizeEstimate: matches.length,
    };
  }

  private message(message: StandInMessage, query: URLSearchParams) {
    const headers = [
      ['From', message.from], ['To', message.to ?? this.email], ['Subject', message.subject], ['Date', new Date(message.internalDate).toUTCString()],
    ].flatMap(([name, value]) => (value === undefined ? [] : [{ name, value }]));
    const body = query.get('format') === 'full' ? message.payload ?? textPart(`Body of ${message.id}`) : { mimeType: 'text/plain' };
    return {
      id: message.id, threadId: message.threadId ?? message.id, labelIds: message.labelIds, snippet: message.snippet ?? '',
      internalDate: String(message.internalDate), sizeEstimate: 2048, historyId: String(this.lastHistory), payload: { ...body, headers: [...headers, ...((body as { headers?: unknown[] }).headers ?? [])] },
    };
  }
}

async function readAll(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}
