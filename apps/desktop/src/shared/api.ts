import type { AttachmentInfo, MailMessage, Membership, ViewKind } from '@mailnest/core';
import type { ProblemKind } from '@mailnest/provider-contract';
import type { z } from 'zod';
import type {
  assignSchema, automaticSchema, copyCodeSchema, deleteSchema, draftSchema, getRequestSchema, listRequestSchema, openSetupSchema, removeSchema, renameSchema,
  THEMES, themeSchema,
} from './schemas';

export type Theme = (typeof THEMES)[number];
export type ListRequest = z.infer<typeof listRequestSchema>;
export type GroupDraftRequest = z.infer<typeof draftSchema>;

export interface MailItem extends Omit<MailMessage, 'accountId'> {
  groupId: string | null;
  groupName: string | null;
  source: Membership['source'];
  /** Plain-language reason for the grouping decision. */
  reason: string;
}

export type ListRow =
  | { type: 'group'; key: string; groupId: string; name: string; items: MailItem[]; unread: number; /** All messages in the row; items holds the newest of them. */ count: number }
  | { type: 'single'; key: string; item: MailItem };

export interface GroupSummary {
  id: string;
  name: string;
  /** Made by MailNest from the sender's domain. */
  automatic: boolean;
  /** Messages across all synced mail, including archived. */
  total: number;
  /** Unread messages in the inbox. */
  unread: number;
}

export interface MailListing {
  rows: ListRow[];
  messageCount: number;
  /** Rows in the whole list; `rows` holds one page of them. */
  rowCount: number;
  page: number;
  pageSize: number;
  /** Views the open mailbox can fill. */
  views: ViewKind[];
  counts: Record<ViewKind, number>;
  groups: GroupSummary[];
  syncedCount: number;
  hasOlder: boolean;
  lastCheckedMs: number | null;
}

export interface MailDetail {
  item: MailItem;
  bodyText: string;
  attachments: AttachmentInfo[];
  /** A one-time code found in the opened message, for the Copy button. */
  code: string | null;
}

export interface GroupPreview {
  matched: number;
  examples: MailItem[];
  /** Messages that would leave a group they are in now. */
  leaving: { groupName: string; count: number }[];
  /** Messages two groups would claim equally. */
  toReview: number;
  invalid: string[];
  nameTaken: boolean;
}

export interface AccountStatus {
  mode: 'none' | 'demo' | 'gmail';
  email: string | null;
  /** Mail from one company is grouped without the person setting it up. */
  automaticGroups: boolean;
  /** Whether groups last after MailNest closes. Null for the demo, where they never do. */
  groupsSaved: 'saved' | 'failed' | null;
  /** A Windows notification appears when new mail arrives. */
  notifications: boolean;
  /** One-time codes are shown in previews and notifications. */
  showCodes: boolean;
  /** Automatic groups the person deleted, which can be brought back. */
  deletedGroups: number;
  /** The whole mailbox is kept on this computer, not only the newest mail. */
  keepAllMail: boolean;
  /** While older mail is still being saved: how far it has got. */
  allMail: { saved: number; total: number | null } | null;
  /** The Google sign-in file has been added. */
  clientReady: boolean;
  /** Google's page is open in the browser. */
  signingIn: boolean;
  /** Mail is being loaded or checked. */
  working: boolean;
  progress: { done: number; total: number } | null;
  problem: { kind: ProblemKind; message: string } | null;
}

export type ErrorCode = 'invalid_request' | 'no_account' | 'not_found' | 'sign_in' | 'cancelled' | 'provider' | 'internal';
export type Result<T> = { ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string } };

export interface MailNestApi {
  accountStatus(): Promise<Result<AccountStatus>>;
  startDemo(): Promise<Result<AccountStatus>>;
  leaveDemo(): Promise<Result<AccountStatus>>;
  /** Shows a file picker. The renderer never sees the file. */
  chooseSignInFile(): Promise<Result<AccountStatus>>;
  openSetupPage(request: z.infer<typeof openSetupSchema>): Promise<Result<null>>;
  connectGmail(): Promise<Result<AccountStatus>>;
  cancelConnect(): Promise<Result<AccountStatus>>;
  disconnectGmail(): Promise<Result<{ revoked: boolean }>>;
  listMail(request: ListRequest): Promise<Result<MailListing>>;
  getMail(request: z.infer<typeof getRequestSchema>): Promise<Result<MailDetail>>;
  runSync(): Promise<Result<{ added: number }>>;
  loadOlder(): Promise<Result<{ added: number }>>;
  previewGroup(draft: GroupDraftRequest): Promise<Result<GroupPreview>>;
  createGroup(draft: GroupDraftRequest): Promise<Result<{ groupId: string }>>;
  assignToGroup(request: z.infer<typeof assignSchema>): Promise<Result<{ changed: number }>>;
  removeFromGroup(request: z.infer<typeof removeSchema>): Promise<Result<{ changed: number }>>;
  setAutomaticGroups(request: z.infer<typeof automaticSchema>): Promise<Result<boolean>>;
  /** Changes only the name shown in MailNest. Gmail labels are not touched. */
  renameGroup(request: z.infer<typeof renameSchema>): Promise<Result<{ name: string }>>;
  /** Removes the group from MailNest. Its messages stay in Gmail and are listed on their own. */
  deleteGroup(request: z.infer<typeof deleteSchema>): Promise<Result<{ released: number }>>;
  /** Brings back the automatic groups the person deleted. */
  restoreGroups(): Promise<Result<{ restored: number }>>;
  setNotifications(request: z.infer<typeof automaticSchema>): Promise<Result<boolean>>;
  setKeepAllMail(request: z.infer<typeof automaticSchema>): Promise<Result<boolean>>;
  setShowCodes(request: z.infer<typeof automaticSchema>): Promise<Result<boolean>>;
  copyCode(request: z.infer<typeof copyCodeSchema>): Promise<Result<true>>;
  /** The look chosen in Settings. */
  theme(): Promise<Result<Theme>>;
  /** Changes the look at once and remembers it for next time. */
  setTheme(request: z.infer<typeof themeSchema>): Promise<Result<Theme>>;
  /** Tells the page to ask again. Returns a function that stops listening. */
  onChanged(listener: () => void): () => void;
}
