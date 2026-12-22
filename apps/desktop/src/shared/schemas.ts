import { VIEW_KINDS } from '@mailnest/core';
import { z } from 'zod';
import { DRAFT_LIMITS, SETUP_PAGES } from './limits';

const id = z.string().min(1).max(128);
const text = z.string().max(200);
const time = z.number().int().nullable();
const bytes = z.number().int().nonnegative().nullable();

export const viewSchema = z.union([
  z.strictObject({ kind: z.enum(VIEW_KINDS) }),
  z.strictObject({ kind: z.literal('group'), groupId: id }),
]);

export const searchSchema = z.strictObject({
  text, from: text, to: text, subject: text, words: text, without: text,
  afterMs: time, beforeMs: time, hasAttachment: z.boolean(),
  overBytes: bytes, underBytes: bytes,
});

export const listRequestSchema = z.strictObject({
  view: viewSchema,
  mode: z.enum(['grouped', 'individual']),
  search: searchSchema.nullable(),
  /** Which page of rows to send. Beyond the last page, the last page is sent. */
  page: z.number().int().min(0).max(1_000_000).optional(),
});

export const getRequestSchema = z.strictObject({ messageId: id });

export const draftSchema = z.strictObject({
  name: z.string().max(60),
  senders: z.array(z.string().max(320)).max(DRAFT_LIMITS.senders),
  includeSubdomains: z.boolean(),
  subjectPhrases: z.array(text).max(DRAFT_LIMITS.phrases),
  /** Messages to add by hand as the group is created. */
  messageIds: z.array(id).max(5000),
});

export const assignSchema = z.strictObject({ messageIds: z.array(id).min(1).max(5000), groupId: id });
export const removeSchema = z.strictObject({ messageIds: z.array(id).min(1).max(5000) });
export const automaticSchema = z.strictObject({ on: z.boolean() });
export const renameSchema = z.strictObject({ groupId: id, name: z.string().max(60) });
export const deleteSchema = z.strictObject({ groupId: id });
/** Only something shaped like a one-time code can be put on the clipboard. */
export const copyCodeSchema = z.strictObject({ code: z.string().regex(/^[A-Za-z0-9]{3,12}$/) });
export const openSetupSchema = z.strictObject({ page: z.enum(SETUP_PAGES) });
export const noInputSchema = z.undefined();
/** How MailNest looks: like Windows' app mode, or always light or dark. */
export const THEMES = ['system', 'light', 'dark'] as const;
export const themeSchema = z.strictObject({ theme: z.enum(THEMES) });
