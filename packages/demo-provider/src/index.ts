import { VIEW_KINDS, type AttachmentInfo, type MailGroup, type MailLabel, type MailMessage } from '@mailnest/core';
import type { MailProvider, MessageBody } from '@mailnest/provider-contract';
// A copy of the brief's 05-demo/demo-mail.json, kept here so the code folder stands on its own.
import base from './demo-mail.json';
import extra from './extra-mail.json';

export const DEMO_ACCOUNT_ID = 'demo';
const DEMO_RECIPIENT = 'you@mailbox.example';
const SNIPPET_LENGTH = 140;
const SENDER_NAMES: Record<string, string | undefined> = extra.senderNames;
const LABELS = extra.labels as Record<string, MailLabel[] | undefined>;

interface FixtureMessage {
  id: string;
  threadId: string;
  fromName?: string;
  from: string;
  to?: string;
  subject: string;
  receivedAt?: string;
  unread: boolean;
  starred?: boolean;
  inInbox?: boolean;
  labels?: MailLabel[];
  body: string;
  attachments?: AttachmentInfo[];
}

const EXTRA_MESSAGES = extra.messages as FixtureMessage[];

function toMessage(item: FixtureMessage, receivedMs: number): MailMessage {
  return {
    accountId: DEMO_ACCOUNT_ID,
    id: item.id,
    threadId: item.threadId,
    from: { name: item.fromName ?? SENDER_NAMES[item.from] ?? null, address: item.from },
    to: [item.to ?? DEMO_RECIPIENT],
    subject: item.subject,
    headerDate: item.receivedAt ?? null,
    internalDateMs: receivedMs,
    snippet: item.body.length > SNIPPET_LENGTH ? `${item.body.slice(0, SNIPPET_LENGTH).trimEnd()}…` : item.body,
    unread: item.unread,
    starred: item.starred ?? false,
    inInbox: item.inInbox ?? true,
    labels: item.labels ?? LABELS[item.id] ?? [],
    hasAttachments: !!item.attachments?.length,
    sizeBytes: item.body.length + (item.attachments ?? []).reduce((total, file) => total + file.sizeBytes, 0),
  };
}

export interface DemoOptions {
  /** Leave out the extra messages and use only demo-mail.json. */
  baseOnly?: boolean;
  now?: () => number;
}

/** Serves fictional mail from memory. Uses no network and never claims to be connected. */
export function createDemoProvider({ baseOnly = false, now = Date.now }: DemoOptions = {}): MailProvider {
  const stored: FixtureMessage[] = baseOnly ? base.messages : [...base.messages, ...EXTRA_MESSAGES];
  const waiting: FixtureMessage[] = [...extra.arrivals];
  const everything = new Map([...stored, ...waiting].map((item) => [item.id, item]));

  return {
    accountId: DEMO_ACCOUNT_ID,
    capabilities: { live: false, canModifyMail: false },
    views: () => [...VIEW_KINDS],
    async load(sink) {
      sink.apply({ upserts: stored.map((item) => toMessage(item, Date.parse(item.receivedAt!))), removedIds: [] });
    },
    hasOlder: () => false,
    async loadOlder() {},
    async getBody(messageId): Promise<MessageBody | null> {
      const item = everything.get(messageId);
      return item ? { messageId, text: item.body, attachments: item.attachments ?? [] } : null;
    },
    async sync(sink) {
      const next = waiting.shift();
      if (next) sink.apply({ upserts: [toMessage(next, now())], removedIds: [] });
    },
    async starterGroups(): Promise<MailGroup[]> {
      return base.groups.map((group) => ({
        id: group.id,
        name: group.name,
        rules: group.domains.map((domain, index) => ({
          id: `${group.id}-r${index + 1}`,
          mode: 'include' as const,
          kind: 'domain' as const,
          domain,
          includeSubdomains: false,
          subjectPhrases: [],
        })),
      }));
    },
  };
}
