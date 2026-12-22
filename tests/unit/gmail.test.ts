import { findCode, mayHoldCode } from '@mailnest/core';
import { decodeWords, listAttachments, parseAddresses, plainSnippet, QuotaLimiter, readBody } from '@mailnest/gmail-provider';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError, parseClientFile } from '../../apps/desktop/src/main/auth/oauth';
import { CLIENT_FILE, CLIENT_ID, textPart } from '../support/stand-in-google';

const nothing = async () => null;

describe('address headers', () => {
  it.each([
    ['Nila Rao <nila@mail.example>', [{ name: 'Nila Rao', address: 'nila@mail.example' }]],
    ['nila@mail.example', [{ name: null, address: 'nila@mail.example' }]],
    ['"Rao, Nila" <nila@mail.example>, b@mail.example', [{ name: 'Rao, Nila', address: 'nila@mail.example' }, { name: null, address: 'b@mail.example' }]],
    ['"A \\"B\\" C" <a@mail.example>', [{ name: 'A "B" C', address: 'a@mail.example' }]],
    ['Shop (support, team) <help@shop.example>', [{ name: 'Shop', address: 'help@shop.example' }]],
    ['=?UTF-8?B?4KSG4KS24KS+?= <asha@mail.example>', [{ name: 'आशा', address: 'asha@mail.example' }]],
    ['Friends: a@mail.example, b@mail.example;', [{ name: null, address: 'a@mail.example' }, { name: null, address: 'b@mail.example' }]],
    ['', []],
    ['undisclosed-recipients:;', []],
  ])('reads %s', (header, expected) => expect(parseAddresses(header)).toEqual(expected));

  it('never takes a display name for the address', () => {
    expect(parseAddresses('"billing@valorant.example" <thief@evil.example>')[0]).toEqual({ name: 'billing@valorant.example', address: 'thief@evil.example' });
    expect(parseAddresses('"pay@valorant.example"')[0]).toEqual({ name: 'pay@valorant.example', address: null });
    expect(parseAddresses('"<pay@valorant.example>" <thief@evil.example>')[0]!.address).toBe('thief@evil.example');
    expect(parseAddresses('thief@evil.example (<pay@valorant.example>)')[0]!.address).toBe('thief@evil.example');
  });
  it('decodes split and quoted-printable words', () => {
    expect(decodeWords('=?utf-8?Q?Caf=C3=A9_?= =?utf-8?q?menu?=')).toBe('Café menu');
    expect(decodeWords('=?iso-8859-1?Q?Ol=E9?= plain')).toBe('Olé plain');
  });
});

describe('message text', () => {
  it('prefers plain text and never includes attached files', async () => {
    const root = {
      mimeType: 'multipart/mixed',
      parts: [
        { mimeType: 'multipart/alternative', parts: [textPart('Plain version'), textPart('<p>HTML version</p>', 'text/html')] },
        { ...textPart('Secret file'), filename: 'notes.txt', body: { attachmentId: 'a', size: 11 } },
      ],
    };
    expect(await readBody(root, nothing)).toBe('Plain version');
    expect(listAttachments(root)).toEqual([{ id: 'file-1', filename: 'notes.txt', mimeType: 'text/plain', sizeBytes: 11 }]);
  });
  it('reads HTML as text, without scripts, forms, pictures or link targets', async () => {
    const html = '<html><head><title>T</title><style>p{color:red}</style></head><body><h1>Your order</h1><script>steal()</script><table><tr><td><table><tr><td>Milk</td><td>2</td></tr><tr><td>Bread</td><td>1</td></tr></table></td></tr></table>'
      + '<p>Hi&nbsp;there &amp; welcome<br>next</p><img src="https://track.example/p.gif" alt="pixel"><a href="https://track.example/x">Track it</a><form><input value="x"><button>Pay</button></form></body></html>';
    const text = await readBody(textPart(html, 'text/html'), nothing);
    expect(text).toMatch(/^Your order/);
    expect(text).toMatch(/^Milk +2\nBread +1$/m);
    expect(text).toContain('Hi there & welcome\nnext');
    expect(text).toContain('Track it');
    expect(text).not.toMatch(/steal|color|track\.example|pixel|Pay/);
  });
  it('falls back to HTML when the plain part is empty', async () => {
    const root = { mimeType: 'multipart/alternative', parts: [textPart('  \n'), textPart('<p>Hello</p>', 'text/html')] };
    expect(await readBody(root, nothing)).toBe('Hello');
  });
  it('handles old charsets, wrong charsets and text kept apart', async () => {
    const latin = { ...textPart('x', 'text/plain', 'iso-8859-1'), body: { data: Buffer.from('Olé', 'latin1').toString('base64url') } };
    expect(await readBody(latin, nothing)).toBe('Olé');
    expect(await readBody(textPart('नमस्ते', 'text/plain', 'iso-8859-1'), nothing)).toBe('नमस्ते');
    expect(await readBody({ mimeType: 'text/plain', body: { data: Buffer.from('Ol\xe9', 'latin1').toString('base64url') }, headers: [{ name: 'content-type', value: 'text/plain; charset=nonsense' }] }, nothing)).toBe('Olé');
    expect(await readBody({ mimeType: 'text/plain', body: { attachmentId: 'big' } }, async () => Buffer.from('Loaded').toString('base64url'))).toBe('Loaded');
  });
  it('survives deep nesting and huge HTML', async () => {
    const deep = await readBody(textPart(`${'<div>'.repeat(5000)}deep${'</div>'.repeat(5000)}<p>after</p>`, 'text/html'), nothing);
    expect(deep).toContain('after');
    const started = Date.now();
    await readBody(textPart('<p>word </p>'.repeat(200_000), 'text/html'), nothing);
    expect(Date.now() - started).toBeLessThan(8000);
  }, 15_000);
  it('makes file names safe to show', () => {
    expect(listAttachments({ filename: 'invoice\u202Efdp.exe', body: { attachmentId: 'a' } })[0]!.filename).toBe('invoicefdp.exe');
  });
  it('cleans previews once, keeping emoji and joined letters whole', () => {
    expect(plainSnippet('Tom &amp; Jerry&#39;s &amp;lt;b&amp;gt; \u034f \u200c \u034f \u200c end')).toBe("Tom & Jerry's &lt;b&gt; end");
    expect(plainSnippet('👩‍🎓 क्‍ष ok')).toBe('👩‍🎓 क्‍ष ok');
  });
});

describe('codes in previews', () => {
  it.each([
    'Your verification code is 482913', 'OTP: 4821 do not share', '123 456 is your login code', 'Use security code 123-456', 'G-482913 is your Google verification code',
    'Your one-time password: 9382', 'Enter this code X7K2P9 to sign in',
    '482913 is your Instagram code', 'Use 482913 to sign in to Netflix', 'Steam Guard code 4F8K2', '482913 is your WhatsApp code',
    'Enter 482913 to confirm your email', 'Your Discord login code: 482913',
  ])('hides %s', (text) => expect(mayHoldCode(text)).toBe(true));
  it.each([
    'Your order of ₹1,499 has shipped', 'Meeting moved to 14:30 on 22 December', 'Invoice 20261221 is ready', 'New sign-in from Chrome on Windows', 'Read our code of conduct',
    'Your account was verified', 'Flight AI2041 is on time', 'Your bill of ₹4,829 is due', 'Order #48291 has shipped',
  ])('keeps %s', (text) => expect(mayHoldCode(text)).toBe(false));
  it.each(['Sign in on 22/12/2026 at 10:42', 'Confirm your booking for 2026/12/22'])('keeps the date in %s', (text) => expect(mayHoldCode(text)).toBe(false));
});

describe('finding the code to copy', () => {
  it.each([
    ['482913 is your Instagram code', '', '482913'],
    ['G-482913 is your Google verification code', '', '482913'],
    ['Sign in to Netflix', 'Hi,\nUse 482913 to sign in.', '482913'],
    ['Your verification code', 'Hello,\nYour verification code is:\n\n123 456\n\nIt expires in 10 minutes.', '123456'],
    ['Steam Guard', 'Here is the Steam Guard code you need to log in:\n4F8K2\nThanks', '4F8K2'],
    ['New sign-in', 'We noticed a new sign-in on 22/12/2026 from Windows.\nYour code is 7391.', '7391'],
  ])('finds the code in “%s”', (subject, body, code) => expect(findCode(subject, body)).toBe(code));
  it.each([
    ['New sign-in to your account', 'We noticed a new sign-in on 22/12/2026 from Windows.'],
    ['Order shipped', 'Your order 48291 has shipped.'],
    ['Your code', 'Here it is. Enjoy the week.'],
  ])('finds none in “%s”', (subject, body) => expect(findCode(subject, body)).toBeNull());
});

describe('request pacing', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('never spends more than 6,000 units in any minute', async () => {
    const limiter = new QuotaLimiter();
    const sent: number[] = [];
    for (let index = 0; index < 700; index += 1) void limiter.run(20, false, async () => { sent.push(Date.now()); });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(sent).toHaveLength(700);
    for (const start of sent) expect(sent.filter((at) => at >= start && at < start + 60_000).length * 20).toBeLessThanOrEqual(6000);
  });
  it('lets an opened message go before background loading', async () => {
    const limiter = new QuotaLimiter(60, 60);
    const order: string[] = [];
    for (let index = 0; index < 20; index += 1) void limiter.run(20, false, async () => { order.push('load'); });
    void limiter.run(60, true, async () => { order.push('open'); });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(order.indexOf('open')).toBeLessThanOrEqual(4);
    expect(order).toHaveLength(21);
  });
});

describe('the Google sign-in file', () => {
  const problem = (text: string) => { try { parseClientFile(text); return null; } catch (error) { return error instanceof AuthError ? error.problem : 'other'; } };
  it('reads only the ID and secret', () => expect(parseClientFile(CLIENT_FILE)).toEqual({ id: CLIENT_ID, secret: 'stand-in-secret' }));
  it('explains the wrong file', () => {
    expect(problem('not json')).toBe('bad_file');
    expect(problem('')).toBe('bad_file');
    expect(problem('{"installed":{"client_id":"https://evil.example"}}')).toBe('bad_file');
    expect(problem('{"web":{"client_id":"1-a.apps.googleusercontent.com"}}')).toBe('web_client');
  });
});
