import { z } from 'zod';

export interface GmailPart {
  mimeType?: string | undefined;
  filename?: string | undefined;
  headers?: { name: string; value: string }[] | undefined;
  body?: { attachmentId?: string | undefined; size?: number | undefined; data?: string | undefined } | undefined;
  parts?: GmailPart[] | undefined;
}

const partSchema: z.ZodType<GmailPart> = z.lazy(() => z.object({
  mimeType: z.string().optional(),
  filename: z.string().optional(),
  headers: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
  body: z.object({ attachmentId: z.string().optional(), size: z.number().optional(), data: z.string().optional() }).optional(),
  parts: z.array(partSchema).optional(),
}));

export const messageSchema = z.object({
  id: z.string().min(1).max(128),
  threadId: z.string(),
  labelIds: z.array(z.string()).default([]),
  snippet: z.string().default(''),
  internalDate: z.string().regex(/^\d+$/).transform(Number),
  sizeEstimate: z.number().default(0),
  payload: partSchema.optional(),
});
export type GmailMessage = z.infer<typeof messageSchema>;

export const listSchema = z.object({
  messages: z.array(z.object({ id: z.string() })).default([]),
  nextPageToken: z.string().optional(),
});

// History IDs stay text: they can be larger than a JavaScript number holds exactly.
export const profileSchema = z.object({ emailAddress: z.string().min(3), historyId: z.string(), messagesTotal: z.number().int().nonnegative().optional() });

const touched = z.array(z.object({ message: z.object({ id: z.string() }) })).default([]);
export const historySchema = z.object({
  history: z.array(z.object({ messagesAdded: touched, messagesDeleted: touched, labelsAdded: touched, labelsRemoved: touched })).default([]),
  nextPageToken: z.string().optional(),
  historyId: z.string(),
});

export const attachmentSchema = z.object({ data: z.string() });

const reasons = z.array(z.object({ reason: z.string().optional() })).default([]);
export const errorSchema = z.object({ error: z.object({ errors: reasons, details: reasons }) });
