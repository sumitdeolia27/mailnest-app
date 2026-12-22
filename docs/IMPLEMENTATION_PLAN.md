# MailNest implementation plan

## Layout decision (21 December 2026)
Sumit supplied two screenshots of their own Gmail and chose that arrangement over the three-column mockup. MailNest follows the arrangement: search across the top, sidebar on the left, full-width dense list, a search panel that drops from the search bar, and a reader that replaces the list. The logo, icons, colours and wording are MailNest's own. The screenshots are not stored in this repository because they show a real address and real mail.

| Position in the reference | MailNest |
|---|---|
| Compose | New group |
| Primary / Promotions / Social tabs | Grouped / Individual |
| Labels | Groups |
| Create filter (search panel) | Create group |
| Sidebar: Inbox, Starred, Snoozed, Sent, Drafts, Purchases, More | Same items, read-only views |
| Star button | Read-only star marker |
| Manage labels, Manage subscriptions, app rail, chats | Left out: they would change Gmail or have nothing to show |

After seeing the first version, Sumit asked for a cleaner, minimal look closer to their Gmail. The dark sidebar, letter badges, coloured pills and connector lines were removed, and the palette in `DESIGN_SPEC.md` was replaced by a light blue-grey one.

**Views in Gmail mode:** Snoozed and Purchases come from Gmail's documented searches `in:snoozed` and `category:purchases`. If Gmail refuses one, its view is left out. Scheduled has no documented search, and spam and deleted mail are not downloaded, so those three views appear only in the demo. Both searches still need checking against a real account.

## Project tree
```
apps/desktop/src/main        window, app:// protocol, IPC handlers, mail service
apps/desktop/src/preload     the only bridge to the renderer
apps/desktop/src/shared      IPC channel names, request schemas, response types
apps/desktop/src/renderer    React interface
packages/core                models, address matching, grouping, projection, search
packages/provider-contract   what any mail provider must offer
packages/demo-provider       fictional mail
packages/gmail-provider      read-only Gmail client, sync, quota pacing, mail as plain text
tests/unit, integration, e2e
```

## Milestones
1. **M1, demo desktop app.** Layout, grouped and individual lists, reader, search panel, keyboard use. Grouping runs from rules, not from the fixture's `groupId`. Creating a group and correcting a message work for the session only.
2. **M2, local storage.** SQLite with migrations, persistence across restarts, rename, merge, delete, saved settings.
3. **M3, Gmail.** Built before M2 at Sumit's request on 21 December 2026: system-browser sign-in with PKCE, read-only scope, encrypted sign-in, first load of 500, older mail, minute checks through Gmail's history, recovery from a lost place, limits, lost connection and ended access. Tested with a stand-in Google server. Left: a first run with a real account, and downloading attachments.
4. **M4, release.** Installer, security and accessibility checks, privacy notice.

## Open decision before M2/M3
One-time codes can appear in real subject lines. Previews that may hold a code are already hidden, but subjects are shown as sent because the brief says to keep them intact. Proposed: hide codes in the list and in stored data, and show the full subject only in the opened message.
