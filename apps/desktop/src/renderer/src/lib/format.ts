import type { MailAddress, MailLabel } from '@mailnest/core';

const format = (ms: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', options).format(ms);

/** Today shows the time, this year shows day and month, older mail shows the full date. */
export function shortDate(ms: number, now = Date.now()): string {
  const date = new Date(ms);
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return format(ms, { hour: '2-digit', minute: '2-digit' });
  if (date.getFullYear() === today.getFullYear()) return format(ms, { day: 'numeric', month: 'short' });
  return format(ms, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Day, month and time, with the year when it isn't this one. Used inside an open group, where exact dates matter. */
export const dateWithTime = (ms: number, now = Date.now()) => format(ms, {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  ...(new Date(ms).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
});

export const fullDate = (ms: number) =>
  format(ms, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });

/** Picks one of six fixed colours, so a group or sender always looks the same. */
export function toneClass(name: string): string {
  let hash = 0;
  for (const char of name.trim().toLocaleLowerCase()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return `tone-${hash % 6}`;
}

export const senderLabel = (from: MailAddress) => from.name || from.address || 'Unknown sender';

const letters = new Intl.Segmenter();
/** The first whole character, so an emoji made of several parts stays in one piece. */
export const initial = (name: string) => [...letters.segment(name.trim())][0]?.segment.toUpperCase() ?? '?';

type Labelled = { labels: MailLabel[] };
export const canGroup = ({ labels }: Labelled) => !labels.includes('spam') && !labels.includes('bin');
/** Mail you wrote: sent, waiting to be sent, a draft, or a note to yourself. */
export const isOwnMail = (item: Labelled & { from: MailAddress }, email: string | null = null) =>
  item.labels.some((label) => label === 'sent' || label === 'scheduled' || label === 'draft')
  || (!!email && item.from.address?.toLowerCase() === email.toLowerCase());

/** Mail you wrote shows who it is for, since the sender is always you. */
export function personLabel(item: { from: MailAddress; to: string[]; labels: string[] }): string {
  if (!item.labels.some((label) => label === 'sent' || label === 'scheduled')) return senderLabel(item.from);
  return `To: ${item.to.map((address) => address.split('@')[0]).join(', ') || 'nobody yet'}`;
}

export const subjectLabel = (subject: string) => subject.trim() || '(no subject)';
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
