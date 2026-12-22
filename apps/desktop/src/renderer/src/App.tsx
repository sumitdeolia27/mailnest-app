import type { MailView, SearchCriteria } from '@mailnest/core';
import { ChevronLeft, ChevronRight, FolderMinus, Layers, List, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { AccountStatus, GroupSummary, MailItem, MailListing, Theme } from '../../shared/api';
import { GroupDialog, type GroupPrefill } from './components/GroupDialog';
import { GroupEditDialog } from './components/GroupEditDialog';
import { GroupMenu } from './components/GroupMenu';
import { MailList } from './components/MailList';
import { Reader } from './components/Reader';
import { SettingsView, type Density } from './components/SettingsView';
import { SIDE, SideResizer } from './components/SideResizer';
import { Sidebar, VIEW_NAMES } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { Welcome } from './components/Welcome';
import { api, ApiError, messageOf, unwrap } from './lib/api';
import { BlurContext } from './lib/blur';
import { canGroup, isOwnMail, plural, shortDate } from './lib/format';
import { hideSplash } from './lib/splash';

const PAGE_SIZE = 50;
const NONE: ReadonlySet<string> = new Set();
const NO_ACCOUNT: AccountStatus = { mode: 'none', email: null, automaticGroups: false, groupsSaved: null, notifications: false, showCodes: false, keepAllMail: false, deletedGroups: 0, allMail: null, clientReady: false, signingIn: false, working: false, progress: null, problem: null };
const NARROW = window.matchMedia('(max-width: 899px)');

const EMPTY_TEXT: Record<MailView['kind'], [string, string]> = {
  inbox: ['Your inbox is empty', 'New mail will appear here after the next check.'],
  unread: ['Nothing unread', 'Every message in the inbox has been read.'],
  starred: ['No starred messages', 'Messages you star in Gmail appear here.'],
  unassigned: ['Everything is in a group', 'Messages that no group rule matches appear here.'],
  review: ['Nothing to review', 'If two groups match a message equally, it waits here for you to choose.'],
  snoozed: ['Nothing snoozed', 'Messages you snooze in Gmail appear here.'],
  sent: ['Nothing sent', 'Messages you send from Gmail appear here.'],
  drafts: ['No drafts', 'Messages you start in Gmail appear here.'],
  purchases: ['No purchases', 'Order and payment messages appear here.'],
  important: ['Nothing important', 'Messages Gmail marks as important appear here.'],
  scheduled: ['Nothing scheduled', 'Messages waiting to be sent from Gmail appear here.'],
  all: ['No mail yet', 'Messages appear here once they have synced.'],
  spam: ['No spam', 'Messages Gmail treats as spam appear here.'],
  bin: ['The bin is empty', 'Messages you delete in Gmail appear here.'],
  group: ['This group is empty', 'Select messages in the inbox and choose Add to group.'],
};

export function App() {
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [welcome, setWelcome] = useState<{ error: string | null; note: string | null }>({ error: null, note: null });
  const [view, setView] = useState<MailView>({ kind: 'inbox' });
  const [mode, setMode] = useState<'grouped' | 'individual'>('grouped');
  const [search, setSearch] = useState<SearchCriteria | null>(null);
  const [listing, setListing] = useState<MailListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(NONE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(NONE);
  const [openId, setOpenId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [settings, setSettings] = useState(false);
  const [dialog, setDialog] = useState<GroupPrefill | null>(null);
  const [editing, setEditing] = useState<{ group: GroupSummary; action: 'rename' | 'delete' } | null>(null);
  const [toast, setToast] = useState<{ text: string } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [density, setDensity] = useState<Density>('compact');
  const [blur, setBlur] = useState(false);
  const [theme, setTheme] = useState<Theme>('system');
  useEffect(() => { void unwrap(api.theme()).then(setTheme, () => {}); }, []);
  const [collapsed, setCollapsed] = useState(NARROW.matches);
  const [sideWidth, setSideWidth] = useState<number>(SIDE.start);
  const scroller = useRef<HTMLDivElement>(null);
  const lastRead = useRef<{ messageId: string; groupId: string | null } | null>(null);

  const refresh = () => setRevision((value) => value + 1);

  useEffect(() => {
    let latest = 0;
    const update = () => {
      const request = ++latest;
      unwrap(api.accountStatus()).then(
        (next) => { if (request === latest) setAccount(next); },
        (reason: unknown) => {
          if (request !== latest) return;
          setAccount((known) => known ?? NO_ACCOUNT);
          setWelcome({ error: messageOf(reason), note: null });
        },
      );
    };
    update();
    // New mail, loading progress and account changes all arrive here.
    return api.onChanged(() => { update(); refresh(); });
  }, []);

  const mailbox = !account || account.mode === 'none' ? null : `${account.mode}:${account.email ?? ''}`;
  const live = account?.mode === 'gmail';

  // The start-up screen stays until the first real screen can show: the welcome page or the first page of mail.
  const starting = !account || (!!mailbox && !listing && !error);
  useEffect(() => { if (!starting) hideSplash(); }, [starting]);

  useEffect(() => {
    const onChange = (event: MediaQueryListEvent) => setCollapsed(event.matches);
    NARROW.addEventListener('change', onChange);
    return () => NARROW.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!mailbox) return;
    let current = true;
    unwrap(api.listMail({ view, mode, search, page })).then(
      (next) => { if (current) { setListing(next); setError(null); } },
      (reason: unknown) => { if (current) setError(messageOf(reason)); },
    );
    return () => { current = false; };
  }, [mailbox, view, mode, search, page, revision]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const goTo = useCallback((next: MailView, nextSearch: SearchCriteria | null = null) => {
    lastRead.current = null;
    setView(next);
    setSearch(nextSearch);
    setOpenId(null);
    setSettings(false);
    setSelected(NONE);
    setPage(0);
  }, []);

  // Another mailbox starts from a clean screen, so nothing from the last one shows through.
  useLayoutEffect(() => {
    goTo({ kind: 'inbox' });
    setExpanded(NONE);
    setListing(null);
    setError(null);
    setDialog(null);
    setEditing(null);
  }, [mailbox, goTo]);

  const closeReader = useCallback(() => setOpenId(null), []);

  // Return focus to the message that was open, or to its group when that group is closed.
  useEffect(() => {
    const last = lastRead.current;
    if (openId || !last) return;
    lastRead.current = null;
    const row = document.querySelector<HTMLElement>(`[data-key="${CSS.escape(`m:${last.messageId}`)}"]`)
      ?? document.querySelector<HTMLElement>(`[data-key="${CSS.escape(`g:${last.groupId}`)}"]`);
    row?.focus();
  }, [openId]);

  useLayoutEffect(() => { scroller.current?.scrollTo(0, 0); }, [view, search, mode, page]);

  // When the focused control disappears, focus would fall off the page. The list takes it instead.
  useEffect(() => {
    if (!mailbox || dialog || (document.activeElement && document.activeElement !== document.body)) return;
    scroller.current?.focus({ preventScroll: true });
  }, [mailbox, listing, selected, dialog, settings, openId]);

  useEffect(() => {
    if (!openId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open], [popover]:popover-open')) closeReader();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openId, closeReader]);

  const ordered = useMemo(
    () => (listing?.rows ?? []).flatMap((row) => (row.type === 'group' ? row.items : [row.item])),
    [listing],
  );

  const openMessage = (messageId: string) => {
    lastRead.current = { messageId, groupId: ordered.find((item) => item.id === messageId)?.groupId ?? null };
    setOpenId(messageId);
  };

  const select = (messageIds: string[], on: boolean) => {
    const next = new Set(selected);
    for (const messageId of messageIds) {
      if (on) next.add(messageId);
      else next.delete(messageId);
    }
    setSelected(next);
  };

  const toggleGroup = (groupId: string) => {
    const next = new Set(expanded);
    if (!next.delete(groupId)) next.add(groupId);
    setExpanded(next);
  };

  /** Runs a change, then reloads the list and reports what happened. */
  const run = async (action: () => Promise<string>) => {
    try {
      const text = await action();
      setSelected(NONE);
      refresh();
      setToast({ text });
    } catch (reason) {
      setToast({ text: messageOf(reason) });
    }
  };

  const assign = (messageIds: string[], group: GroupSummary) => run(async () => {
    await unwrap(api.assignToGroup({ messageIds, groupId: group.id }));
    return `${plural(messageIds.length, 'message')} added to ${group.name}`;
  });

  const remove = (messageIds: string[]) => run(async () => {
    const { changed } = await unwrap(api.removeFromGroup({ messageIds }));
    return `${plural(changed, 'message')} removed from ${changed === 1 ? 'its group' : 'their groups'}`;
  });

  const sync = async () => {
    setSyncing(true);
    await run(async () => {
      const { added } = await unwrap(api.runSync());
      if (live) return added ? plural(added, 'new message') : 'No new mail';
      return added ? `${plural(added, 'sample message')} added` : 'No new demo mail';
    });
    setSyncing(false);
  };

  const loadOlder = async () => {
    setSyncing(true);
    await run(async () => `${plural((await unwrap(api.loadOlder())).added, 'older message')} loaded`);
    setSyncing(false);
  };

  /** Runs an account step and shows what it leads to. Cancelling is not an error. */
  const accountStep = async (step: () => Promise<AccountStatus>) => {
    setWelcome({ error: null, note: null });
    try {
      setAccount(await step());
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'cancelled') return;
      if (mailbox) setToast({ text: messageOf(reason) });
      else setWelcome({ error: messageOf(reason), note: null });
    }
  };

  const setAutomatic = (on: boolean) => run(async () => {
    await unwrap(api.setAutomaticGroups({ on }));
    setAccount(await unwrap(api.accountStatus()));
    return on ? 'Automatic groups are on' : 'Automatic groups are off';
  });

  const setKeepAllMail = (on: boolean) => run(async () => {
    await unwrap(api.setKeepAllMail({ on }));
    setAccount(await unwrap(api.accountStatus()));
    return on ? 'MailNest will save all your mail' : 'MailNest will save only the mail it has now and new mail';
  });

  const restoreGroups = () => run(async () => {
    const { restored } = await unwrap(api.restoreGroups());
    setAccount(await unwrap(api.accountStatus()));
    return `${plural(restored, 'automatic group')} brought back`;
  });

  /** After a rename or delete. A deleted group's view is gone, so the inbox opens. */
  const edited = (action: 'rename' | 'delete', text: string) => {
    if (action === 'delete') goTo({ kind: 'inbox' });
    void run(async () => {
      setAccount(await unwrap(api.accountStatus()));
      return text;
    });
  };

  const setNotifications = (on: boolean) => run(async () => {
    await unwrap(api.setNotifications({ on }));
    setAccount(await unwrap(api.accountStatus()));
    return on ? 'Notifications are on' : 'Notifications are off';
  });

  const chooseTheme = (next: Theme) => {
    setTheme(next);
    void unwrap(api.setTheme({ theme: next })).then(setTheme, (reason: unknown) => {
      setToast({ text: messageOf(reason) });
      void unwrap(api.theme()).then(setTheme, () => {});
    });
  };

  const setShowCodes = (on: boolean) => run(async () => {
    await unwrap(api.setShowCodes({ on }));
    setAccount(await unwrap(api.accountStatus()));
    return on ? 'One-time codes are shown' : 'One-time codes are hidden';
  });

  const connect = () => accountStep(() => unwrap(api.connectGmail()));
  const cancelConnect = () => accountStep(() => unwrap(api.cancelConnect()));
  const disconnect = () => accountStep(async () => {
    const { revoked } = await unwrap(api.disconnectGmail());
    setWelcome({
      error: null,
      note: revoked ? 'Gmail is disconnected.' : 'Gmail is disconnected here. Google couldn’t be reached to withdraw access, so also remove MailNest at myaccount.google.com/permissions.',
    });
    return unwrap(api.accountStatus());
  });

  const newGroupFrom = (items: MailItem[]) => {
    // Your own address would match everything you send, so sent mail suggests no sender.
    const senders = items.filter((item) => !isOwnMail(item, account?.email)).map((item) => item.from.address);
    setDialog({ messageIds: items.map((item) => item.id), senders: [...new Set(senders.filter((sender) => sender !== null))] });
  };

  if (!account) return null;
  if (!mailbox) {
    return (
      <Welcome
        account={account}
        error={welcome.error}
        note={welcome.note}
        onDemo={() => accountStep(() => unwrap(api.startDemo()))}
        onConnect={connect}
        onCancel={cancelConnect}
        onChooseFile={() => accountStep(() => unwrap(api.chooseSignInFile()))}
        onOpenPage={(page) => accountStep(async () => { await unwrap(api.openSetupPage({ page })); return account; })}
      />
    );
  }

  // The main process sends one page of rows at a time.
  const rows = listing?.rows ?? [];
  const pageSize = listing?.pageSize ?? PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil((listing?.rowCount ?? 0) / pageSize));
  const currentPage = listing?.page ?? 0;
  const pageRows = rows;
  const pageIds = pageRows.flatMap((row) => (row.type === 'group' ? row.items : [row.item])).map((item) => item.id);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every((messageId) => selected.has(messageId));
  const selectedItems = ordered.filter((item) => selected.has(item.id));
  const selectedIds = selectedItems.map((item) => item.id);
  const canRemove = selectedItems.some((item) => item.groupId);
  const position = ordered.findIndex((item) => item.id === openId);
  const activeGroup = view.kind === 'group' ? listing?.groups.find((group) => group.id === view.groupId) : undefined;
  const title = view.kind === 'group' ? activeGroup?.name ?? 'Group' : VIEW_NAMES[view.kind];
  const checking = syncing || account.working;
  const [emptyTitle, emptyHelp] = account.progress ? ['Loading your mail', 'The newest messages come first.']
    : !search ? EMPTY_TEXT[view.kind]
    : ['No messages match', live ? `MailNest searched the ${plural(listing?.syncedCount ?? 0, 'message')} it has loaded.` : 'Try fewer words, or search All mail.'];

  const checkLabel = account.progress ? 'Loading your mail' : live ? 'Check for new mail' : 'Check for new demo mail';

  let note: string | null = null;
  if (search) note = `${plural(listing?.messageCount ?? 0, 'result')} in ${title}`;
  else if (activeGroup) note = `All synced messages in ${activeGroup.name}, including archived ones`;
  else if (view.kind === 'review' && rows.length) note = 'More than one group matches these messages. Select them and choose Add to group.';

  return (
    <BlurContext value={blur}>
    <div className="app" data-density={density} data-collapsed={collapsed || undefined} data-blur={blur || undefined} style={{ '--side-open': `${sideWidth}px` } as CSSProperties}>
      <Sidebar
        view={search || settings ? null : view}
        listing={listing}
        collapsed={collapsed}
        onView={(next) => goTo(next)}
        onNewGroup={() => setDialog({})}
        onToggle={() => setCollapsed(!collapsed)}
      />
      <SideResizer width={sideWidth} collapsed={collapsed} onResize={(width, folded) => { setSideWidth(width); setCollapsed(folded); }} />
      <TopBar
        search={search}
        view={view}
        account={account}
        onSearch={(criteria, scope) => goTo(scope, criteria)}
        onClear={() => { if (search) goTo({ kind: 'inbox' }); }}
        onCreateGroup={({ sender, phrase }) => setDialog({ senders: sender ? [sender] : [], phrases: phrase ? [phrase] : [] })}
        onSettings={() => { lastRead.current = null; setOpenId(null); setSettings(true); }}
      />
      <main className="content">
        {settings && (
          <SettingsView
            account={account}
            density={density}
            blur={blur}
            theme={theme}
            syncedCount={listing?.syncedCount ?? 0}
            onDensity={setDensity}
            onBlur={setBlur}
            onTheme={chooseTheme}
            onAutomatic={setAutomatic}
            onNotifications={setNotifications}
            onShowCodes={setShowCodes}
            onKeepAll={setKeepAllMail}
            onRestoreGroups={restoreGroups}
            onLeaveDemo={() => accountStep(() => unwrap(api.leaveDemo()))}
            onDisconnect={disconnect}
            onBack={() => setSettings(false)}
          />
        )}
        {openId && !settings && (
          <Reader
            messageId={openId}
            revision={revision}
            live={live}
            groups={listing?.groups ?? []}
            previousId={position > 0 ? ordered[position - 1]?.id : undefined}
            nextId={position < 0 ? undefined : ordered[position + 1]?.id}
            onBack={closeReader}
            onOpen={openMessage}
            onAssign={assign}
            onRemove={remove}
            onNewGroup={(item) => newGroupFrom([item])}
          />
        )}

        {/* Stays mounted while a message is open, so the scroll position survives going back. */}
        <section className="panel" hidden={!!openId || settings} aria-label={title}>
          <h1 className="sr-only">{search ? 'Search results' : title}</h1>
          <div className="toolbar">
            <input
              type="checkbox"
              aria-label="Select all messages in this list"
              disabled={!pageIds.length}
              checked={allOnPageSelected}
              ref={(box) => { if (box) box.indeterminate = selectedIds.length > 0 && !allOnPageSelected; }}
              onChange={(event) => select(pageIds, event.target.checked)}
            />
            {selectedIds.length ? (
              <>
                <span className="selection">{selectedIds.length} selected</span>
                {selectedItems.every(canGroup) && <GroupMenu groups={listing?.groups ?? []} onChoose={(group) => assign(selectedIds, group)} onNew={() => newGroupFrom(selectedItems)} />}
                {canRemove && (
                  <button className="tool-button" onClick={() => remove(selectedIds)}><FolderMinus size={17} aria-hidden="true" />Remove from group</button>
                )}
              </>
            ) : (
              <>
                <button className="icon-button" onClick={sync} disabled={checking} aria-label={checkLabel} title={checkLabel}>
                  <RefreshCw size={17} className={checking ? 'spinning' : undefined} />
                </button>
                {activeGroup && !search && (
                  <>
                    <button className="tool-button" onClick={() => setEditing({ group: activeGroup, action: 'rename' })}><Pencil size={16} aria-hidden="true" />Rename</button>
                    <button className="tool-button" onClick={() => setEditing({ group: activeGroup, action: 'delete' })}><Trash2 size={16} aria-hidden="true" />Delete group</button>
                  </>
                )}
              </>
            )}
            <span className="spacer" />
            {rows.length > 0 && (
              <>
                <span className="range">{(currentPage * pageSize + 1).toLocaleString()}–{(currentPage * pageSize + pageRows.length).toLocaleString()} of {(listing?.rowCount ?? 0).toLocaleString()}</span>
                <button className="icon-button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} aria-label="Newer messages"><ChevronLeft size={18} /></button>
                <button className="icon-button" disabled={currentPage === pageCount - 1} onClick={() => setPage(currentPage + 1)} aria-label="Older messages"><ChevronRight size={18} /></button>
              </>
            )}
          </div>

          {account.signingIn ? (
            <p className="note" role="status">Finish signing in on Google’s page in your browser.<button className="text-button" onClick={cancelConnect}>Cancel</button></p>
          ) : account.problem ? (
            <p className="note" role="status">
              {account.problem.message}{listing?.lastCheckedMs && ` Showing mail from ${shortDate(listing.lastCheckedMs)}.`}
              {account.problem.kind === 'signin'
                ? <button className="text-button" onClick={connect}>Sign in</button>
                : <button className="text-button" onClick={sync} disabled={checking}>Try now</button>}
            </p>
          ) : account.progress && (
            <p className="note" role="status">Loading your mail: {account.progress.done} of {account.progress.total}</p>
          )}

          {view.kind !== 'group' && (
            <div className="tabs" role="group" aria-label="List style">
              <button aria-pressed={mode === 'grouped'} onClick={() => setMode('grouped')}><Layers size={17} aria-hidden="true" />Grouped</button>
              <button aria-pressed={mode === 'individual'} onClick={() => setMode('individual')}><List size={17} aria-hidden="true" />Individual</button>
            </div>
          )}

          {note && <p className="note" role="status">{note}</p>}

          <div className="scroll" ref={scroller} tabIndex={-1}>
            {error ? (
              <div className="state" role="alert">
                <h2>The list couldn’t load</h2>
                <p>{error}</p>
                <button className="primary" onClick={refresh}>Try again</button>
              </div>
            ) : !listing ? (
              <div className="state" role="status"><p>Loading messages</p></div>
            ) : rows.length === 0 ? (
              <div className="state"><h2>{emptyTitle}</h2><p>{emptyHelp}</p></div>
            ) : (
              <MailList
                rows={pageRows}
                expanded={expanded}
                selected={selected}
                showGroup={mode === 'individual' && view.kind !== 'group'}
                onToggle={toggleGroup}
                onSelect={select}
                onOpen={openMessage}
                onShowGroup={(groupId) => goTo({ kind: 'group', groupId })}
              />
            )}
            <footer>
              {listing?.hasOlder && !account.allMail && currentPage === pageCount - 1 && (
                <button className="text-button" onClick={loadOlder} disabled={checking}>Load older mail</button>
              )}
              {live && !!listing?.syncedCount && <span>{plural(listing.syncedCount, 'message')} loaded</span>}
              {account.allMail && <span>Saving older mail{account.allMail.total ? ` (about ${Math.max(0, account.allMail.total - account.allMail.saved).toLocaleString()} left)` : ''}</span>}
              {listing?.lastCheckedMs && <span>Last checked {shortDate(listing.lastCheckedMs)}</span>}
            </footer>
          </div>
        </section>
      </main>

      {dialog && (
        <GroupDialog
          prefill={dialog}
          saved={account.groupsSaved}
          onClose={() => setDialog(null)}
          onCreated={(name, groupId) => {
            setDialog(null);
            setExpanded(new Set([...expanded, groupId]));
            void run(async () => `${name} created`);
          }}
        />
      )}
      {editing && (
        <GroupEditDialog
          group={editing.group}
          action={editing.action}
          onClose={() => setEditing(null)}
          onDone={(text) => edited(editing.action, text)}
        />
      )}
      <div className="toast-area" role="status">{toast && <p className="toast">{toast.text}</p>}</div>
    </div>
    </BlurContext>
  );
}
