export interface MailAddress {
  /** Display name exactly as sent. Never used as proof of identity. */
  name: string | null;
  address: string | null;
}

export interface AttachmentInfo {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

/** Where the provider files a message, besides the inbox and stars. */
export type MailLabel = 'snoozed' | 'sent' | 'draft' | 'purchase' | 'important' | 'scheduled' | 'spam' | 'bin';

/** List-level metadata. Body text is deliberately not part of this type. */
export interface MailMessage {
  accountId: string;
  id: string;
  threadId: string;
  from: MailAddress;
  to: string[];
  subject: string;
  /** Raw Date header, when the message had one. */
  headerDate: string | null;
  /** Time the provider received the message. Used for all sorting. */
  internalDateMs: number;
  snippet: string;
  unread: boolean;
  starred: boolean;
  inInbox: boolean;
  labels: MailLabel[];
  hasAttachments: boolean;
  /** Approximate size of the whole message, attachments included. */
  sizeBytes: number;
}

export type RuleMode = 'include' | 'exclude';

export type GroupRule =
  | { id: string; mode: RuleMode; kind: 'address'; address: string }
  | {
      id: string;
      mode: RuleMode;
      kind: 'domain';
      domain: string;
      includeSubdomains: boolean;
      /** When present, the subject must also contain one of these phrases. */
      subjectPhrases: string[];
    }
  /** A subject-only rule can suggest a group but never assign one. */
  | { id: string; mode: 'include'; kind: 'keyword'; phrases: string[] };

export interface MailGroup {
  id: string;
  name: string;
  rules: GroupRule[];
  /** Made by MailNest from the sender's domain, not by the person. */
  automatic?: boolean;
}

export interface Corrections {
  /** messageId -> groupId, chosen by the user. */
  manual: ReadonlyMap<string, string>;
  /** messageId -> groups the user removed this message from. */
  exclusions: ReadonlyMap<string, ReadonlySet<string>>;
}

export type Membership =
  | { source: 'manual'; groupId: string; reason: string }
  | { source: 'rule'; groupId: string; ruleId: string; reason: string }
  | { source: 'review'; groupId: null; candidateIds: string[]; reason: string }
  | { source: 'unassigned'; groupId: null; reason: string };
