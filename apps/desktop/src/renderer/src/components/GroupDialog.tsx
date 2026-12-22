import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { GroupDraftRequest, GroupPreview } from '../../../shared/api';
import { DRAFT_LIMITS } from '../../../shared/limits';
import { api, messageOf, unwrap } from '../lib/api';
import { plural, senderLabel, subjectLabel } from '../lib/format';

export interface GroupPrefill {
  senders?: string[];
  phrases?: string[];
  messageIds?: string[];
}

interface Props {
  prefill: GroupPrefill;
  onClose(): void;
  onCreated(name: string, groupId: string): void;
  /** Where the group is kept: saved on this computer, kept until MailNest closes, or nowhere yet. */
  saved: 'saved' | 'failed' | null;
}

const split = (value: string, at: RegExp) => value.split(at).map((line) => line.trim()).filter(Boolean);

/** Says what is too long before the request would be refused without a useful reason. */
function overLimit({ senders, subjectPhrases }: GroupDraftRequest): string | null {
  if (senders.length > DRAFT_LIMITS.senders) return `A group can have up to ${DRAFT_LIMITS.senders} senders. This one has ${senders.length}.`;
  if (senders.some((sender) => sender.length > 320)) return 'One of the senders is too long to be an address.';
  if (subjectPhrases.length > DRAFT_LIMITS.phrases) return `A group can have up to ${DRAFT_LIMITS.phrases} subject phrases. This one has ${subjectPhrases.length}.`;
  if (subjectPhrases.some((phrase) => phrase.length > 200)) return 'Each subject phrase can have up to 200 characters.';
  return null;
}

export function GroupDialog({ prefill, onClose, onCreated, saved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [senders, setSenders] = useState((prefill.senders ?? []).join('\n'));
  const [phrases, setPhrases] = useState((prefill.phrases ?? []).join('\n'));
  const [includeSubdomains, setIncludeSubdomains] = useState(false);
  const [preview, setPreview] = useState<GroupPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const draft: GroupDraftRequest = useMemo(
    () => ({ name, senders: split(senders, /[\n,;]+/), includeSubdomains, subjectPhrases: split(phrases, /\n+/), messageIds: prefill.messageIds ?? [] }),
    [name, senders, includeSubdomains, phrases, prefill],
  );

  const limit = overLimit(draft);

  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  useEffect(() => {
    if (limit) return;
    let current = true;
    const timer = window.setTimeout(() => {
      unwrap(api.previewGroup(draft)).then(
        (next) => { if (current) { setPreview(next); setError(null); } },
        (reason: unknown) => { if (current) { setPreview(null); setError(messageOf(reason)); } },
      );
    }, 150);
    return () => { current = false; window.clearTimeout(timer); };
  }, [draft, limit]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { groupId } = await unwrap(api.createGroup(draft));
      // Closing first lets the browser put focus back where it was.
      dialog.current?.close();
      onCreated(name.trim(), groupId);
    } catch (reason) {
      setError(messageOf(reason));
      setSaving(false);
    }
  };

  const hasRules = draft.senders.length > 0 || draft.messageIds.length > 0;

  return (
    <dialog ref={dialog} className="dialog" onClose={onClose} aria-labelledby="group-title">
      <form onSubmit={save}>
        <h2 id="group-title">New group</h2>

        <label htmlFor="group-name">Name</label>
        <input id="group-name" value={name} maxLength={60} autoFocus onChange={(event) => setName(event.target.value)} />
        {preview?.nameTaken && <p className="problem">A group with this name already exists.</p>}

        <label htmlFor="group-senders">Senders</label>
        <textarea id="group-senders" rows={3} value={senders} onChange={(event) => setSenders(event.target.value)} aria-describedby="senders-hint" />
        <p className="hint" id="senders-hint">One address or domain per line, such as office@university.example or library.example. A domain matches everyone who sends from it.</p>
        {!!preview?.invalid.length && <p className="problem">Not a valid address or domain: {preview.invalid.join(', ')}</p>}

        <label className="check">
          <input type="checkbox" checked={includeSubdomains} onChange={(event) => setIncludeSubdomains(event.target.checked)} />
          Also match subdomains, such as news.library.example
        </label>

        <label htmlFor="group-phrases">Subject must contain (optional)</label>
        <textarea id="group-phrases" rows={2} value={phrases} onChange={(event) => setPhrases(event.target.value)} aria-describedby="phrases-hint" />
        <p className="hint" id="phrases-hint">One phrase per line; any of them can match. This narrows the domains above and doesn’t affect exact addresses.</p>

        <section className="preview" aria-live="polite">
          {limit ? <p className="problem">{limit}</p> : !hasRules || !preview ? <p>Add a sender to see which messages match.</p> : (
            <>
              <h3>{preview.matched ? `${plural(preview.matched, 'message')} will join this group` : 'No synced messages match yet'}</h3>
              <ul>{preview.examples.map((item) => <li key={item.id}><strong className="private">{subjectLabel(item.subject)}</strong> <span className="private">{senderLabel(item.from)}</span></li>)}</ul>
              {preview.leaving.map(({ groupName, count }) => <p key={groupName} className="problem">{plural(count, 'message')} will leave {groupName}.</p>)}
              {preview.toReview > 0 && <p className="problem">{plural(preview.toReview, 'message')} will move to Needs review because two groups match equally.</p>}
            </>
          )}
        </section>

        {error && <p className="problem" role="alert">{error}</p>}
        <p className="hint">{saved === 'saved' ? 'The group is saved on this computer and comes back when you reopen MailNest.' : 'Groups made in the demo, or while saving isn’t working, last until you close MailNest.'}</p>
        <div className="dialog-actions">
          <button type="button" className="text-button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="primary" disabled={saving || !!limit || !name.trim() || !hasRules || !!preview?.nameTaken || !!preview?.invalid.length}>Create group</button>
        </div>
      </form>
    </dialog>
  );
}
