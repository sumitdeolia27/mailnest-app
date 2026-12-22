import type { MailAddress } from '@mailnest/core';
import { decodeBytes } from './text';

/** Decodes =?charset?B?...?= words, in case a header still carries them. */
export function decodeWords(value: string): string {
  return value
    .replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)\s+(?==\?[^?]+\?[bq]\?)/gi, '$1')
    .replace(/=\?([^?*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi, (_whole, charset: string, kind: string, text: string) => {
      const bytes = kind.toLowerCase() === 'b'
        ? Buffer.from(text, 'base64')
        : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_hex, code: string) => String.fromCharCode(parseInt(code, 16))), 'latin1');
      return decodeBytes(bytes, charset);
    });
}

/**
 * Splits an address header. Quoted text and comments never count as the address,
 * so a display name that looks like a trusted address cannot stand in for the real one.
 */
export function parseAddresses(header: string): MailAddress[] {
  const found: MailAddress[] = [];
  let name = '';
  let angle: string | null = null;
  let inAngle = false;
  let quoted = false;
  let quotedAny = false;
  let depth = 0;

  const finish = () => {
    const text = decodeWords(name).replace(/\s+/g, ' ').trim();
    const bare = angle === null && !quotedAny && /^[^\s@]+@[^\s@]+$/.test(text);
    const address = angle === null ? (bare ? text : null) : angle.trim() || null;
    if (address || text) found.push({ name: bare ? null : text || null, address });
    name = '';
    angle = null;
    inAngle = quoted = quotedAny = false;
    depth = 0;
  };

  for (let index = 0; index < header.length; index += 1) {
    const char = header[index]!;
    if (quoted) {
      if (char === '\\') { index += 1; name += header[index] ?? ''; }
      else if (char === '"') quoted = false;
      else name += char;
    } else if (depth) {
      if (char === '\\') index += 1;
      else if (char === '(') depth += 1;
      else if (char === ')') depth -= 1;
    } else if (inAngle) {
      if (char === '>') inAngle = false;
      else angle += char;
    } else if (char === '"') quoted = quotedAny = true;
    else if (char === '(') depth = 1;
    else if (char === '<') { inAngle = true; angle = ''; }
    else if (char === ',' || char === ';') finish();
    else if (char === ':') name = '';
    else name += char;
  }
  finish();
  return found;
}
