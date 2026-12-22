import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, FolderMinus, Paperclip } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { GroupSummary, MailDetail, MailItem } from '../../../shared/api';
import { api, messageOf, unwrap } from '../lib/api';
import { canGroup, fileSize, fullDate, initial, senderLabel, subjectLabel, toneClass } from '../lib/format';
import { GroupMenu } from './GroupMenu';

interface Props {
  messageId: string;
  /** Changes when grouping changes, so the group shown here stays current. */
  revision: number;
  live: boolean;
  groups: GroupSummary[];
  previousId: string | undefined;
  nextId: string | undefined;
  onBack(): void;
  onOpen(messageId: string): void;
  onAssign(messageIds: string[], group: GroupSummary): void;
  onRemove(messageIds: string[]): void;
  onNewGroup(item: MailItem): void;
}

export function Reader({ messageId, revision, live, groups, previousId, nextId, onBack, onOpen, onAssign, onRemove, onNewGroup }: Props) {
  const [detail, setDetail] = useState<MailDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => setError(null), [messageId]);

  useEffect(() => {
    let current = true;
    unwrap(api.getMail({ messageId })).then(
      (next) => { if (current) { setDetail(next); setError(null); } },
      (reason: unknown) => { if (current) { setDetail(null); setError(messageOf(reason)); } },
    );
    return () => { current = false; };
  }, [messageId, revision]);

  const shown = detail?.item.id === messageId ? detail : null;
  const shownId = shown?.item.id;
  useEffect(() => { if (shownId) heading.current?.focus(); }, [shownId]);

  return (
    <section className="panel reader" aria-label="Message">
      <div className="toolbar">
        <button className="icon-button" onClick={onBack} aria-label="Back to list"><ArrowLeft size={18} /></button>
        {shown && canGroup(shown.item) && (
          <>
            <GroupMenu groups={groups} currentGroupId={shown.item.groupId} onChoose={(group) => onAssign([messageId], group)} onNew={() => onNewGroup(shown.item)} />
            {shown.item.groupName && (
              <button className="tool-button" onClick={() => onRemove([messageId])}>
                <FolderMinus size={17} aria-hidden="true" />Remove from {shown.item.groupName}
              </button>
            )}
          </>
        )}
        <span className="spacer" />
        <button className="icon-button" disabled={!previousId} onClick={() => previousId && onOpen(previousId)} aria-label="Previous message"><ChevronLeft size={18} /></button>
        <button className="icon-button" disabled={!nextId} onClick={() => nextId && onOpen(nextId)} aria-label="Next message"><ChevronRight size={18} /></button>
      </div>

      {error && (
        <div className="state" role="alert">
          <h2>This message couldn’t be opened</h2>
          <p>{error}</p>
          <button className="primary" onClick={onBack}>Back to list</button>
        </div>
      )}
      {!shown && !error && <div className="state" role="status"><p>Loading message</p></div>}
      {shown && (
        <article className="message">
          <h1 ref={heading} tabIndex={-1}><span className="private">{subjectLabel(shown.item.subject)}</span></h1>
          <p className="grouping">
            {shown.item.groupName ? <span className="group-tag">{shown.item.groupName}</span> : 'Not in a group. '}
            <span className="private">{shown.item.reason}</span>.
          </p>
          <div className="envelope">
            <span className={`tile private ${toneClass(senderLabel(shown.item.from))}`} aria-hidden="true">{initial(senderLabel(shown.item.from))}</span>
            <div>
              <p className="from">
                {shown.item.from.name && <strong className="private">{shown.item.from.name}</strong>}
                <span className="address private">{shown.item.from.address ?? 'No sender address'}</span>
              </p>
              <p className="to">to <span className="private">{shown.item.to.join(', ') || 'unknown recipient'}</span></p>
            </div>
            <time dateTime={new Date(shown.item.internalDateMs).toISOString()}>{fullDate(shown.item.internalDateMs)}</time>
          </div>
          {shown.code && <CodeBox key={shown.item.id} code={shown.code} />}
          <div className="body-text">{shown.bodyText ? <span className="private">{shown.bodyText}</span> : <span className="muted">This message has no text.</span>}</div>
          {live && <p className="hint plain-note">Shown as plain text, without links or pictures.</p>}
          {shown.attachments.length > 0 && (
            <section className="attachments">
              <h2>Attachments</h2>
              <ul>
                {shown.attachments.map((file) => (
                  <li key={file.id}><Paperclip size={16} aria-hidden="true" /><span className="private">{file.filename}</span><span className="muted">{fileSize(file.sizeBytes)}</span></li>
                ))}
              </ul>
              <p className="hint">{live ? 'MailNest can’t download files yet. Open this message in Gmail to get them.' : 'Sample names only. Demo messages have no files to download.'}</p>
            </section>
          )}
        </article>
      )}
    </section>
  );
}

/** The code in the opened message, large, with a button that puts it on the clipboard. */
function CodeBox({ code }: { code: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try {
      await unwrap(api.copyCode({ code }));
      setState('copied');
    } catch {
      setState('failed');
    }
  };
  return (
    <section className="code-box" aria-label="One-time code">
      <div>
        <span className="code-label">Code in this message</span>
        <span className="code-value private">{code}</span>
      </div>
      <button className="primary" onClick={() => void copy()}>
        {state === 'copied' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
        {state === 'copied' ? 'Copied' : 'Copy code'}
      </button>
      <p className="sr-only" role="status">{state === 'copied' ? 'Code copied' : state === 'failed' ? 'The code couldn’t be copied' : ''}</p>
      {state === 'failed' && <p className="problem code-problem">Couldn’t copy. Select the code and copy it yourself.</p>}
    </section>
  );
}
