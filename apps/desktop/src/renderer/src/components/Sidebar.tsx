import type { MailView, ViewKind } from '@mailnest/core';
import {
  Bookmark, CalendarClock, ChevronDown, ChevronUp, CircleAlert, CircleHelp, Clock, File, Folder, FolderPlus, Inbox,
  MailOpen, Mails, Menu, Plus, Search, SendHorizontal, ShoppingBag, Star, Trash2, X, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { MailListing } from '../../../shared/api';
import { Mark, Wordmark } from './Mark';

export const VIEW_NAMES: Record<ViewKind, string> = {
  inbox: 'Inbox',
  starred: 'Starred',
  snoozed: 'Snoozed',
  sent: 'Sent',
  drafts: 'Drafts',
  purchases: 'Purchases',
  important: 'Important',
  scheduled: 'Scheduled',
  all: 'All mail',
  spam: 'Spam',
  bin: 'Bin',
  unread: 'Unread',
  unassigned: 'Not in a group',
  review: 'Needs review',
};

const ICONS: Record<ViewKind, LucideIcon> = {
  inbox: Inbox, starred: Star, snoozed: Clock, sent: SendHorizontal, drafts: File, purchases: ShoppingBag,
  important: Bookmark, scheduled: CalendarClock, all: Mails, spam: CircleAlert, bin: Trash2, unread: MailOpen,
  unassigned: Folder, review: CircleHelp,
};

const MAIN: ViewKind[] = ['inbox', 'starred', 'snoozed', 'sent', 'drafts', 'purchases'];
const MORE: ViewKind[] = ['important', 'scheduled', 'all', 'spam', 'bin', 'unread'];

interface Props {
  view: MailView | null;
  listing: MailListing | null;
  collapsed: boolean;
  onView(view: MailView): void;
  onNewGroup(): void;
  onToggle(): void;
}

export function Sidebar({ view, listing, collapsed, onView, onNewGroup, onToggle }: Props) {
  const [more, setMore] = useState(false);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const findBox = useRef<HTMLInputElement>(null);
  const counts = listing?.counts;

  // Searching only filters this list of group names; it never changes a group or Gmail.
  const looking = finding && !collapsed;
  const needle = looking ? query.trim().toLocaleLowerCase() : '';
  const groups = (listing?.groups ?? []).filter((group) => !needle || group.name.toLocaleLowerCase().includes(needle));
  const stopFinding = () => { setFinding(false); setQuery(''); };

  useEffect(() => { if (looking) findBox.current?.focus(); }, [looking]);
  const offered = (kind: ViewKind) => !listing || listing.views.includes(kind);
  const badges: Partial<Record<ViewKind, number>> = { inbox: counts?.unread, drafts: counts?.drafts, review: counts?.review };

  const item = (kind: ViewKind) => {
    const Icon = ICONS[kind];
    return (
      <li key={kind}>
        <button
          className="nav-item"
          aria-current={view?.kind === kind ? 'page' : undefined}
          title={collapsed ? VIEW_NAMES[kind] : undefined}
          onClick={() => onView({ kind })}
        >
          <Icon size={16} aria-hidden="true" />
          <span className="label">{VIEW_NAMES[kind]}</span>
          {!!badges[kind] && <span className="nav-count">{badges[kind]}</span>}
        </button>
      </li>
    );
  };

  return (
    <aside className="sidebar">
      <div className="brand">
        <button className="icon-button" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}>
          <Menu size={18} />
        </button>
        <Mark />
        <Wordmark />
      </div>

      <button className="new-group" onClick={onNewGroup} title={collapsed ? 'New group' : undefined}>
        <FolderPlus size={18} aria-hidden="true" />
        <span className="label">New group</span>
      </button>

      <nav aria-label="Mail">
        <ul>
          {MAIN.filter(offered).map(item)}
          <li>
            <button className="nav-item" aria-expanded={more} title={collapsed ? (more ? 'Less' : 'More') : undefined} onClick={() => setMore(!more)}>
              {more ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
              <span className="label">{more ? 'Less' : 'More'}</span>
            </button>
          </li>
          {more && MORE.filter(offered).map(item)}
        </ul>

        <div className="nav-heading">
          <h2>Groups</h2>
          <div className="nav-tools">
            <button
              className="icon-button small nav-find"
              onClick={() => (finding ? stopFinding() : setFinding(true))}
              aria-label={finding ? 'Stop searching groups' : 'Search groups'}
              title={finding ? 'Stop searching groups' : 'Search groups'}
              aria-expanded={looking}
            >
              {finding ? <X size={16} /> : <Search size={16} />}
            </button>
            <button className="icon-button small" onClick={onNewGroup} aria-label="Create a group"><Plus size={17} /></button>
          </div>
        </div>
        {looking && (
          <div className="group-find">
            <Search size={14} aria-hidden="true" />
            <input
              ref={findBox}
              type="search"
              placeholder="Search groups"
              aria-label="Search groups by name"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.stopPropagation();
                stopFinding();
              }}
            />
          </div>
        )}
        {needle && !groups.length && <p className="nav-empty" role="status">No group named “{query.trim()}”</p>}
        <ul>
          {groups.map((group) => (
            <li key={group.id}>
              <button
                className="nav-item"
                aria-current={view?.kind === 'group' && view.groupId === group.id ? 'page' : undefined}
                title={collapsed ? group.name : undefined}
                onClick={() => onView({ kind: 'group', groupId: group.id })}
              >
                <Folder size={16} aria-hidden="true" className="folder" />
                <span className="label">{group.name}</span>
                {group.unread > 0 && <span className="nav-count">{group.unread}</span>}
              </button>
            </li>
          ))}
          {!needle && item('unassigned')}
          {!needle && !!counts?.review && item('review')}
        </ul>
      </nav>
    </aside>
  );
}
