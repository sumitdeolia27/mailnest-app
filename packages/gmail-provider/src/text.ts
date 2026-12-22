import type { AttachmentInfo } from '@mailnest/core';
import { compile } from 'html-to-text';
import type { GmailPart } from './schemas';

const LONGEST_HTML = 2_000_000;
const LONGEST_TEXT = 1_000_000;

/** Prefers UTF-8 when the bytes are valid UTF-8, since senders often declare the wrong charset. */
export function decodeBytes(bytes: Uint8Array, charset = 'utf-8'): string {
  const declared = charset.trim().replace(/^["']|["']$/g, '').toLowerCase();
  // ISO-2022 text is plain ASCII with escape codes, so it would always pass as UTF-8.
  if (!declared.startsWith('iso-2022')) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch { /* Not UTF-8: use the declared charset. */ }
  }
  try {
    return new TextDecoder(declared).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

// Text only: scripts, styles, images, forms and link targets never reach the reader.
const htmlToText = compile({
  wordwrap: false,
  limits: { maxInputLength: LONGEST_HTML, maxDepth: 200 },
  formatters: {
    // Receipts are laid out in tables. Without a gap, “Milk” and “2” would read as “Milk2”.
    cell: (element, walk, builder) => { walk(element.children, builder); builder.addLiteral('  '); },
  },
  selectors: [
    { selector: 'a', options: { ignoreHref: true } },
    ...['img', 'title', 'form', 'button', 'iframe', 'svg', 'noscript', 'template', 'script', 'style'].map((selector) => ({ selector, format: 'skip' })),
    ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({ selector, options: { uppercase: false } })),
    { selector: 'table', format: 'block' },
    { selector: 'tr', format: 'block', options: { leadingLineBreaks: 1, trailingLineBreaks: 1 } },
    { selector: 'td', format: 'cell' },
    { selector: 'th', format: 'cell' },
  ],
});

/** Removes invisible padding that marketing mail uses, without splitting joined letters or emoji. */
const tidy = (text: string) => text
  .replace(/\r\n?/g, '\n')
  .replace(/[\u00a0\u2007]/g, ' ')
  .replace(/[\u00ad\u034f\u200b\u2060\ufeff]/g, '')
  .replace(/[ \t]*[\u200c\u200d][ \t\u200c\u200d]+/g, ' ')
  .replace(/[ \t]+$/gm, '')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const unescape = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? whole;
  const code = decimal ? Number(decimal) : parseInt(hex!, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});

/** Gmail escapes snippets for HTML. We show them as text, so they are unescaped once. */
export const plainSnippet = (snippet: string) => tidy(unescape(snippet)).replace(/\s+/g, ' ');

const headerOf = (part: GmailPart, name: string) => part.headers?.find((header) => header.name.toLowerCase() === name)?.value ?? '';
const isFile = (part: GmailPart) => !!part.filename || /^attachment/i.test(headerOf(part, 'content-disposition'));

export type LoadPart = (attachmentId: string) => Promise<string | null>;

/** Finds the readable text: plain text when the sender gave some, otherwise the HTML as text. */
export async function readBody(root: GmailPart, loadPart: LoadPart): Promise<string> {
  const read = async (part: GmailPart): Promise<string> => {
    if (isFile(part)) return '';
    const type = (part.mimeType ?? 'text/plain').toLowerCase();
    if (part.parts?.length) {
      const texts: { type: string; text: string }[] = [];
      for (const child of part.parts) {
        const text = await read(child);
        if (text.trim()) texts.push({ type: (child.mimeType ?? 'text/plain').toLowerCase(), text });
      }
      // The last alternative is the richest one, but plain text is the safest to read.
      if (type === 'multipart/alternative') return (texts.find((item) => item.type === 'text/plain') ?? texts.at(-1))?.text ?? '';
      return texts.map((item) => item.text).join('\n\n');
    }
    if (type !== 'text/plain' && type !== 'text/html') return '';
    const data = part.body?.data ?? (part.body?.attachmentId ? await loadPart(part.body.attachmentId) : null);
    if (!data) return '';
    const charset = /charset\s*=\s*("[^"]*"|[^;\s]+)/i.exec(headerOf(part, 'content-type'))?.[1];
    const text = decodeBytes(Buffer.from(data, 'base64url'), charset);
    return type === 'text/html' ? htmlToText(text) : text;
  };
  const text = tidy(await read(root));
  return text.length > LONGEST_TEXT ? `${text.slice(0, LONGEST_TEXT)}\n\n[The rest of this very long message isn’t shown.]` : text;
}

/** Names come from strangers, so control and direction-changing characters are dropped. */
const safeName = (name: string) => name.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '').trim() || 'Unnamed file';

export function listAttachments(root: GmailPart): AttachmentInfo[] {
  const files: AttachmentInfo[] = [];
  const walk = (part: GmailPart) => {
    if (isFile(part)) {
      files.push({ id: `file-${files.length + 1}`, filename: safeName(part.filename ?? ''), mimeType: part.mimeType ?? '', sizeBytes: part.body?.size ?? 0 });
    } else part.parts?.forEach(walk);
  };
  walk(root);
  return files;
}
