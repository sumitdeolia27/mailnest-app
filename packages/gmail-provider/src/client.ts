import { ProviderError } from '@mailnest/provider-contract';
import type { z } from 'zod';
import { QuotaLimiter } from './limiter';
import { errorSchema } from './schemas';

export interface TokenSource {
  accessToken(): Promise<string>;
  /** Called when Gmail refuses a token, so the next request asks for a new one. */
  invalidate(token: string): void;
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  baseUrl: string;
  tokens: TokenSource;
  fetch: Fetch;
  limiter?: QuotaLimiter | undefined;
  sleep?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
}

export interface RequestOptions {
  cost: number;
  /** The user is waiting: go first, and give up sooner. */
  urgent?: boolean;
  signal?: AbortSignal | undefined;
}

export type Params = Record<string, string | number | string[] | undefined>;

const SLOW_DOWN = ['rateLimitExceeded', 'userRateLimitExceeded', 'RATE_LIMIT_EXCEEDED'];
const NOT_SET_UP = ['accessNotConfigured', 'SERVICE_DISABLED', 'domainPolicy'];
const NO_ACCESS = ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'authError'];
const REQUEST_TIMEOUT_MS = 30_000;
const LONGEST_WAIT_MS = 32_000;

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(signal!.reason); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

/** Reads from the Gmail API. It can only send GET requests, so it has no way to change mail. */
export class GmailClient {
  private readonly limiter: QuotaLimiter;
  private readonly sleep: NonNullable<ClientOptions['sleep']>;

  constructor(private readonly options: ClientOptions) {
    this.limiter = options.limiter ?? new QuotaLimiter();
    this.sleep = options.sleep ?? wait;
  }

  /** Returns null when Gmail says the item does not exist. */
  async get<S extends z.ZodType>(path: string, params: Params, schema: S, request: RequestOptions): Promise<z.infer<S> | null> {
    const url = new URL(this.options.baseUrl + path);
    for (const [name, value] of Object.entries(params)) {
      for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) url.searchParams.append(name, String(item));
    }
    const attempts = request.urgent ? 3 : 6;
    let refreshed = false;

    for (let attempt = 0; ; attempt += 1) {
      request.signal?.throwIfAborted();
      const token = await this.options.tokens.accessToken();
      const response = await this.limiter.run(request.cost, !!request.urgent, () => this.send(url, token, request.signal));
      if (response?.ok) {
        const parsed = schema.safeParse(await response.json().catch(() => null));
        if (!parsed.success) throw new ProviderError('failed');
        return parsed.data;
      }
      if (response?.status === 404) return null;

      const reasons = response ? await readReasons(response) : [];
      const oneOf = (known: string[]) => reasons.some((reason) => known.includes(reason));
      if (response?.status === 401) {
        if (refreshed) throw new ProviderError('signin');
        refreshed = true;
        this.options.tokens.invalidate(token);
        continue;
      }
      if (response?.status === 403 && !oneOf(SLOW_DOWN)) {
        if (oneOf(NOT_SET_UP)) throw new ProviderError('setup');
        if (oneOf(NO_ACCESS)) throw new ProviderError('signin');
        throw new ProviderError(oneOf(['dailyLimitExceeded']) ? 'busy' : 'failed');
      }
      const temporary = !response || response.status === 403 || response.status === 429 || response.status >= 500;
      if (!temporary) throw new ProviderError('failed');
      // A lost connection gets one quick retry; waiting longer would only hide it.
      if (attempt + 1 >= attempts || (!response && attempt >= 1)) throw new ProviderError(response ? 'busy' : 'offline');
      const asked = Number(response?.headers.get('retry-after')) * 1000 || 0;
      await this.sleep(Math.min(LONGEST_WAIT_MS, Math.max(asked, 1000 * 2 ** attempt + Math.random() * 1000)), request.signal);
    }
  }

  /** Null means the request never got an answer. */
  private async send(url: URL, token: string, signal?: AbortSignal): Promise<Response | null> {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    try {
      return await this.options.fetch(url.href, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      signal?.throwIfAborted();
      return null;
    }
  }
}

async function readReasons(response: Response): Promise<string[]> {
  const parsed = errorSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) return [];
  const { errors, details } = parsed.data.error;
  return [...errors, ...details].flatMap((item) => (item.reason ? [item.reason] : []));
}
