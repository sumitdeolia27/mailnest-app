import { ArrowLeft, ExternalLink, FileKey2 } from 'lucide-react';
import { useState } from 'react';
import type { AccountStatus } from '../../../shared/api';
import type { SetupPage } from '../../../shared/limits';
import { Logo } from './Mark';

interface Props {
  account: AccountStatus;
  error: string | null;
  note: string | null;
  onDemo(): void;
  onConnect(): void;
  onCancel(): void;
  onChooseFile(): void;
  onOpenPage(page: SetupPage): void;
}

const STEPS: { page: SetupPage; title: string; text: string }[] = [
  { page: 'project', title: 'Create a project', text: 'Name it MailNest and press Create.' },
  { page: 'api', title: 'Turn on the Gmail API', text: 'Check that MailNest is the chosen project, then press Enable.' },
  { page: 'consent', title: 'Set up the sign-in page', text: 'Choose External. Then open Audience and add your own Gmail address under Test users.' },
  { page: 'client', title: 'Create the sign-in file', text: 'Create a client, choose Desktop app, then download its JSON file.' },
];

export function Welcome({ account, error, note, onDemo, onConnect, onCancel, onChooseFile, onOpenPage }: Props) {
  const [connecting, setConnecting] = useState(false);
  const problem = error && <p className="problem" role="alert">{error}</p>;

  if (account.signingIn) {
    return (
      <main className="welcome">
        <div>
          <Logo />
          <h1>Finish in your browser</h1>
          <p>Google’s sign-in page is open. Choose your account and allow MailNest to read your mail.</p>
          <p className="hint">Google will warn that it hasn’t verified this app. That is expected, because the app belongs to your own Google project. Choose Continue.</p>
          <div className="welcome-actions"><button className="secondary" onClick={onCancel} autoFocus>Cancel</button></div>
        </div>
      </main>
    );
  }

  if (!connecting) {
    return (
      <main className="welcome">
        <div>
          <Logo />
          <h1>Related mail, one row</h1>
          <p>MailNest gathers messages about the same thing into a group you can open, even when they come from different senders.</p>
          <div className="welcome-actions">
            {account.clientReady
              ? <button className="primary" onClick={onConnect} autoFocus>Sign in with Google</button>
              : <button className="primary" onClick={() => setConnecting(true)} autoFocus>Connect Gmail</button>}
            <button className="secondary" onClick={onDemo}>Explore demo</button>
          </div>
          {note && <p role="status">{note}</p>}
          {problem}
          {account.clientReady && <button className="text-button" onClick={onChooseFile}>Use a different sign-in file</button>}
          {account.clientReady && <p className="hint">You sign in on Google’s own page in your browser. MailNest can read your mail, but can’t send, delete or change anything.</p>}
          <p className="hint">The demo uses made-up mail, works offline and touches no account.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="welcome">
      <div className={account.clientReady ? undefined : 'setup'}>
        <button className="tool-button back" onClick={() => setConnecting(false)}><ArrowLeft size={17} aria-hidden="true" />Back</button>
        <h1>Connect your Gmail</h1>
        {account.clientReady ? (
          <>
            <p>You sign in on Google’s own page in your browser. MailNest never sees your password.</p>
            <p>It can read your mail, but it can’t send, delete or change anything.</p>
            <div className="welcome-actions">
              <button className="primary" onClick={onConnect} autoFocus>Continue in browser</button>
              <button className="text-button" onClick={onChooseFile}>Use a different sign-in file</button>
            </div>
            {problem}
            <p className="hint">While your Google project is in testing, Google asks you to sign in again every 7 days.</p>
          </>
        ) : (
          <>
            <p>Google only lets an app read Gmail once it’s registered. You do this once, in your own Google account.</p>
            <ol>
              {STEPS.map(({ page, title, text }) => (
                <li key={page}>
                  <div><strong>{title}</strong><p>{text}</p></div>
                  <button className="tool-button" onClick={() => onOpenPage(page)} aria-label={`Open Google Cloud: ${title}`}>Open<ExternalLink size={15} aria-hidden="true" /></button>
                </li>
              ))}
              <li>
                <div><strong>Choose that file here</strong><p>It’s stored encrypted on this computer.</p></div>
                <button className="primary" onClick={onChooseFile}><FileKey2 size={16} aria-hidden="true" />Choose file</button>
              </li>
            </ol>
            {problem}
          </>
        )}
      </div>
    </main>
  );
}
