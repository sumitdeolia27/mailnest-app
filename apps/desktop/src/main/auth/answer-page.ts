import markDark from '../../renderer/src/assets/mark-dark.png?inline';
import markLight from '../../renderer/src/assets/mark-light.png?inline';

/** What the browser tab says once Google sends the person back. */
export type AnswerKind = 'welcome' | 'denied' | 'failed' | 'mismatch' | 'nothing';

/** The link the Open MailNest button follows. The installed app only brings its window forward for it. */
export const OPEN_LINK = 'mailnest://open';

const PAGES: Record<AnswerKind, { title: string; text: string; note?: string; open: boolean }> = {
  welcome: {
    title: 'Welcome to MailNest',
    text: 'You’re signed in with Google, and MailNest is loading your mail.',
    note: 'MailNest can read your Gmail, but it can’t send, delete or change anything. You can close this tab.',
    open: true,
  },
  denied: {
    title: 'Gmail wasn’t connected',
    text: 'You didn’t allow MailNest to read your mail, so nothing was connected. Open MailNest to try again.',
    open: true,
  },
  failed: {
    title: 'Gmail wasn’t connected',
    text: 'The sign-in didn’t finish. MailNest shows what went wrong and lets you try again.',
    open: true,
  },
  mismatch: { title: 'This sign-in doesn’t match', text: 'Go back to MailNest and start the sign-in again.', open: false },
  nothing: { title: 'Nothing here', text: 'This address is only used while you sign in to MailNest.', open: false },
};

/** The Content-Security-Policy that goes with a page: its one style block, its two pictures, nothing else. */
export const answerPolicy = (nonce: string) =>
  `default-src 'none'; style-src 'nonce-${nonce}'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** A page with no scripts and nothing loaded from elsewhere. The text is fixed; nothing from the request is shown. */
export function answerPage(kind: AnswerKind, nonce: string): string {
  const { title, text, note, open } = PAGES[kind];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${kind === 'welcome' ? title : `${title} – MailNest`}</title>
<style nonce="${nonce}">
:root {
  color-scheme: light dark;
  --bg: oklch(.977 .008 266); --text: #1c2029; --muted: #596172; --line: #e3e6ee;
  --accent: oklch(.51 .17 266); --accent-dark: oklch(.4 .136 266); --on-accent: #fff;
  --glow: oklch(.62 .17 258 / .16); --mint: oklch(.85 .12 175 / .14);
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: oklch(.175 .012 266); --text: oklch(.94 .008 266); --muted: oklch(.74 .014 266); --line: oklch(.3 .014 266);
    --accent: oklch(.74 .13 266); --accent-dark: oklch(.81 .1 266); --on-accent: oklch(.17 .03 266);
    --glow: oklch(.55 .17 262 / .28); --mint: oklch(.7 .12 175 / .12);
  }
}
* { box-sizing: border-box; }
html { background: var(--bg); }
html, body { min-height: 100%; margin: 0; }
body {
  display: grid; place-items: center; min-height: 100vh; padding: 40px 22px;
  background:
    radial-gradient(56rem 30rem at 50% -6rem, var(--glow), transparent 68%),
    radial-gradient(34rem 22rem at 88% 108%, var(--mint), transparent 70%),
    var(--bg);
  color: var(--text);
  font: 15px/1.6 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;
}
main { width: min(100%, 31rem); text-align: center; }
picture img { display: block; width: 92px; height: auto; margin: 0 auto 30px; }
h1 { margin: 0 0 10px; text-wrap: balance; font: 600 32px/1.2 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif; letter-spacing: -.012em; }
p { margin: 0 auto; max-width: 27rem; color: var(--muted); text-wrap: pretty; }
.open {
  display: inline-flex; align-items: center; justify-content: center; min-height: 46px; margin-top: 30px; padding: 0 30px;
  border-radius: 999px; background: var(--accent); color: var(--on-accent); font-weight: 600; text-decoration: none;
  box-shadow: 0 1px 2px #0002, 0 8px 24px var(--glow); transition: background-color .15s;
}
.open:hover { background: var(--accent-dark); }
.open:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.note { margin-top: 40px; padding-top: 18px; border-top: 1px solid var(--line); font-size: 13px; }
@media (prefers-reduced-motion: reduce) { .open { transition: none; } }
</style>
</head>
<body>
<main>
<picture>
<source media="(prefers-color-scheme: dark)" srcset="${markDark}">
<img src="${markLight}" alt="MailNest" width="92" height="69">
</picture>
<h1>${title}</h1>
<p>${text}</p>
${open ? `<a class="open" href="${OPEN_LINK}">Open MailNest</a>` : ''}
${note ? `<p class="note">${note}</p>` : ''}
</main>
</body>
</html>`;
}
