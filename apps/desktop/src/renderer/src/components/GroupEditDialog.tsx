import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { GroupSummary } from '../../../shared/api';
import { api, messageOf, unwrap } from '../lib/api';
import { plural } from '../lib/format';

interface Props {
  group: GroupSummary;
  action: 'rename' | 'delete';
  onClose(): void;
  /** Called after the change, with what to tell the person. */
  onDone(text: string): void;
}

/** What deleting the group does, said plainly. */
function deleteText({ total, automatic }: GroupSummary): string {
  const mail = total === 1 ? ' Its message will be listed on its own' : total ? ` Its ${plural(total, 'message')} will be listed on their own` : '';
  if (!automatic) return `Nothing changes in Gmail.${mail}${mail ? ', or in another group that matches.' : ''}`;
  return `Nothing changes in Gmail.${mail}${mail ? ', and' : ''} MailNest won’t make this group again. You can bring it back in Settings.`;
}

/** Renames or deletes a group. Both change MailNest only: Gmail and its labels stay as they are. */
export function GroupEditDialog({ group, action, onClose, onDone }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(group.name);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      let text: string;
      if (action === 'rename') {
        const renamed = await unwrap(api.renameGroup({ groupId: group.id, name }));
        text = `Renamed to ${renamed.name}`;
      } else {
        await unwrap(api.deleteGroup({ groupId: group.id }));
        text = `${group.name} deleted`;
      }
      // Closing first lets the browser put focus back where it was.
      dialog.current?.close();
      onDone(text);
    } catch (reason) {
      setError(messageOf(reason));
      setSaving(false);
    }
  };

  const unchanged = name.trim() === group.name;

  return (
    <dialog ref={dialog} className="dialog small" onClose={onClose} aria-labelledby="edit-title">
      {action === 'rename' ? (
        <form onSubmit={submit}>
          <h2 id="edit-title">Rename group</h2>
          <label htmlFor="edit-name">Name</label>
          <input id="edit-name" value={name} maxLength={60} autoFocus onFocus={(event) => event.target.select()} onChange={(event) => { setName(event.target.value); setError(null); }} />
          {group.automatic && <p className="hint">MailNest made this group. It keeps your name from now on.</p>}
          {error && <p className="problem" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="text-button" onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="primary" disabled={saving || !name.trim() || unchanged}>Rename</button>
          </div>
        </form>
      ) : (
        <form onSubmit={submit}>
          <h2 id="edit-title">Delete {group.name}?</h2>
          <p>{deleteText(group)}</p>
          {error && <p className="problem" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="text-button" autoFocus onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="primary danger" disabled={saving}>Delete group</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
