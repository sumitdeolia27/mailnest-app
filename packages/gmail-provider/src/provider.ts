import { HIDDEN_PREVIEW, mayHoldCode, VIEW_KINDS, type MailLabel, type MailMessage, type ViewKind } from '@mailnest/core';
import { ProviderError, type MailProvider, type MailSink, type MessageBody, type ProviderState } from '@mailnest/provider-contract';
import type { GmailClient, Params } from './client';
import { decodeWords, parseAddresses } from './headers';
import { attachmentSchema, historySchema, listSchema, messageSchema, profileSchema, type GmailMessage } from './schemas';
import { listAttachments, plainSnippet, readBody } from './text';

/** Gmail's price for each request, in quota units. */
const COST = { profile: 1, history: 2, list: 5, message: 20, body: 60 } as const;
const PAGE = 250;
const FIRST_LOAD = 500;
const BATCH = 20;
const MOST_RECIPIENTS = 50;

export { HIDDEN_PREVIEW };
export const HIDDEN_SUBJECT = 'Subject hidden until MailNest is online';

const LABELS: Record<string, MailLabel> = { SENT: 'sent', DRAFT: 'draft', IMPORTANT: 'important', SPAM: 'spam', TRASH: 'bin' };

/** Facts Gmail exposes through search instead of on each message. */
const SEARCHES = { snoozed: 'in:snoozed', purchase: 'category:purchases', attachment: 'has:attachment' } as const;
type SearchFact = keyof typeof SEARCHES;
const FACT_VIEWS: Partial<Record<ViewKind, SearchFact>> = { snoozed: 'snoozed', purchases: 'purchase' };
/** Scheduled mail has no documented search. Spam and deleted mail are not downloaded. */
const NOT_OFFERED: readonly ViewKind[] = ['scheduled', 'spam', 'bin'];

export class GmailProvider implements MailProvider {
  readonly capabilities = { live: true, canModifyMail: false } as const;
  private readonly known = new Map<string, MailMessage>();
  private readonly facts: Partial<Record<SearchFact, Set<string>>> = {};
  /** Everything before this point in Gmail's change log is already applied. */
  private cursor: string | null = null;
  private complete = false;
  private older: string | undefined;
  /** Older messages listed but not read yet, newest first. */
  private pendingOlder: string[] = [];
  private total: number | null = null;
  /** Only the message being read, and only in memory. */
  private opened: MessageBody | null = null;
  /** Saved messages to read again at the next sync, because their subject was not saved. */
  private stale = new Set<string>();
  /** Saved mail came without a place in the change log, so all of it is read again. */
  private recheck = false;

  constructor(readonly accountId: string, private readonly client: GmailClient) {}

  views(): ViewKind[] {
    return VIEW_KINDS.filter((kind) => {
      const fact = FACT_VIEWS[kind];
      return !NOT_OFFERED.includes(kind) && (!fact || !this.complete || !!this.facts[fact]);
    });
  }

  hasOlder(): boolean {
    return this.complete && (this.pendingOlder.length > 0 || !!this.older);
  }

  mailboxSize(): number | null {
    return this.total;
  }

  async starterGroups() {
    return [];
  }

  /** A subject that may hold a one-time code is not written to disk; it is read again online. */
  saveState(): ProviderState {
    const messages: MailMessage[] = [];
    const stale: string[] = [...this.stale];
    for (const message of this.known.values()) {
      // Previews are hidden when they arrive; checked again here for mail saved by an older version.
      const preview = mayHoldCode(`${message.subject} ${message.snippet}`) ? HIDDEN_PREVIEW : message.snippet;
      if (mayHoldCode(message.subject)) {
        messages.push({ ...message, subject: HIDDEN_SUBJECT, snippet: preview });
        stale.push(message.id);
      } else messages.push(preview === message.snippet ? message : { ...message, snippet: preview });
    }
    const facts = Object.fromEntries(Object.entries(this.facts).map(([fact, ids]) => [fact, [...ids]]));
    return { cursor: this.complete ? this.cursor : null, older: this.older ?? null, pendingOlder: [...this.pendingOlder], facts, messages, stale: [...new Set(stale)] };
  }

  restoreState(state: ProviderState, sink: MailSink): void {
    for (const message of state.messages) {
      const snippet = mayHoldCode(`${message.subject} ${message.snippet}`) ? HIDDEN_PREVIEW : message.snippet;
      this.known.set(message.id, { ...message, snippet, accountId: this.accountId });
    }
    for (const fact of Object.keys(SEARCHES) as SearchFact[]) if (state.facts[fact]) this.facts[fact] = new Set(state.facts[fact]);
    this.stale = new Set(state.stale.filter((id) => this.known.has(id)));
    this.cursor = state.cursor;
    this.older = state.older ?? undefined;
    this.pendingOlder = (state.pendingOlder ?? []).filter((id) => !this.known.has(id));
    // Without a place in the change log, the next sync checks everything again, keeping what is shown meanwhile.
    this.complete = state.cursor !== null;
    this.recheck = state.cursor === null && this.known.size > 0;
    sink.apply({ upserts: [...this.known.values()], removedIds: [] });
  }

  async load(sink: MailSink, signal: AbortSignal): Promise<void> {
    if (this.recheck) {
      await this.rebuild(sink, signal);
      this.recheck = false;
      this.complete = true;
      return this.sync(sink, signal);
    }
    // The starting point is taken before listing, so mail that arrives during the load is replayed after it.
    this.cursor ??= (await this.profile(signal)).historyId;
    const ids = await this.listIds(FIRST_LOAD, signal);
    await this.refreshFacts(ids.length, signal);
    const wanted = [...new Set([...ids, ...(this.facts.snoozed ?? [])])];
    await this.fetch(wanted.filter((id) => !this.known.has(id)), sink, signal, wanted.length);
    this.complete = true;
    await this.sync(sink, signal);
  }

  async sync(sink: MailSink, signal: AbortSignal): Promise<void> {
    if (!this.complete || !this.cursor) return this.load(sink, signal);
    const changed = new Set<string>();
    const removed = new Set<string>();
    let latest = this.cursor;
    let pageToken: string | undefined;
    do {
      const page = await this.client.get('/history', { startHistoryId: this.cursor, maxResults: 500, pageToken }, historySchema, { cost: COST.history, signal });
      if (!page) return this.rebuild(sink, signal);
      for (const record of page.history) {
        for (const { message } of record.messagesAdded) changed.add(message.id);
        // A label change on mail that was never loaded says nothing about what is on screen.
        for (const { message } of [...record.labelsAdded, ...record.labelsRemoved]) if (this.known.has(message.id)) changed.add(message.id);
        for (const { message } of record.messagesDeleted) removed.add(message.id);
      }
      latest = page.historyId;
      pageToken = page.nextPageToken;
    } while (pageToken);

    for (const id of removed) changed.delete(id);
    for (const id of this.stale) if (!removed.has(id)) changed.add(id);
    if (changed.size) await this.refreshFacts(this.known.size + changed.size, signal);
    this.drop([...removed], sink);
    await this.fetch([...changed], sink, signal);
    this.stale.clear();
    if (changed.size) this.reapplyFacts(sink);
    // Saved last: if anything above failed, the same changes are read again next time.
    this.cursor = latest;
  }

  async loadOlder(sink: MailSink, signal: AbortSignal, limit = Infinity): Promise<void> {
    if (!this.hasOlder()) return;
    if (this.total === null) await this.profile(signal);
    this.pendingOlder = this.pendingOlder.filter((id) => !this.known.has(id));
    if (!this.pendingOlder.length) {
      const page = await this.listPage({ pageToken: this.older }, signal);
      // Searches first: if they fail, nothing has moved on and the same page is listed again.
      await this.refreshFacts(this.known.size + page.messages.length, signal);
      this.pendingOlder = page.messages.map(({ id }) => id).filter((id) => !this.known.has(id));
      this.older = page.nextPageToken;
    }
    const batch = this.pendingOlder.slice(0, limit);
    await this.fetch(batch, sink, signal, limit === Infinity ? batch.length : 0);
    this.pendingOlder = this.pendingOlder.filter((id) => !this.known.has(id) && !batch.includes(id));
  }

  async getBody(messageId: string): Promise<MessageBody | null> {
    if (this.opened?.messageId === messageId) return this.opened;
    const path = `/messages/${encodeURIComponent(messageId)}`;
    const message = await this.client.get(path, { format: 'full' }, messageSchema, { cost: COST.body, urgent: true });
    if (!message) return null;
    const payload = message.payload ?? {};
    const text = await readBody(payload, async (attachmentId) => {
      const part = await this.client.get(`${path}/attachments/${encodeURIComponent(attachmentId)}`, {}, attachmentSchema, { cost: COST.message, urgent: true });
      return part?.data ?? null;
    });
    this.opened = { messageId, text, attachments: listAttachments(payload) };
    return this.opened;
  }

  /** Gmail no longer has our place in its change log, so everything loaded is checked again. */
  /**
   * Gmail no longer has our place in its change log. Listing is cheap, reading is not, so everything
   * is listed to find what was deleted, but only the newest mail and mail not seen before is read again.
   * Older saved mail keeps its details, which may miss a change such as being read elsewhere.
   */
  private async rebuild(sink: MailSink, signal: AbortSignal): Promise<void> {
    const cursor = (await this.profile(signal)).historyId;
    // With every older message already here, everything is listed (cheap), so nothing old is dropped by mistake.
    const whole = this.known.size > FIRST_LOAD && !this.older && !this.pendingOlder.length;
    const ids = await this.listIds(whole ? Infinity : Math.max(FIRST_LOAD, this.known.size), signal);
    await this.refreshFacts(ids.length, signal);
    const wanted = new Set([...ids, ...(this.facts.snoozed ?? [])]);
    this.drop([...this.known.keys()].filter((id) => !wanted.has(id)), sink);
    this.pendingOlder = [];
    const newest = new Set(ids.slice(0, FIRST_LOAD));
    const read = [...wanted].filter((id) => newest.has(id) || !this.known.has(id) || this.stale.has(id));
    await this.fetch(read, sink, signal, read.length);
    this.reapplyFacts(sink);
    this.stale.clear();
    this.cursor = cursor;
  }

  private async profile(signal: AbortSignal) {
    const profile = await this.client.get('/profile', {}, profileSchema, { cost: COST.profile, signal });
    if (!profile) throw new ProviderError('failed');
    this.total = profile.messagesTotal ?? this.total;
    return profile;
  }

  private async listPage(params: Params, signal: AbortSignal) {
    // Gmail leaves out spam and deleted mail unless asked, and MailNest does not ask.
    return await this.client.get('/messages', { maxResults: PAGE, ...params }, listSchema, { cost: COST.list, signal })
      ?? { messages: [], nextPageToken: undefined };
  }

  private async listIds(target: number, signal: AbortSignal): Promise<string[]> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.listPage({ pageToken }, signal);
      ids.push(...page.messages.map(({ id }) => id));
      pageToken = page.nextPageToken;
    } while (pageToken && ids.length < target);
    this.older = pageToken;
    return ids;
  }

  /** The newest `count` matches are enough: the loaded mail cannot hold more matches than messages. */
  private async refreshFacts(count: number, signal: AbortSignal): Promise<void> {
    await Promise.all((Object.keys(SEARCHES) as SearchFact[]).map(async (fact) => {
      const ids = new Set<string>();
      let pageToken: string | undefined;
      try {
        do {
          const page = await this.listPage({ q: SEARCHES[fact], pageToken }, signal);
          for (const { id } of page.messages) ids.add(id);
          pageToken = page.nextPageToken;
        } while (pageToken && ids.size < count);
        this.facts[fact] = ids;
      } catch (error) {
        // Gmail refused this search. The view is left out instead of being shown empty.
        if (error instanceof ProviderError && error.kind === 'failed') delete this.facts[fact];
        else throw error;
      }
    }));
  }

  /** Reads the newest first and hands them over in small batches. A total turns on progress reports. */
  private async fetch(ids: string[], sink: MailSink, signal: AbortSignal, total = 0): Promise<void> {
    const already = total - ids.length;
    if (total) sink.progress(already, total);
    for (let index = 0; index < ids.length; index += BATCH) {
      const batch = ids.slice(index, index + BATCH);
      const found = await Promise.all(batch.map((id) => this.client.get(
        `/messages/${encodeURIComponent(id)}`,
        { format: 'metadata', metadataHeaders: ['From', 'To', 'Subject', 'Date'] },
        messageSchema,
        { cost: COST.message, signal },
      )));
      signal.throwIfAborted();
      const upserts = found.filter((message) => message !== null).map((message) => this.toMessage(message));
      for (const message of upserts) this.known.set(message.id, message);
      sink.apply({ upserts, removedIds: [] });
      this.drop(batch.filter((_id, position) => found[position] === null), sink);
      if (total) sink.progress(already + index + batch.length, total);
    }
  }

  private drop(ids: string[], sink: MailSink): void {
    const removedIds = ids.filter((id) => this.known.delete(id));
    if (removedIds.length) sink.apply({ upserts: [], removedIds });
  }

  private factsFor(id: string, labels: MailLabel[]): Pick<MailMessage, 'labels' | 'hasAttachments'> {
    const kept: MailLabel[] = labels.filter((label) => label !== 'snoozed' && label !== 'purchase');
    if (this.facts.snoozed?.has(id)) kept.push('snoozed');
    if (this.facts.purchase?.has(id)) kept.push('purchase');
    return { labels: kept, hasAttachments: this.facts.attachment?.has(id) ?? false };
  }

  /** A refreshed search can say something new about messages that were not fetched again. */
  private reapplyFacts(sink: MailSink): void {
    const upserts: MailMessage[] = [];
    for (const message of this.known.values()) {
      const next = this.factsFor(message.id, message.labels);
      if (next.hasAttachments === message.hasAttachments && next.labels.join() === message.labels.join()) continue;
      upserts.push({ ...message, ...next });
    }
    for (const message of upserts) this.known.set(message.id, message);
    if (upserts.length) sink.apply({ upserts, removedIds: [] });
  }

  private toMessage(message: GmailMessage): MailMessage {
    const header = (name: string) => message.payload?.headers?.find((item) => item.name.toLowerCase() === name)?.value;
    const subject = decodeWords(header('subject') ?? '');
    const snippet = plainSnippet(message.snippet);
    const has = (label: string) => message.labelIds.includes(label);
    return {
      accountId: this.accountId,
      id: message.id,
      threadId: message.threadId,
      from: parseAddresses(header('from') ?? '')[0] ?? { name: null, address: null },
      to: parseAddresses(header('to') ?? '').flatMap(({ address }) => (address ? [address] : [])).slice(0, MOST_RECIPIENTS),
      subject,
      headerDate: header('date') ?? null,
      internalDateMs: message.internalDate,
      // Held in memory only. The screen hides it unless the person chose to see codes; saveState never writes it.
      snippet,
      unread: has('UNREAD'),
      starred: has('STARRED'),
      inInbox: has('INBOX'),
      ...this.factsFor(message.id, message.labelIds.flatMap((label) => LABELS[label] ?? [])),
      sizeBytes: message.sizeEstimate,
    };
  }
}

/** Asks Gmail which account a sign-in belongs to. */
export async function readEmail(client: GmailClient, signal: AbortSignal): Promise<string> {
  const profile = await client.get('/profile', {}, profileSchema, { cost: COST.profile, urgent: true, signal });
  if (!profile) throw new ProviderError('failed');
  return profile.emailAddress;
}
