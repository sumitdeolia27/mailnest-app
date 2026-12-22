import { ArrowLeft } from 'lucide-react';
import type { AccountStatus, Theme } from '../../../shared/api';
import { plural } from '../lib/format';

export type Density = 'compact' | 'comfortable';

interface Props {
  account: AccountStatus;
  density: Density;
  blur: boolean;
  theme: Theme;
  syncedCount: number;
  onDensity(density: Density): void;
  onBlur(on: boolean): void;
  onTheme(theme: Theme): void;
  onAutomatic(on: boolean): void;
  onRestoreGroups(): void;
  onNotifications(on: boolean): void;
  onShowCodes(on: boolean): void;
  onKeepAll(on: boolean): void;
  onLeaveDemo(): void;
  onDisconnect(): void;
  onBack(): void;
}

export function SettingsView({ account, density, blur, theme, syncedCount, onDensity, onBlur, onTheme, onAutomatic, onRestoreGroups, onNotifications, onShowCodes, onKeepAll, onLeaveDemo, onDisconnect, onBack }: Props) {
  return (
    <section className="panel settings" aria-labelledby="settings-title">
      <div className="toolbar">
        <button className="icon-button" onClick={onBack} aria-label="Back to mail" autoFocus><ArrowLeft size={18} /></button>
        <h1 id="settings-title">Settings</h1>
      </div>
      <div className="settings-body">
        <fieldset>
          <legend>Appearance</legend>
          {([['system', 'System default'], ['light', 'Light'], ['dark', 'Dark']] as const).map(([value, label]) => (
            <label key={value} className="check">
              <input type="radio" name="theme" checked={theme === value} onChange={() => onTheme(value)} />{label}
            </label>
          ))}
          <p className="hint">System default follows the light or dark app mode set in Windows. MailNest remembers your choice.</p>
        </fieldset>
        <fieldset>
          <legend>List spacing</legend>
          {([['compact', 'Compact, fits more messages'], ['comfortable', 'Comfortable']] as const).map(([value, label]) => (
            <label key={value} className="check">
              <input type="radio" name="density" checked={density === value} onChange={() => onDensity(value)} />{label}
            </label>
          ))}
          <p className="hint">Press Ctrl and + or − to make everything larger or smaller.</p>
        </fieldset>
        <fieldset>
          <legend>Screenshots</legend>
          <label className="check">
            <input type="checkbox" checked={blur} onChange={(event) => onBlur(event.target.checked)} />
            Blur private details
          </label>
          <p className="hint">Senders, subjects, previews, message text, one-time codes and your address are drawn blurred, so you can share a screenshot. Group names stay readable. This only changes the screen: nothing in MailNest or Gmail changes, and it turns off when MailNest closes.</p>
        </fieldset>
        <fieldset>
          <legend>Groups</legend>
          <label className="check">
            <input type="checkbox" checked={account.automaticGroups} onChange={(event) => onAutomatic(event.target.checked)} />
            Group mail from the same company automatically
          </label>
          <p className="hint">When two or more messages come from one company’s domain, such as receipts and sign-in alerts from zepto.com, they’re collected in a group named after the sender. Mail from personal addresses like Gmail or Outlook stays separate. Groups you make always come first, and you can take a message out of any group.</p>
          {account.deletedGroups > 0 && (
            <p className="hint">
              You deleted {account.deletedGroups === 1 ? 'an automatic group' : `${account.deletedGroups} automatic groups`}, so MailNest doesn’t make {account.deletedGroups === 1 ? 'it' : 'them'} again.
              <button className="text-button" onClick={onRestoreGroups}>Bring {account.deletedGroups === 1 ? 'it' : 'them'} back</button>
            </p>
          )}
          {account.groupsSaved === 'saved' && <p className="hint">Your groups and changes are saved on this computer, encrypted by Windows, and come back when you reopen MailNest.</p>}
          {account.groupsSaved === 'failed' && <p className="hint" role="alert">Your latest group changes couldn’t be saved on this computer. They’ll last until you close MailNest.</p>}
          {account.groupsSaved === null && <p className="hint">Groups made in the demo aren’t saved.</p>}
        </fieldset>
        {account.mode === 'gmail' && (
          <fieldset>
            <legend>Offline mail</legend>
            <label className="check">
              <input type="checkbox" checked={account.keepAllMail} onChange={(event) => onKeepAll(event.target.checked)} />
              Save all my mail on this computer
            </label>
            <p className="hint">MailNest reads your older mail in the background, a little at a time, so the whole mailbox opens at once and shows offline. The first time can take a while for a big mailbox; Gmail limits how fast mail can be read. Up to 50,000 messages are kept. Message text isn’t saved, so opening a message needs the internet.</p>
            {account.allMail && (
              <p className="hint" role="status">
                {plural(account.allMail.saved, 'message')} saved{account.allMail.total ? ` of about ${account.allMail.total.toLocaleString()}` : ''}. Saving continues while MailNest is open.
              </p>
            )}
          </fieldset>
        )}
        {account.mode === 'gmail' && (
          <fieldset>
            <legend>Notifications</legend>
            <label className="check">
              <input type="checkbox" checked={account.notifications} onChange={(event) => onNotifications(event.target.checked)} />
              Show a notification when new mail arrives
            </label>
            <p className="hint">Shown by Windows while MailNest is open but not in front. It names the group and sender. A subject that may contain a one-time code is left out, unless you show codes below.</p>
          </fieldset>
        )}
        {account.mode === 'gmail' && (
          <fieldset>
            <legend>One-time codes</legend>
            <label className="check">
              <input type="checkbox" checked={account.showCodes} onChange={(event) => onShowCodes(event.target.checked)} />
              Show one-time codes in the list and in notifications
            </label>
            <p className="hint">Codes only appear on screen. MailNest never saves them, so after a restart, older code mail shows its code once you open it. An opened message with a code always has a Copy code button.</p>
          </fieldset>
        )}
        {account.mode === 'gmail' ? (
          <>
            <section>
              <h2>Account</h2>
              <p>Connected to <span className="private">{account.email}</span>. {plural(syncedCount, 'message')} loaded. MailNest can read your mail, but it can’t send, delete or change anything.</p>
              <button className="secondary" onClick={onDisconnect}>Disconnect Gmail</button>
              <p className="hint">Disconnecting clears the mail and groups in MailNest and withdraws its access at Google. Nothing in Gmail is deleted.</p>
            </section>
            <section>
              <h2>Privacy</h2>
              <p>So MailNest opens at once and works offline, the list of your mail is saved on this computer: sender, subject, date and preview. Message text is never saved, and a subject or preview that may contain a one-time code is left out. This list, your groups and your sign-in are encrypted by Windows. Mail goes from Google straight to this app and nowhere else.</p>
            </section>
          </>
        ) : (
          <>
            <section>
              <h2>Account</h2>
              <p>You’re using demo mail: {plural(syncedCount, 'made-up message')}. No Gmail account is connected.</p>
              <button className="secondary" onClick={onLeaveDemo}>Leave demo</button>
              <p className="hint">Leaving clears the groups and corrections you made in this session. You can then connect Gmail.</p>
            </section>
            <section>
              <h2>Privacy</h2>
              <p>Message text is loaded when you open a message and isn’t saved. The demo runs entirely on this computer.</p>
            </section>
          </>
        )}
      </div>
    </section>
  );
}
