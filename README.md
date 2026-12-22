# MailNest

A Windows desktop mail client that gathers related messages into one expandable row, using rules you set. No AI, no server, and nothing in Gmail is changed.

**Status:** the app runs on fictional demo mail or on your own Gmail, read-only. The Gmail connection is tested against a stand-in server and has been used with one real account. Groups and your corrections are saved for your Gmail account, encrypted by Windows; demo groups are not saved. See [the plan](docs/IMPLEMENTATION_PLAN.md) for what comes next.

## Screenshots
Taken in demo mode, so every message, sender and address in them is fictional.

![MailNest's grouped inbox: three Valorant messages from different senders open as one expandable group](docs/screenshots/grouped-inbox.png)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/dark-mode.png" alt="The same inbox in dark mode"><br>Dark mode, by choice or following Windows</td>
    <td width="50%"><img src="docs/screenshots/reader.png" alt="A message open in the reader, with its group and sender domain"><br>A message opens in the reader</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/new-group.png" alt="The New group form listing the two messages that will join"><br>A new group shows which messages will join before you make it</td>
    <td width="50%"><img src="docs/screenshots/group-search.png" alt="Groups filtered by name in the sidebar"><br>Find a group by name; drag the sidebar edge to resize it</td>
  </tr>
</table>

## Run it
Needs Node.js 22.12 or newer. Run these commands in this `mailnest-pc` folder. The product brief and designs it was built from are in the folder above it.

| Command | What it does |
|---|---|
| `npm ci` | Install the exact locked packages |
| `npm start` | Build and open the app |
| `npm run dev` | Open the app with live reload while editing |
| `npm run typecheck` | Check types |
| `npm test` | Unit and integration tests |
| `npm run test:e2e` | Build, then drive the real app |
| `npm run package` | Build the Windows installer into `apps/desktop/release` |

## Install on Windows
Run `npm run package`, then open `apps/desktop/release/MailNest-Setup-0.1.0.exe`.

- The installer isn't signed yet, because MailNest has no code-signing certificate. Windows SmartScreen may say “Windows protected your PC”: choose More info, then Run anyway. Do this only for an installer you built yourself.
- It installs for your Windows account only, without administrator rights, and adds MailNest to the Start menu and the desktop.
- The installed app and `npm start` use the same data folder, `%APPDATA%\MailNest`, so your sign-in, groups and saved mail carry over. Only one of them can be open at a time.
- The installed app is locked down further: it can't be run as plain Node, has no developer tools, and loads only its own checked app archive.
- Uninstall it from Settings → Apps → Installed apps. Your data folder stays; delete `%APPDATA%\MailNest` to remove it too.

## Connect Gmail
Google needs an app to be registered before it can read Gmail. You do this once, in your own Google account:

1. Create a project in [Google Cloud](https://console.cloud.google.com/projectcreate).
2. Turn on the [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) for it.
3. Set up the [sign-in page](https://console.cloud.google.com/auth/overview): choose External, then add your own address under Audience, Test users.
4. Create a [client](https://console.cloud.google.com/auth/clients) of type Desktop app and download its JSON file. Keep it out of this folder.
5. In MailNest, choose Connect Gmail and pick that file.

While the Google project is in testing, Google asks you to sign in again every 7 days.

### Sign in with Google, without the file
To build your own client into MailNest, save that JSON file as `apps/desktop/google-client.local.json` before `npm run build` or `npm run package`. It is ignored by git and never written into the code. The welcome screen then shows Sign in with Google, which opens Google's page straight away.

- Only addresses listed under Test users can sign in while the project is in testing. Letting anyone sign in needs Google's app verification, and for `gmail.readonly` a paid security assessment.
- A desktop app can't keep its client secret hidden: anyone with the installer could read it. Google expects this for Desktop app clients, and the sign-in still uses PKCE and your own browser. Share such an installer only with people you trust.
- A sign-in file chosen in MailNest takes the place of the built-in one.
- After Google, the browser tab shows Welcome to MailNest only once signing in has worked. Its Open MailNest button brings the installed app to the front through a `mailnest://` link, which the installed app registers for your Windows account and the uninstaller removes. With `npm start` the button does nothing.

What MailNest does with your mail:
- It asks for one permission, `gmail.readonly`. It can't send, delete, label or mark anything as read.
- Saved in the app's data folder, encrypted by Windows: the sign-in (`gmail-account.bin`), your groups (`groups.bin`) and the mail list (`mail-cache.bin`: sender, subject, date, preview and labels). Message text is never saved, nor a subject or preview that may contain a one-time code. With the list saved, MailNest opens at once, shows mail offline and asks Gmail only for what changed.
- Mail from one company's domain is grouped automatically once two or more messages arrive. Personal addresses such as Gmail stay separate. Turn this off in Settings.
- The first time, it loads the newest 500 messages, then quietly saves the rest of the mailbox in the background, a little at a time (up to 50,000 messages; Settings → Offline mail turns this off). Gmail's limits allow about 250 messages a minute, so a mailbox of 10,000 takes about 40 minutes once. After that it opens with the saved list and asks Gmail only what changed: every 15 seconds, and each time you come back to the window. That is one small request each time, well inside Gmail's limits. Instant push from Google would need a paid Google Cloud service, so MailNest doesn't use it.
- Messages are shown as plain text, without links or pictures. Attachments are listed but can't be downloaded yet.
- A preview that may contain a one-time code is hidden in the list. Subjects are shown as sent. Settings → One-time codes shows them in the list and in notifications instead; they are still never saved.
- When you open a message with a code, the code is shown large with a Copy code button. MailNest never copies or sends a code by itself.
- Open a group from the sidebar to rename or delete it. This changes MailNest only, never Gmail. A deleted automatic group isn't made again until you bring it back in Settings.

## Keys
Ctrl+K searches. Up and Down move between rows, Enter opens a message or group, Esc returns to the list. Ctrl and + or − change the size of everything.

Drag the right edge of the sidebar to make it wider or narrower; drag it far left to fold it to icons, double-click it for the usual width, or focus it and use the arrow keys, Home and End. The width lasts until MailNest closes. The magnifier next to Groups finds a group by name.

Settings → Appearance picks System default (follows Windows' light or dark app mode), Light or Dark; MailNest remembers the choice in `appearance.json` in its data folder. Settings → Screenshots → Blur private details draws senders, subjects, previews, message text, one-time codes and your address blurred, so a screenshot can be shared; group names stay readable, and it turns off when MailNest closes.

## How it fits together
The interface runs in a sandbox and can send only the requests listed in `apps/desktop/src/shared/channels.ts`. The main process checks where each request came from and its contents, then asks the mail service. Grouping, sorting and search live in `packages/core`, which knows nothing about Electron or Gmail. `packages/provider-contract` is what any mail source must offer; `packages/gmail-provider` and `packages/demo-provider` implement it. Google sign-in lives in `apps/desktop/src/main/auth`, and its tokens never leave the main process.
