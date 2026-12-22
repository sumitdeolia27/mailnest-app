import type { AttachmentInfo, MailGroup, MailMessage, ViewKind } from '@mailnest/core';

export interface ProviderCapabilities {
  /** True only for an adapter that talks to a real mailbox. */
  live: boolean;
  /** Always false in this version: no adapter may change provider mail. */
  canModifyMail: false;
}

export interface MessageBody {
  messageId: string;
  text: string;
  attachments: AttachmentInfo[];
}

/** Receives mail as it arrives, so a long first load shows its first messages at once. */
export interface MailSink {
  apply(changes: { upserts: MailMessage[]; removedIds: string[] }): void;
  progress(done: number, total: number): void;
}

/**
 * What went wrong, in terms the app can act on.
 * signin: access expired or was withdrawn. setup: the owner's Google project needs a change.
 * busy: the provider asked us to slow down, or is having trouble.
 */
export type ProblemKind = 'offline' | 'signin' | 'setup' | 'busy' | 'failed';

export class ProviderError extends Error {
  constructor(readonly kind: ProblemKind) {
    super(`Provider problem: ${kind}`);
    this.name = 'ProviderError';
  }
}

/**
 * Where a provider stands, so the next start can continue instead of loading everything again.
 * Holds list details only, never message text.
 */
export interface ProviderState {
  /** The provider's place in its change log. */
  cursor: string | null;
  /** Where older mail continues. */
  older: string | null;
  /** Older messages already listed but not yet read. */
  pendingOlder?: string[];
  /** Message IDs that each provider search matched. */
  facts: Record<string, string[]>;
  messages: MailMessage[];
  /** Messages whose details were left out when saving, to be read again when online. */
  stale: string[];
}

/** What every mail provider offers. Nothing here can change mail at the provider. */
export interface MailProvider {
  readonly accountId: string;
  readonly capabilities: ProviderCapabilities;
  /** Views this provider can fill. Others are left out, not shown empty. */
  views(): ViewKind[];
  /** First load. Calling it again after a failure continues where it stopped. */
  load(sink: MailSink, signal: AbortSignal): Promise<void>;
  /** Brings what is loaded up to date. */
  sync(sink: MailSink, signal: AbortSignal): Promise<void>;
  hasOlder(): boolean;
  /** Reads older mail. With a limit, reads at most that many and reports no progress, for quiet background work. */
  loadOlder(sink: MailSink, signal: AbortSignal, limit?: number): Promise<void>;
  /** About how many messages the whole mailbox holds, when the provider knows. */
  mailboxSize?(): number | null;
  /** Fetched when a message is opened. Callers must not store it. */
  getBody(messageId: string): Promise<MessageBody | null>;
  starterGroups(): Promise<MailGroup[]>;
  /** Only providers whose mail can be kept between runs. */
  saveState?(): ProviderState;
  /** Shows saved mail at once. The next sync brings it up to date. */
  restoreState?(state: ProviderState, sink: MailSink): void;
}
