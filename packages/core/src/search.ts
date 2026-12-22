import type { MailLabel, MailMessage, Membership } from './models';

export interface SearchCriteria {
  /** Free text from the search bar: group name, subject or sender. */
  text: string;
  from: string;
  to: string;
  subject: string;
  words: string;
  without: string;
  afterMs: number | null;
  beforeMs: number | null;
  hasAttachment: boolean;
  /** Exclusive limits, matching “greater than” and “less than”. */
  overBytes: number | null;
  underBytes: number | null;
}

export const EMPTY_SEARCH: SearchCriteria = {
  text: '', from: '', to: '', subject: '', words: '', without: '',
  afterMs: null, beforeMs: null, hasAttachment: false, overBytes: null, underBytes: null,
};

export function isEmptySearch(criteria: SearchCriteria): boolean {
  const { text, from, to, subject, words, without, afterMs, beforeMs, hasAttachment, overBytes, underBytes } = criteria;
  return ![text, from, to, subject, words, without].some((value) => value.trim())
    && [afterMs, beforeMs, overBytes, underBytes].every((limit) => limit === null) && !hasAttachment;
}

const terms = (value: string) => value.toLocaleLowerCase().split(/\s+/).filter(Boolean);
const containsAll = (haystack: string, needles: string[]) => needles.every((needle) => haystack.includes(needle));

export function matchesSearch(message: MailMessage, groupName: string | null, criteria: SearchCriteria): boolean {
  const sender = `${message.from.name ?? ''} ${message.from.address ?? ''}`.toLocaleLowerCase();
  const subject = message.subject.toLocaleLowerCase();
  const content = `${subject} ${sender} ${message.snippet.toLocaleLowerCase()}`;

  if (!containsAll(`${groupName?.toLocaleLowerCase() ?? ''} ${subject} ${sender}`, terms(criteria.text))) return false;
  if (!containsAll(sender, terms(criteria.from))) return false;
  if (!containsAll(message.to.join(' ').toLocaleLowerCase(), terms(criteria.to))) return false;
  if (!containsAll(subject, terms(criteria.subject))) return false;
  if (!containsAll(content, terms(criteria.words))) return false;
  if (terms(criteria.without).some((term) => content.includes(term))) return false;
  if (criteria.afterMs !== null && message.internalDateMs < criteria.afterMs) return false;
  if (criteria.beforeMs !== null && message.internalDateMs >= criteria.beforeMs) return false;
  if (criteria.overBytes !== null && message.sizeBytes <= criteria.overBytes) return false;
  if (criteria.underBytes !== null && message.sizeBytes >= criteria.underBytes) return false;
  return !criteria.hasAttachment || message.hasAttachments;
}

export const VIEW_KINDS = [
  'inbox', 'starred', 'snoozed', 'sent', 'drafts', 'purchases', 'important', 'scheduled', 'all', 'spam', 'bin',
  'unread', 'unassigned', 'review',
] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];
export type MailView = { kind: ViewKind } | { kind: 'group'; groupId: string };

/** Spam and binned mail appears only in its own view, never in groups, search or All mail. */
export function inView(message: MailMessage, membership: Membership | undefined, view: MailView): boolean {
  const has = (label: MailLabel) => message.labels.includes(label);
  if (view.kind === 'bin') return has('bin');
  if (has('bin')) return false;
  if (view.kind === 'spam') return has('spam');
  if (has('spam')) return false;
  switch (view.kind) {
    case 'inbox': return message.inInbox;
    case 'starred': return message.starred;
    case 'snoozed': return has('snoozed');
    case 'sent': return has('sent');
    case 'drafts': return has('draft');
    case 'purchases': return has('purchase');
    case 'important': return has('important');
    case 'scheduled': return has('scheduled');
    case 'all': return true;
    case 'unread': return message.inInbox && message.unread;
    case 'unassigned': return message.inInbox && (membership?.groupId ?? null) === null;
    case 'review': return membership?.source === 'review';
    case 'group': return membership?.groupId === view.groupId;
  }
}
