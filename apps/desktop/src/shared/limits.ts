/** Shared with the form, so it can explain a limit before a request is refused. */
export const DRAFT_LIMITS = { senders: 50, phrases: 20 } as const;

/** Pages of the owner's own Google Cloud project that setup needs. The address itself is never sent. */
export const SETUP_PAGES = ['project', 'api', 'consent', 'client'] as const;
export type SetupPage = (typeof SETUP_PAGES)[number];
