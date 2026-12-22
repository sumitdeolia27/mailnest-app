import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import type { z } from 'zod';
import type { Result, Theme } from '../shared/api';
import { CHANNELS } from '../shared/channels';
import type { SetupPage } from '../shared/limits';
import {
  assignSchema, automaticSchema, copyCodeSchema, deleteSchema, draftSchema, getRequestSchema, listRequestSchema, noInputSchema, openSetupSchema, removeSchema,
  renameSchema, themeSchema,
} from '../shared/schemas';
import { ServiceError, type MailService } from './mail-service';

type TrustCheck = (event: IpcMainInvokeEvent) => boolean;

/** Things only the desktop can do, kept apart so the handlers can be tested without a window. */
export interface Desktop {
  /** Text of the file the person picked, or null when they closed the picker. */
  pickSignInFile(): Promise<string | null>;
  openInBrowser(url: string): Promise<void>;
  copyText(text: string): void;
  /** The look chosen in Settings. */
  theme(): Theme;
  /** Changes the look of the window and its frame at once, and remembers it. */
  setTheme(theme: Theme): Theme;
}

const SETUP_URLS: Record<SetupPage, string> = {
  project: 'https://console.cloud.google.com/projectcreate',
  api: 'https://console.cloud.google.com/apis/library/gmail.googleapis.com',
  consent: 'https://console.cloud.google.com/auth/overview',
  client: 'https://console.cloud.google.com/auth/clients',
};

/** Every request passes the same three gates: trusted frame, valid input, contained errors. */
export function registerIpc(ipc: Pick<IpcMain, 'handle'>, service: MailService, desktop: Desktop, isTrusted: TrustCheck): void {
  function handle<S extends z.ZodType, T>(channel: string, schema: S, run: (input: z.infer<S>) => T | Promise<T>) {
    ipc.handle(channel, async (event, raw: unknown): Promise<Result<T>> => {
      if (!isTrusted(event)) {
        return { ok: false, error: { code: 'invalid_request', message: 'Request refused.' } };
      }
      const input = schema.safeParse(raw);
      if (!input.success) {
        return { ok: false, error: { code: 'invalid_request', message: 'The request was not valid.' } };
      }
      try {
        return { ok: true, data: await run(input.data) };
      } catch (error) {
        if (error instanceof ServiceError) return { ok: false, error: { code: error.code, message: error.message } };
        // Mail content could be in the error, so only its type is logged.
        console.error(`${channel} failed: ${error instanceof Error ? error.name : 'unknown error'}`);
        return { ok: false, error: { code: 'internal', message: 'Something went wrong inside MailNest. Try again.' } };
      }
    });
  }

  handle(CHANNELS.accountStatus, noInputSchema, () => service.status());
  handle(CHANNELS.accountStartDemo, noInputSchema, () => service.startDemo());
  handle(CHANNELS.accountLeaveDemo, noInputSchema, () => service.leaveDemo());
  handle(CHANNELS.accountChooseFile, noInputSchema, async () => {
    const text = await desktop.pickSignInFile();
    return text === null ? service.status() : service.useClientFile(text);
  });
  handle(CHANNELS.accountOpenSetup, openSetupSchema, async ({ page }) => {
    await desktop.openInBrowser(SETUP_URLS[page]);
    return null;
  });
  handle(CHANNELS.accountConnect, noInputSchema, () => service.connect());
  handle(CHANNELS.accountCancelConnect, noInputSchema, () => service.cancelConnect());
  handle(CHANNELS.accountDisconnect, noInputSchema, () => service.disconnect());
  // The screen always gets one page at a time.
  handle(CHANNELS.mailList, listRequestSchema, (request) => service.list({ ...request, page: request.page ?? 0 }));
  handle(CHANNELS.mailGet, getRequestSchema, ({ messageId }) => service.get(messageId));
  handle(CHANNELS.syncRun, noInputSchema, () => service.sync());
  handle(CHANNELS.syncOlder, noInputSchema, () => service.loadOlder());
  handle(CHANNELS.groupPreview, draftSchema, (draft) => service.preview(draft));
  handle(CHANNELS.groupCreate, draftSchema, (draft) => service.create(draft));
  handle(CHANNELS.groupAssign, assignSchema, ({ messageIds, groupId }) => service.assign(messageIds, groupId));
  handle(CHANNELS.groupRemove, removeSchema, ({ messageIds }) => service.remove(messageIds));
  handle(CHANNELS.groupAutomatic, automaticSchema, ({ on }) => service.setAutomatic(on));
  handle(CHANNELS.groupRename, renameSchema, ({ groupId, name }) => service.renameGroup(groupId, name));
  handle(CHANNELS.groupDelete, deleteSchema, ({ groupId }) => service.deleteGroup(groupId));
  handle(CHANNELS.groupRestore, noInputSchema, () => service.restoreGroups());
  handle(CHANNELS.accountNotifications, automaticSchema, ({ on }) => service.setNotifications(on));
  handle(CHANNELS.accountKeepAll, automaticSchema, ({ on }) => service.setKeepAll(on));
  handle(CHANNELS.accountShowCodes, automaticSchema, ({ on }) => service.setShowCodes(on));
  handle(CHANNELS.codeCopy, copyCodeSchema, ({ code }) => {
    desktop.copyText(code);
    return true as const;
  });
  handle(CHANNELS.appTheme, noInputSchema, () => desktop.theme());
  handle(CHANNELS.appSetTheme, themeSchema, ({ theme }) => desktop.setTheme(theme));
}
