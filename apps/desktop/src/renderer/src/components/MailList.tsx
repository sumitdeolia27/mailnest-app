import { ChevronRight, Paperclip, Star } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import type { ListRow, MailItem } from '../../../shared/api';
import { useBlur } from '../lib/blur';
import { dateWithTime, fullDate, personLabel, plural, senderLabel, shortDate, subjectLabel } from '../lib/format';

interface Props {
  rows: ListRow[];
  expanded: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  /** Tag each message with its group, for lists where groups are not rows themselves. */
  showGroup: boolean;
  onToggle(groupId: string): void;
  onSelect(messageIds: string[], on: boolean): void;
  onOpen(messageId: string): void;
  /** Opens a group's own view, for groups too big to show whole inside the list. */
  onShowGroup(groupId: string): void;
}

/** Arrow keys walk every visible row, including messages inside open groups. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('.row-main')];
  const index = rows.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  event.preventDefault();
  rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
}

export function MailList({ rows, expanded, selected, showGroup, onToggle, onSelect, onOpen, onShowGroup }: Props) {
  const message = (item: MailItem, nested: boolean) => (
    <MessageRow
      key={item.id}
      item={item}
      nested={nested}
      showGroup={showGroup}
      selected={selected.has(item.id)}
      onSelect={(on) => onSelect([item.id], on)}
      onOpen={() => onOpen(item.id)}
    />
  );

  return (
    <ul className="mail-list" aria-label="Messages" onKeyDown={moveFocus}>
      {rows.map((row) => {
        if (row.type === 'single') return message(row.item, false);
        const isOpen = expanded.has(row.groupId);
        const ids = row.items.map((item) => item.id);
        const chosen = ids.filter((id) => selected.has(id)).length;
        const latest = row.items[0]!;
        return (
          <li key={row.key} className={isOpen ? 'nest open' : 'nest'}>
            <div className={`row${row.unread ? ' unread' : ''}${chosen ? ' selected' : ''}`}>
              <input
                type="checkbox"
                aria-label={`Select all ${plural(ids.length, 'message')} in ${row.name}`}
                checked={chosen === ids.length}
                ref={(box) => { if (box) box.indeterminate = chosen > 0 && chosen < ids.length; }}
                onChange={() => onSelect(ids, chosen !== ids.length)}
              />
              <button className="row-main toggles" data-key={row.key} aria-expanded={isOpen} onClick={() => onToggle(row.groupId)}>
                <ChevronRight className="chevron" size={16} aria-hidden="true" />
                <span className="sender">
                  <span className="clip">{row.name}</span>
                  <span className="count">{row.count.toLocaleString()}<span className="sr-only"> {row.count === 1 ? 'message' : 'messages'}</span></span>
                </span>
                <span className="line">
                  <span className="subject private">{subjectLabel(latest.subject)}</span>
                  <span className="snippet"> - <span className="private">{senderLabel(latest.from)}</span></span>
                </span>
                <span className="extras">{row.unread > 0 && `${row.unread} unread`}</span>
                <time dateTime={new Date(latest.internalDateMs).toISOString()} title={fullDate(latest.internalDateMs)}>{shortDate(latest.internalDateMs)}</time>
              </button>
            </div>
            {isOpen && (
              <ul className="nest-items" aria-label={`Messages in ${row.name}`}>
                {row.items.map((item) => message(item, true))}
                {row.count > row.items.length && (
                  <li className="nest-more">
                    <button className="text-button" onClick={() => onShowGroup(row.groupId)}>Show all {row.count.toLocaleString()} in {row.name}</button>
                  </li>
                )}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface RowProps {
  item: MailItem;
  nested: boolean;
  showGroup: boolean;
  selected: boolean;
  onSelect(on: boolean): void;
  onOpen(): void;
}

function MessageRow({ item, nested, showGroup, selected, onSelect, onOpen }: RowProps) {
  const blur = useBlur();
  return (
    <li className={`row${item.unread ? ' unread' : ''}${selected ? ' selected' : ''}`}>
      <input
        type="checkbox"
        aria-label={`Select ${subjectLabel(item.subject)} from ${senderLabel(item.from)}`}
        checked={selected}
        onChange={(event) => onSelect(event.target.checked)}
      />
      <span className={item.starred ? 'mark starred' : 'mark'} title="Stars come from Gmail and can’t be changed here">
        <Star size={15} aria-hidden="true" />
      </span>
      <button className="row-main" data-key={`m:${item.id}`} onClick={onOpen}>
        <span className="sender">
          {item.unread && <span className="sr-only">Unread</span>}
          {item.starred && <span className="sr-only">Starred</span>}
          {item.labels.includes('draft')
            ? <span className="draft">Draft</span>
            : <span className="clip private" title={blur ? undefined : item.from.address ?? undefined}>{personLabel(item)}</span>}
        </span>
        <span className="line">
          {showGroup && item.groupName && <span className="group-tag">{item.groupName}</span>}
          <span className="subject private">{subjectLabel(item.subject)}</span>
          <span className="snippet"> - <span className="private">{item.snippet}</span></span>
        </span>
        <span className="extras">{item.hasAttachments && <Paperclip size={15} role="img" aria-label="Has attachment" />}</span>
        <time dateTime={new Date(item.internalDateMs).toISOString()} title={fullDate(item.internalDateMs)}>
          {nested ? dateWithTime(item.internalDateMs) : shortDate(item.internalDateMs)}
        </time>
      </button>
    </li>
  );
}
