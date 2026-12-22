import type { MailGroup, MailMessage } from '@mailnest/core';

export const message = (id: string, address: string | null, extra: Partial<MailMessage> = {}): MailMessage => ({
  accountId: 'test', id, threadId: `t-${id}`, from: { name: null, address }, to: ['you@mailbox.example'],
  subject: 'Hello', headerDate: null, internalDateMs: 1000, snippet: '', unread: false, starred: false,
  inInbox: true, labels: [], hasAttachments: false, sizeBytes: 100, ...extra,
});

export const domainGroup = (id: string, domains: string[], extra: { includeSubdomains?: boolean; subjectPhrases?: string[] } = {}): MailGroup => ({
  id, name: id.toUpperCase(),
  rules: domains.map((domain, index) => ({
    id: `${id}-${index}`, mode: 'include', kind: 'domain', domain, includeSubdomains: false, subjectPhrases: [], ...extra,
  })),
});
