import type { MailGroup, MailMessage, Membership } from './models';

export type MailRow =
  | { type: 'group'; key: string; groupId: string; name: string; messages: MailMessage[]; unread: number }
  | { type: 'single'; key: string; message: MailMessage };

/** Newest first. Equal times fall back to the message ID so the order never shifts. */
export function byNewest(a: MailMessage, b: MailMessage): number {
  return b.internalDateMs - a.internalDateMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Each message given appears in exactly one row. Counts cover only the messages given. */
export function projectRows(
  messages: readonly MailMessage[],
  groups: readonly MailGroup[],
  membership: ReadonlyMap<string, Membership>,
  mode: 'grouped' | 'individual',
): MailRow[] {
  const names = new Map(groups.map((group) => [group.id, group.name]));
  const rows: MailRow[] = [];
  const open = new Map<string, Extract<MailRow, { type: 'group' }>>();

  for (const message of [...messages].sort(byNewest)) {
    const groupId = membership.get(message.id)?.groupId ?? null;
    const name = groupId === null ? undefined : names.get(groupId);
    if (mode === 'individual' || groupId === null || name === undefined) {
      rows.push({ type: 'single', key: `m:${message.id}`, message });
      continue;
    }
    let row = open.get(groupId);
    if (!row) {
      row = { type: 'group', key: `g:${groupId}`, groupId, name, messages: [], unread: 0 };
      open.set(groupId, row);
      rows.push(row);
    }
    row.messages.push(message);
    if (message.unread) row.unread += 1;
  }
  return rows;
}
