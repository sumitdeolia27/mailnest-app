import { randomUUID } from 'node:crypto';
import {
  findCode, groupMail, HIDDEN_PREVIEW, inView, mayHoldCode, isEmptySearch, matchesSearch, projectRows, rulesFromDraft, VIEW_KINDS,
  type MailGroup, type MailMessage, type MailView, type Membership,
} from '@mailnest/core';
import { ProviderError, type MailProvider, type MailSink, type ProblemKind } from '@mailnest/provider-contract';
import type {
  AccountStatus, ErrorCode, GroupDraftRequest, GroupPreview, ListRequest, MailDetail, MailItem, MailListing,
} from '../shared/api';
import type { GmailAccount, GmailAccounts } from './auth/gmail-accounts';
import { AuthError } from './auth/oauth';
import type { GroupStore } from './group-store';
import { MOST_CACHED, type MailCache } from './mail-cache';
import { MAIL_PROBLEMS, SIGN_IN_PROBLEMS } from './problems';

export class ServiceError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
  }
}

type Job = 'load' | 'sync' | 'loadOlder';

/** Rows sent to the screen at a time. */
export const PAGE_SIZE = 50;
/** Messages sent inside one group row; the rest are a click away in the group's own view. */
export const GROUP_ROW_ITEMS = 200;
/** Older messages read in one quiet background step, small enough that a check for new mail never waits long. */
export const BACKFILL_STEP = 40;

interface Session {
  provider: MailProvider;
  email: string | null;
  messages: Map<string, MailMessage>;
  /** Groups the person made. */
  groups: MailGroup[];
  /** Groups MailNest found by sender domain, worked out again after every change. */
  auto: MailGroup[];
  automatic: boolean;
  /** Windows notifications for new mail. */
  notify: boolean;
  /** One-time codes shown in previews and notifications. They are never saved either way. */
  showCodes: boolean;
  manual: Map<string, string>;
  exclusions: Map<string, Set<string>>;
  /** Names the person gave automatic groups. */
  names: Map<string, string>;
  /** Automatic groups the person deleted. */
  hidden: Set<string>;
  membership: Map<string, Membership>;
  lastCheckedMs: number | null;
  closed: AbortController;
  /** One job at a time. Later requests wait for the one that is running. */
  job: Promise<void> | null;
  progress: { done: number; total: number } | null;
  problem: ProblemKind | null;
  /** Whether groups and corrections are kept on this computer. Null for the demo. */
  saved: 'saved' | 'failed' | null;
  /** The running job is the regular background check, which the screen doesn't show. */
  quiet: boolean;
  /** Keep every message in the mailbox, read quietly in the background. */
  everything: boolean;
  /** A check for new mail was due while another job ran. */
  syncWanted: boolean;
  backfill: ReturnType<typeof setTimeout> | null;
  /** A save of the mail list is waiting, so many small changes make one write. */
  mailSave: ReturnType<typeof setTimeout> | null;
}

export type Gmail = Pick<GmailAccounts, 'hasClient' | 'saveClient' | 'resume' | 'connect' | 'disconnect'>;

interface Options {
  createDemo(): MailProvider;
  gmail?: Gmail;
  /** Keeps groups between runs. Only Gmail groups are kept; the demo starts fresh each time. */
  store?: GroupStore;
  /** Keeps the loaded mail list between runs, so MailNest opens at once and works offline. */
  mailCache?: MailCache;
  /** Tests shorten the wait before the mail list is saved. */
  mailSaveMs?: number;
  /** Tests shorten the pause between background steps. */
  backfillGapMs?: number;
  /** Called when mail or the account changes without the interface asking. */
  onChange?(): void;
  pollMs?: number;
  /** Shows a desktop notification. Only called for new, unread inbox mail found by a check. */
  notify?(note: NewMailNote): void;
}

export interface NewMailNote { title: string; body: string }

const senderName = (message: MailMessage) => message.from.name?.trim() || message.from.address || 'Unknown sender';

/** How often Gmail is asked what changed. One quiet check is a single small request, well inside Gmail's limits. */
const POLL_MS = 15_000;
const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/**
 * Holds the open mailbox. It stays in memory, so mail is loaded again at each start, and groups and
 * corrections last until the app closes. M2 replaces the maps with SQLite behind these same methods.
 */
export class MailService {
  private session: Session | null = null;
  private signingIn: AbortController | null = null;
  private starting: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;
  /** The latest save. Tests wait for it. */
  saving: Promise<void> = Promise.resolve();

  constructor(private readonly options: Options) {}

  /** Reopens the Gmail account from last time, if there is one. */
  resume(): Promise<void> {
    this.starting = (async () => {
      const account = await this.options.gmail?.resume();
      if (account && !this.session) await this.openGmail(account);
    })().catch(() => {});
    return this.starting;
  }

  async status(): Promise<AccountStatus> {
    await this.starting;
    const { session } = this;
    return {
      mode: !session ? 'none' : session.provider.capabilities.live ? 'gmail' : 'demo',
      email: session?.email ?? null,
      automaticGroups: session?.automatic ?? false,
      groupsSaved: session?.saved ?? null,
      notifications: session?.notify ?? false,
      showCodes: session?.showCodes ?? false,
      keepAllMail: session?.everything ?? false,
      deletedGroups: session?.hidden.size ?? 0,
      allMail: session && session.everything && session.provider.saveState && session.provider.hasOlder() && session.messages.size < MOST_CACHED
        ? { saved: session.messages.size, total: session.provider.mailboxSize?.() ?? null }
        : null,
      clientReady: await this.options.gmail?.hasClient() ?? false,
      signingIn: this.signingIn !== null,
      working: !!session?.job && !session.quiet,
      progress: session?.progress ?? null,
      problem: session?.problem ? { kind: session.problem, message: MAIL_PROBLEMS[session.problem] } : null,
    };
  }

  async startDemo(): Promise<AccountStatus> {
    if (!this.session) {
      const session = await this.open(this.options.createDemo(), null);
      await this.run(session, 'load');
    }
    return this.status();
  }

  async leaveDemo(): Promise<AccountStatus> {
    if (this.session?.provider.capabilities.live) throw new ServiceError('invalid_request', 'The demo isn’t open.');
    this.close();
    return this.status();
  }

  async useClientFile(text: string): Promise<AccountStatus> {
    await this.signInStep(() => this.gmail().saveClient(text));
    return this.status();
  }

  /** Finishes when the person has answered Google in their browser. */
  async connect(): Promise<AccountStatus> {
    if (this.signingIn) throw new ServiceError('invalid_request', 'Sign-in is already open in your browser.');
    const signingIn = new AbortController();
    this.signingIn = signingIn;
    this.changed();
    try {
      const account = await this.signInStep(() => this.gmail().connect(signingIn.signal));
      if (this.session?.provider === account.provider) void this.run(this.session, 'sync');
      else await this.openGmail(account);
    } finally {
      this.signingIn = null;
      this.changed();
    }
    return this.status();
  }

  async cancelConnect(): Promise<AccountStatus> {
    this.signingIn?.abort();
    return this.status();
  }

  /** Clears everything held here. Mail in Gmail is not touched. */
  async disconnect(): Promise<{ revoked: boolean }> {
    this.signingIn?.abort();
    this.close();
    await this.saving.catch(() => {});
    await this.options.store?.clear().catch(() => {});
    await this.options.mailCache?.clear().catch(() => {});
    const result = await this.signInStep(() => this.gmail().disconnect());
    this.changed();
    return result;
  }

  /** One page of rows for the screen; without a page, the whole list. */
  list({ view, mode, search, page }: ListRequest): MailListing {
    const session = this.current();
    const { membership, provider } = session;
    const groups = this.allGroups(session);
    const all = [...session.messages.values()];
    const count = (target: MailView) => all.filter((message) => inView(message, membership.get(message.id), target)).length;

    let visible = all.filter((message) => inView(message, membership.get(message.id), view));
    if (search && !isEmptySearch(search)) {
      visible = visible.filter((message) => matchesSearch(this.shown(session, message), this.groupName(session, message.id), search));
    }
    const allRows = projectRows(visible, groups, membership, view.kind === 'group' ? 'individual' : mode);
    const paged = page !== undefined;
    const pageCount = Math.max(1, Math.ceil(allRows.length / PAGE_SIZE));
    const shownPage = paged ? Math.min(page, pageCount - 1) : 0;
    const rows = paged ? allRows.slice(shownPage * PAGE_SIZE, (shownPage + 1) * PAGE_SIZE) : allRows;
    const totals = new Map<string, { total: number; unread: number }>();
    for (const message of all) {
      const groupId = membership.get(message.id)?.groupId;
      if (!groupId || !inView(message, membership.get(message.id), { kind: 'all' })) continue;
      const entry = totals.get(groupId) ?? { total: 0, unread: 0 };
      entry.total += 1;
      if (message.unread && message.inInbox) entry.unread += 1;
      totals.set(groupId, entry);
    }

    return {
      rows: rows.map((row) => row.type === 'group'
        ? { type: 'group', key: row.key, groupId: row.groupId, name: row.name, unread: row.unread, count: row.messages.length, items: (paged ? row.messages.slice(0, GROUP_ROW_ITEMS) : row.messages).map((message) => this.item(session, message)) }
        : { type: 'single', key: row.key, item: this.item(session, row.message) }),
      messageCount: visible.length,
      rowCount: allRows.length,
      page: shownPage,
      pageSize: paged ? PAGE_SIZE : Math.max(1, allRows.length),
      views: provider.views(),
      counts: Object.fromEntries(VIEW_KINDS.map((kind) => [kind, count({ kind })])) as MailListing['counts'],
      groups: groups.map((group) => ({
        id: group.id,
        name: group.name,
        automatic: !!group.automatic,
        total: totals.get(group.id)?.total ?? 0,
        unread: totals.get(group.id)?.unread ?? 0,
      })),
      syncedCount: all.length,
      hasOlder: provider.hasOlder(),
      lastCheckedMs: session.lastCheckedMs,
    };
  }

  /** Reads the body for display. It is returned, never stored, and unread state does not change. */
  async get(messageId: string): Promise<MailDetail> {
    const session = this.current();
    const message = session.messages.get(messageId);
    if (!message) throw new ServiceError('not_found', 'This message is no longer available.');
    try {
      const body = await session.provider.getBody(messageId);
      if (!body) throw new ServiceError('not_found', 'This message is no longer available.');
      const current = session.messages.get(messageId) ?? message;
      // Found when the person opens the message, for the Copy button. Never kept.
      return { item: this.item(session, current), bodyText: body.text, attachments: body.attachments, code: findCode(current.subject, body.text) };
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      if (error.kind === 'signin') { session.problem = 'signin'; this.changed(); }
      throw new ServiceError('provider', MAIL_PROBLEMS[error.kind]);
    }
  }

  async sync(): Promise<{ added: number }> {
    const session = this.current();
    // A load that is already running finishes first; this check then starts from there.
    if (session.job) await session.job;
    const before = new Set(session.messages.keys());
    await this.run(session, 'sync');
    if (session.problem) throw new ServiceError('provider', MAIL_PROBLEMS[session.problem]);
    return { added: [...session.messages.keys()].filter((messageId) => !before.has(messageId)).length };
  }

  async loadOlder(): Promise<{ added: number }> {
    const session = this.current();
    if (session.job) await session.job;
    const before = session.messages.size;
    await this.run(session, 'loadOlder');
    if (session.problem) throw new ServiceError('provider', MAIL_PROBLEMS[session.problem]);
    return { added: session.messages.size - before };
  }

  /** The regular check while the app is open. Also called when the computer wakes up. */
  /** Asks Gmail what changed, unless it was asked within the last `unlessWithinMs`. */
  poll(unlessWithinMs = 0): void {
    const { session } = this;
    if (!session?.provider.capabilities.live || session.problem === 'signin') return;
    if (unlessWithinMs && session.lastCheckedMs && Date.now() - session.lastCheckedMs < unlessWithinMs) return;
    // A background step is running: the check comes straight after it.
    if (session.job) { session.syncWanted = true; return; }
    // Only asks Gmail what changed. The screen stays still unless something did.
    session.quiet = true;
    void this.run(session, 'sync');
  }

  preview(draft: GroupDraftRequest): GroupPreview {
    const session = this.current();
    const { rules, invalid } = rulesFromDraft(draft);
    const draftId = 'draft';
    const manual = new Map(session.manual);
    for (const messageId of draft.messageIds) manual.set(messageId, draftId);
    const next = this.sort(session, [...session.groups, { id: draftId, name: draft.name, rules }], { manual, exclusions: session.exclusions }).membership;

    const matched: MailMessage[] = [];
    const leaving = new Map<string, number>();
    let toReview = 0;
    for (const message of session.messages.values()) {
      const after = next.get(message.id)!;
      const before = this.groupName(session, message.id);
      if (after.groupId === draftId) matched.push(message);
      if (after.source === 'review' && after.candidateIds.includes(draftId)) toReview += 1;
      if (before && after.groupId !== session.membership.get(message.id)?.groupId) {
        leaving.set(before, (leaving.get(before) ?? 0) + 1);
      }
    }
    matched.sort((a, b) => b.internalDateMs - a.internalDateMs);
    return {
      matched: matched.length,
      examples: matched.slice(0, 4).map((message) => this.item(session, message)),
      leaving: [...leaving].map(([groupName, count]) => ({ groupName, count })),
      toReview,
      invalid,
      nameTaken: this.nameTaken(session, draft.name),
    };
  }

  create(draft: GroupDraftRequest): { groupId: string } {
    const session = this.current();
    const name = draft.name.trim();
    const { rules, invalid } = rulesFromDraft(draft);
    if (!name) throw new ServiceError('invalid_request', 'Give the group a name.');
    if (this.nameTaken(session, name)) {
      throw new ServiceError('invalid_request', `A group named “${name}” already exists.`);
    }
    if (invalid.length) throw new ServiceError('invalid_request', `Not a valid address or domain: ${invalid.join(', ')}`);
    if (!rules.length && !draft.messageIds.length) {
      throw new ServiceError('invalid_request', 'Add at least one sender address or domain.');
    }
    this.requireMessages(session, draft.messageIds);
    const groupId = randomUUID();
    session.groups.push({ id: groupId, name, rules });
    for (const messageId of draft.messageIds) session.manual.set(messageId, groupId);
    this.regroup(session);
    this.persist(session);
    return { groupId };
  }

  assign(messageIds: string[], groupId: string): { changed: number } {
    const session = this.current();
    if (!this.allGroups(session).some((group) => group.id === groupId)) {
      throw new ServiceError('not_found', 'That group no longer exists.');
    }
    this.requireMessages(session, messageIds);
    let changed = 0;
    for (const messageId of messageIds) {
      if (session.membership.get(messageId)?.groupId !== groupId) changed += 1;
      session.manual.set(messageId, groupId);
      session.exclusions.get(messageId)?.delete(groupId);
    }
    this.regroup(session);
    this.persist(session);
    return { changed };
  }

  /** Takes messages out of their current group and keeps later syncs from putting them back. */
  remove(messageIds: string[]): { changed: number } {
    const session = this.current();
    this.requireMessages(session, messageIds);
    let changed = 0;
    for (const messageId of messageIds) {
      const groupId = session.membership.get(messageId)?.groupId;
      if (!groupId) continue;
      changed += 1;
      session.manual.delete(messageId);
      const removedFrom = session.exclusions.get(messageId) ?? new Set<string>();
      session.exclusions.set(messageId, removedFrom.add(groupId));
    }
    this.regroup(session);
    this.persist(session);
    return { changed };
  }

  /** Renames a group in MailNest only. An automatic group keeps the new name from then on. */
  renameGroup(groupId: string, wanted: string): { name: string } {
    const session = this.current();
    const name = wanted.trim();
    if (!name) throw new ServiceError('invalid_request', 'Give the group a name.');
    const group = this.allGroups(session).find((each) => each.id === groupId);
    if (!group) throw new ServiceError('not_found', 'That group no longer exists.');
    if (this.allGroups(session).some((other) => other.id !== groupId && sameName(other.name, name))) {
      throw new ServiceError('invalid_request', `A group named “${name}” already exists.`);
    }
    if (group.automatic) session.names.set(groupId, name);
    else session.groups = session.groups.map((each) => (each.id === groupId ? { ...each, name } : each));
    this.regroup(session);
    this.persist(session);
    return { name };
  }

  /**
   * Removes a group from MailNest. Nothing changes in Gmail: its messages are listed on their own,
   * or in another group that matches them. A deleted automatic group is not made again.
   */
  deleteGroup(groupId: string): { released: number } {
    const session = this.current();
    const group = this.allGroups(session).find((each) => each.id === groupId);
    if (!group) throw new ServiceError('not_found', 'That group no longer exists.');
    let released = 0;
    for (const membership of session.membership.values()) if (membership.groupId === groupId) released += 1;
    if (group.automatic) {
      session.hidden.add(groupId);
      session.names.delete(groupId);
    } else {
      session.groups = session.groups.filter((each) => each.id !== groupId);
    }
    for (const [messageId, chosen] of session.manual) if (chosen === groupId) session.manual.delete(messageId);
    for (const [messageId, removedFrom] of session.exclusions) {
      if (removedFrom.delete(groupId) && !removedFrom.size) session.exclusions.delete(messageId);
    }
    this.regroup(session);
    this.persist(session);
    return { released };
  }

  /** Brings back every automatic group the person deleted. */
  restoreGroups(): { restored: number } {
    const session = this.current();
    const restored = session.hidden.size;
    session.hidden.clear();
    this.regroup(session);
    this.persist(session);
    this.changed();
    return { restored };
  }

  /** Turns automatic groups on or off. Groups the person made are not affected. */
  setAutomatic(on: boolean): AccountStatus['automaticGroups'] {
    const session = this.current();
    session.automatic = on;
    this.regroup(session);
    this.persist(session);
    this.changed();
    return on;
  }

  /** Keeps the whole mailbox, or only what is loaded now and new mail. */
  setKeepAll(on: boolean): boolean {
    const session = this.current();
    session.everything = on;
    this.persist(session);
    this.continueWork(session);
    this.changed();
    return on;
  }

  /** Shows or hides one-time codes in previews and notifications. */
  setShowCodes(on: boolean): boolean {
    const session = this.current();
    session.showCodes = on;
    this.persist(session);
    this.changed();
    return on;
  }

  /** Turns new-mail notifications on or off. */
  setNotifications(on: boolean): boolean {
    const session = this.current();
    session.notify = on;
    this.persist(session);
    this.changed();
    return on;
  }

  /** Stops background work and forgets the open mailbox. */
  close(): void {
    if (this.session?.mailSave) clearTimeout(this.session.mailSave);
    if (this.session?.backfill) clearTimeout(this.session.backfill);
    this.session?.closed.abort();
    this.session = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async openGmail(account: GmailAccount): Promise<void> {
    const session = await this.open(account.provider, account.email);
    const saved = await this.options.store?.load(account.email).catch(() => null);
    if (this.session !== session) return;
    if (saved) {
      session.groups = saved.groups;
      session.automatic = saved.automatic;
      session.notify = saved.notify ?? true;
      session.showCodes = saved.showCodes ?? false;
      session.everything = saved.everything ?? true;
      session.manual = new Map(saved.manual);
      session.exclusions = new Map(saved.exclusions.map(([messageId, groupIds]) => [messageId, new Set(groupIds)]));
      session.names = new Map(saved.names ?? []);
      session.hidden = new Set(saved.hidden ?? []);
    }
    session.saved = this.options.store ? 'saved' : null;
    const cached = await this.options.mailCache?.load(account.email).catch(() => null);
    if (this.session !== session) return;
    if (cached && session.provider.restoreState) {
      session.provider.restoreState(cached.state, this.sinkFor(session).sink);
      session.lastCheckedMs = cached.savedAtMs;
    }
    this.timer = setInterval(() => this.poll(), this.options.pollMs ?? POLL_MS);
    this.timer.unref?.();
    // With saved mail, only what changed since is asked for. Without, the newest mail is loaded.
    void this.run(session, cached ? 'sync' : 'load');
  }

  private async open(provider: MailProvider, email: string | null): Promise<Session> {
    const groups = await provider.starterGroups();
    this.close();
    this.session = {
      provider, email, groups, auto: [], automatic: provider.capabilities.live, notify: provider.capabilities.live, showCodes: false,
      messages: new Map(), manual: new Map(), exclusions: new Map(), names: new Map(), hidden: new Set(), membership: new Map(),
      lastCheckedMs: null, closed: new AbortController(), job: null, progress: null, problem: null, saved: null,
      quiet: false, mailSave: null, everything: provider.capabilities.live, syncWanted: false, backfill: null,
    };
    return this.session;
  }

  private run(session: Session, job: Job, step?: number): Promise<void> {
    const { closed, provider } = session;
    // Only a check after the first load can bring news. Loading older mail never does.
    const known = job === 'sync' && session.lastCheckedMs !== null ? new Set(session.messages.keys()) : null;
    // A background step hands its mail over once at the end, so a big mailbox is sorted once per step.
    const { sink, flush } = this.sinkFor(session, step !== undefined);
    session.job ??= (async () => {
      const hadProblem = session.problem;
      try {
        if (job === 'loadOlder') await provider.loadOlder(sink, closed.signal, step);
        else await provider[job](sink, closed.signal);
        session.problem = null;
        if (job !== 'loadOlder') session.lastCheckedMs = Date.now();
        if (known && !closed.signal.aborted) this.announce(session, known);
      } catch (error) {
        session.problem = error instanceof ProviderError ? error.kind : 'failed';
      }
      flush();
      const finishedLoad = session.progress !== null;
      session.job = null;
      session.quiet = false;
      session.progress = null;
      if (!session.problem) this.saveMail(session);
      if (!closed.signal.aborted && (finishedLoad || hadProblem !== session.problem || provider.capabilities.live)) this.changed();
      if (!closed.signal.aborted) this.continueWork(session);
    })();
    return session.job;
  }

  /** After each job: a due check for new mail first, then the next quiet step through older mail. */
  private continueWork(session: Session): void {
    if (session.backfill || session.job || session.closed.signal.aborted || this.session !== session) return;
    const { provider } = session;
    const due = session.syncWanted;
    const more = session.everything && !!provider.saveState && provider.hasOlder() && session.messages.size < MOST_CACHED && !session.problem;
    if (!due && !more) return;
    session.backfill = setTimeout(() => {
      session.backfill = null;
      if (session.job || session.closed.signal.aborted) return;
      session.quiet = true;
      if (session.syncWanted) {
        session.syncWanted = false;
        void this.run(session, 'sync');
      // Bigger steps for a bigger mailbox, so sorting it again after each step stays a small share of the time.
      } else void this.run(session, 'loadOlder', Math.min(BACKFILL_STEP * 4, Math.max(BACKFILL_STEP, Math.round(session.messages.size / 40))));
    }, due ? 0 : this.options.backfillGapMs ?? 250);
    session.backfill.unref?.();
  }

  private sinkFor(session: Session, batched = false): { sink: MailSink; flush(): void } {
    const { closed } = session;
    const waiting = { upserts: new Map<string, MailMessage>(), removed: new Set<string>() };
    const apply = (upserts: Iterable<MailMessage>, removedIds: Iterable<string>) => {
      if (closed.signal.aborted) return;
      let any = false;
      for (const message of upserts) { session.messages.set(message.id, message); any = true; }
      for (const messageId of removedIds) { session.messages.delete(messageId); any = true; }
      if (!any) return;
      // New mail can complete an automatic group, so everything is sorted again.
      this.regroup(session);
      this.changed();
      this.saveMail(session);
    };
    return {
      sink: {
        apply: ({ upserts, removedIds }) => {
          if (!batched) return apply(upserts, removedIds);
          for (const message of upserts) { waiting.upserts.set(message.id, message); waiting.removed.delete(message.id); }
          for (const messageId of removedIds) { waiting.removed.add(messageId); waiting.upserts.delete(messageId); }
        },
        progress: (done, total) => {
          session.progress = { done, total };
          if (!closed.signal.aborted) this.changed();
        },
      },
      flush: () => {
        if (batched) apply(waiting.upserts.values(), waiting.removed);
        waiting.upserts.clear();
        waiting.removed.clear();
      },
    };
  }

  /** Writes the mail list shortly after it changes. Only for Gmail, and only list details. */
  private saveMail(session: Session): void {
    const { mailCache } = this.options;
    const state = session.provider.saveState;
    if (!mailCache || !session.email || !state || session.mailSave) return;
    session.mailSave = setTimeout(() => {
      session.mailSave = null;
      if (session.closed.signal.aborted) return;
      this.saving = this.saving.catch(() => {}).then(() => mailCache.save(session.email!, state.call(session.provider))).catch(() => {});
      // While older mail streams in, the growing list is written every half minute rather than after each step.
    }, (this.options.mailSaveMs ?? 1500) * (session.quiet && session.everything ? 20 : 1));
    session.mailSave.unref?.();
  }

  /** Turns sign-in and Gmail failures into sentences for people. */
  private async signInStep<T>(step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (error) {
      if (error instanceof AuthError) throw new ServiceError(error.problem === 'cancelled' ? 'cancelled' : 'sign_in', SIGN_IN_PROBLEMS[error.problem]);
      if (error instanceof ProviderError) throw new ServiceError('sign_in', MAIL_PROBLEMS[error.kind]);
      throw error;
    }
  }

  private gmail(): Gmail {
    if (!this.options.gmail) throw new ServiceError('internal', 'Gmail isn’t available in this build.');
    return this.options.gmail;
  }

  private changed(): void {
    this.options.onChange?.();
  }

  private current(): Session {
    if (!this.session) throw new ServiceError('no_account', 'No mailbox is open.');
    return this.session;
  }

  private requireMessages(session: Session, messageIds: string[]): void {
    for (const messageId of messageIds) {
      const message = session.messages.get(messageId);
      if (!message) throw new ServiceError('not_found', 'One of these messages is no longer available.');
      if (message.labels.includes('spam') || message.labels.includes('bin')) {
        throw new ServiceError('invalid_request', 'Spam and deleted messages can’t be added to a group.');
      }
    }
  }

  /**
   * Says what arrived, by group and sender. A subject that may hold a one-time code is not shown,
   * because notifications can appear on the lock screen.
   */
  private announce(session: Session, known: Set<string>): void {
    const { notify } = this.options;
    if (!notify || !session.notify) return;
    const fresh = [...session.messages.values()]
      .filter((message) => !known.has(message.id) && message.unread && message.inInbox)
      .filter((message) => !message.labels.some((label) => label === 'sent' || label === 'draft' || label === 'spam' || label === 'bin'))
      .sort((a, b) => b.internalDateMs - a.internalDateMs);
    const [first] = fresh;
    if (!first) return;
    const place = (message: MailMessage) => this.groupName(session, message.id);
    if (fresh.length === 1) {
      const subject = first.subject.trim() || '(no subject)';
      const shown = session.showCodes || !mayHoldCode(subject) ? subject : 'Subject hidden because it may contain a code';
      const code = session.showCodes ? findCode(first.subject, first.snippet) : null;
      const text = code && !subject.includes(code) ? `${shown}\nCode ${code}` : shown;
      notify({ title: place(first) ?? senderName(first), body: place(first) ? `${senderName(first)}: ${text}` : text });
      return;
    }
    const sources = [...new Set(fresh.map((message) => place(message) ?? senderName(message)))];
    const listed = sources.slice(0, 3).join(', ') + (sources.length > 3 ? ` and ${sources.length - 3} more` : '');
    notify({ title: `${fresh.length} new messages`, body: `From ${listed}` });
  }

  /** Saves after every change the person makes. A failed save is shown in Settings, never hidden. */
  private persist(session: Session): void {
    const { store } = this.options;
    if (!store || !session.email || session.saved === null) return;
    this.saving = store.save({
      account: session.email,
      automatic: session.automatic,
      notify: session.notify,
      showCodes: session.showCodes,
      everything: session.everything,
      groups: session.groups,
      manual: [...session.manual],
      exclusions: [...session.exclusions].map(([messageId, groupIds]) => [messageId, [...groupIds]]),
      names: [...session.names],
      hidden: [...session.hidden],
    }).then(
      () => { session.saved = 'saved'; },
      () => { session.saved = 'failed'; },
    ).finally(() => this.changed());
  }

  private regroup(session: Session): void {
    const { auto, membership } = this.sort(session, session.groups, session);
    session.auto = auto;
    session.membership = membership;
  }

  private sort(session: Session, groups: MailGroup[], corrections: Pick<Session, 'manual' | 'exclusions'>) {
    return groupMail(session.messages.values(), groups, corrections, {
      automatic: session.automatic, owner: session.email, names: session.names, hidden: session.hidden,
    });
  }

  /** Names of the person's groups and the names they gave automatic groups. Other automatic names make way. */
  private nameTaken(session: Session, name: string): boolean {
    return session.groups.some((group) => sameName(group.name, name)) || [...session.names.values()].some((given) => sameName(given, name));
  }

  private allGroups(session: Session): MailGroup[] {
    return [...session.groups, ...session.auto];
  }

  private groupName(session: Session, messageId: string): string | null {
    const groupId = session.membership.get(messageId)?.groupId;
    return this.allGroups(session).find((group) => group.id === groupId)?.name ?? null;
  }

  /** The message as the screen may show it: a preview that may hold a code stays hidden unless the person chose otherwise. */
  private shown(session: Session, message: MailMessage): MailMessage {
    if (session.showCodes || !mayHoldCode(`${message.subject} ${message.snippet}`)) return message;
    return { ...message, snippet: HIDDEN_PREVIEW };
  }

  private item(session: Session, message: MailMessage): MailItem {
    const { accountId: _accountId, ...rest } = this.shown(session, message);
    const membership = session.membership.get(message.id)!;
    return {
      ...rest,
      groupId: membership.groupId,
      groupName: this.groupName(session, message.id),
      source: membership.source,
      reason: membership.reason,
    };
  }
}
