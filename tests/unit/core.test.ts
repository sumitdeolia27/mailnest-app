import {
  classify, classifyAll, domainMatches, EMPTY_SEARCH, inView, matchesSearch, NO_CORRECTIONS, normalizeDomain,
  parseAddress, projectRows, rulesFromDraft, VIEW_KINDS, type MailGroup,
} from '@mailnest/core';
import { describe, expect, it } from 'vitest';
import { domainGroup, message } from './helpers';

describe('addresses', () => {
  it('lowercases the domain and keeps the local part exactly', () => {
    expect(parseAddress('Sam.R+Games@Valorant.EXAMPLE')).toEqual({
      local: 'Sam.R+Games', domain: 'valorant.example', full: 'Sam.R+Games@valorant.example',
    });
  });
  it.each(['', 'plain', '@a.example', 'a b@a.example', 'a@b@c.example', 'x@localhost', 'x@127.0.0.1', 'x@[::1]'])(
    'rejects %j', (value) => expect(parseAddress(value)).toBeNull());
  it('encodes international domains', () => expect(normalizeDomain('bücher.example')).toBe('xn--bcher-kva.example'));
  it.each(['a.example/path', 'a.example:80', 'user@a.example', '-a.example', 'a..example', '%61.example'])(
    'rejects domain %j', (value) => expect(normalizeDomain(value)).toBeNull());
  it('matches whole host labels only', () => {
    expect(domainMatches('valorant.example', 'valorant.example', false)).toBe(true);
    expect(domainMatches('notvalorant.example', 'valorant.example', true)).toBe(false);
    expect(domainMatches('valorant.example.claim-prize.example', 'valorant.example', true)).toBe(false);
    expect(domainMatches('mail.valorant.example', 'valorant.example', false)).toBe(false);
    expect(domainMatches('mail.valorant.example', 'valorant.example', true)).toBe(true);
  });
});

describe('classify', () => {
  const game = domainGroup('game', ['valorant.example', 'riot-billing.example']);

  it('joins several domains into one group', () => {
    for (const address of ['a@valorant.example', 'b@riot-billing.example']) {
      expect(classify(message('m', address), [game], NO_CORRECTIONS)).toMatchObject({ source: 'rule', groupId: 'game' });
    }
  });
  it('never trusts the display name', () => {
    const spoof = message('m', 'x@evil.example', { from: { name: 'valorant.example', address: 'x@evil.example' } });
    expect(classify(spoof, [game], NO_CORRECTIONS).source).toBe('unassigned');
  });
  it('leaves a missing sender unassigned', () => {
    expect(classify(message('m', null), [game], NO_CORRECTIONS)).toMatchObject({ source: 'unassigned', groupId: null });
  });
  it('sends an equal match to review', () => {
    const other = domainGroup('bills', ['riot-billing.example']);
    expect(classify(message('m', 'b@riot-billing.example'), [game, other], NO_CORRECTIONS))
      .toMatchObject({ source: 'review', candidateIds: ['game', 'bills'] });
  });
  it('ranks address over domain with subject over domain', () => {
    const mail = message('m', 'b@riot-billing.example', { subject: 'Payment receipt' });
    const receipts = domainGroup('receipts', ['riot-billing.example'], { subjectPhrases: ['RECEIPT'] });
    const exact: MailGroup = { id: 'exact', name: 'Exact', rules: [{ id: 'r', mode: 'include', kind: 'address', address: 'b@riot-billing.example' }] };
    expect(classify(mail, [game, receipts], NO_CORRECTIONS).groupId).toBe('receipts');
    expect(classify(mail, [game, receipts, exact], NO_CORRECTIONS).groupId).toBe('exact');
  });
  it('treats a subject phrase alone as a suggestion', () => {
    const keyword: MailGroup = { id: 'k', name: 'K', rules: [{ id: 'r', mode: 'include', kind: 'keyword', phrases: ['hello'] }] };
    expect(classify(message('m', 'a@x.example'), [keyword], NO_CORRECTIONS)).toMatchObject({ source: 'review', groupId: null });
  });
  it('honours exclude rules, removals and manual choices in that order', () => {
    const excluding: MailGroup = { ...game, rules: [...game.rules, { id: 'x', mode: 'exclude', kind: 'address', address: 'ads@valorant.example' }] };
    const ad = message('m', 'ads@valorant.example');
    expect(classify(ad, [excluding], NO_CORRECTIONS).source).toBe('unassigned');
    expect(classify(ad, [game], { manual: new Map(), exclusions: new Map([['m', new Set(['game'])]]) }).source).toBe('unassigned');
    expect(classify(ad, [excluding], { manual: new Map([['m', 'game']]), exclusions: new Map() }).source).toBe('manual');
  });
  it('ignores a manual choice whose group is gone', () => {
    expect(classify(message('m', 'a@x.example'), [game], { manual: new Map([['m', 'old']]), exclusions: new Map() }).source).toBe('unassigned');
  });
});

describe('projectRows', () => {
  const groups = [domainGroup('g', ['a.example'])];
  const mail = [
    message('m2', 'x@b.example', { internalDateMs: 30 }),
    message('m1', 'x@a.example', { internalDateMs: 40, unread: true }),
    message('m4', 'x@a.example', { internalDateMs: 10 }),
    message('m3', 'x@b.example', { internalDateMs: 30 }),
  ];
  const membership = classifyAll(mail, groups, NO_CORRECTIONS);

  it('shows every message once, newest first, with ties ordered by ID', () => {
    const rows = projectRows(mail, groups, membership, 'grouped');
    expect(rows.map((row) => row.key)).toEqual(['g:g', 'm:m2', 'm:m3']);
    expect(rows[0]).toMatchObject({ unread: 1, messages: [{ id: 'm1' }, { id: 'm4' }] });
    expect(projectRows(mail, groups, membership, 'individual').map((row) => row.key)).toEqual(['m:m1', 'm:m2', 'm:m3', 'm:m4']);
  });
  it('does not change its input', () => expect(mail.map((item) => item.id)).toEqual(['m2', 'm1', 'm4', 'm3']));
});

describe('search and views', () => {
  const mail = message('m', 'receipts@riot-billing.example', {
    subject: 'Payment receipt', snippet: 'Thank you', internalDateMs: 500,
    hasAttachments: true,
  });
  const matches = (criteria: Partial<typeof EMPTY_SEARCH>) => matchesSearch(mail, 'Valorant', { ...EMPTY_SEARCH, ...criteria });

  it('finds by group name, subject and sender', () => {
    expect([matches({ text: 'valorant' }), matches({ text: 'payment' }), matches({ text: 'riot-billing' }), matches({ text: 'valorant payment' })]).toEqual([true, true, true, true]);
    expect(matches({ text: 'zepto' })).toBe(false);
  });
  it('applies every panel field', () => {
    expect(matches({ from: 'riot', to: 'you@', subject: 'receipt', words: 'thank', without: 'refund', afterMs: 500, beforeMs: 501, hasAttachment: true, overBytes: 99, underBytes: 101 })).toBe(true);
    for (const miss of [{ from: 'zepto' }, { to: 'me@' }, { subject: 'refund' }, { words: 'refund' }, { without: 'thank' }, { afterMs: 501 }, { beforeMs: 500 }, { overBytes: 100 }, { underBytes: 100 }]) {
      expect(matches(miss)).toBe(false);
    }
  });
  it('shows spam and binned mail only in its own view', () => {
    for (const label of ['spam', 'bin'] as const) {
      const hidden = message('m', 'a@x.example', { labels: [label], inInbox: true, starred: true, unread: true });
      const member = { source: 'manual', groupId: 'g', reason: '' } as const;
      expect(VIEW_KINDS.filter((kind) => inView(hidden, member, { kind }))).toEqual([label]);
      expect(inView(hidden, member, { kind: 'group', groupId: 'g' })).toBe(false);
    }
  });
  it.each([['snoozed', 'snoozed'], ['sent', 'sent'], ['draft', 'drafts'], ['purchase', 'purchases'], ['important', 'important'], ['scheduled', 'scheduled']] as const)(
    'files %s mail under %s and All mail', (label, kind) => {
      const filed = message('m', 'a@x.example', { labels: [label], inInbox: false });
      expect(VIEW_KINDS.filter((view) => inView(filed, undefined, { kind: view }))).toEqual([kind, 'all']);
    });
  it('keeps archived mail out of inbox views', () => {
    const archived = message('m', 'a@x.example', { inInbox: false, unread: true });
    expect((['inbox', 'unread', 'unassigned', 'all'] as const).map((kind) => inView(archived, undefined, { kind }))).toEqual([false, false, false, true]);
  });
});

describe('rulesFromDraft', () => {
  it('reads addresses and domains, drops duplicates and reports bad entries', () => {
    const { rules, invalid } = rulesFromDraft({
      name: 'U', senders: ['office@University.example', 'office@university.example', 'library.example', 'not a domain', 'x@'],
      includeSubdomains: true, subjectPhrases: [' due ', ''],
    });
    expect(rules).toEqual([
      { id: 'r1', mode: 'include', kind: 'address', address: 'office@university.example' },
      { id: 'r2', mode: 'include', kind: 'domain', domain: 'library.example', includeSubdomains: true, subjectPhrases: ['due'] },
    ]);
    expect(invalid).toEqual(['not a domain', 'x@']);
  });
});
