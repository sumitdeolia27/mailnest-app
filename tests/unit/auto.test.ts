import { autoGroupName, groupMail, NO_CORRECTIONS, organisationDomain, serviceNames } from '@mailnest/core';
import { describe, expect, it } from 'vitest';
import { domainGroup, message } from './helpers';

const on = { automatic: true, owner: 'me@mailbox.example' };
const named = (id: string, address: string, name: string | null, extra = {}) => ({ ...message(id, address, extra), from: { name, address } });

describe('organisation domain', () => {
  it('joins subdomains of one company and keeps country suffixes whole', () => {
    expect(organisationDomain('mail.zepto.example')).toBe('zepto.example');
    expect(organisationDomain('alerts.bank.co.in')).toBe('bank.co.in');
    expect(organisationDomain('bank.co.in')).toBe('bank.co.in');
  });

  it('never groups personal mailboxes', () => {
    for (const domain of ['gmail.com', 'outlook.com', 'yahoo.co.in', 'icloud.com']) expect(organisationDomain(domain)).toBeNull();
  });
});

describe('automatic group names', () => {
  it('uses the words all senders share, else the domain', () => {
    expect(autoGroupName('zepto.example', ['Zepto', 'Zepto Support', '"zepto" Orders'])).toBe('Zepto');
    expect(autoGroupName('riotgames.example', ['Riot Games', 'VALORANT'])).toBe('Riotgames');
    expect(autoGroupName('shop.example', ['Shop Orders', 'Shop Orders', 'Deals Team'])).toBe('Shop Orders');
    expect(autoGroupName('shop.example', [])).toBe('Shop');
    expect(autoGroupName('shop.example', ['orders@shop.example'])).toBe('Shop');
  });
});

describe('groupMail', () => {
  const mail = [
    named('z1', 'orders@zepto.example', 'Zepto'),
    named('z2', 'support@help.zepto.example', 'Zepto Support'),
    named('one', 'hi@lonely.example', 'Lonely'),
    named('f1', 'asha@gmail.com', 'Asha'),
    named('f2', 'ravi@gmail.com', 'Ravi'),
    named('s1', 'x@sent.example', null, { labels: ['sent'] }),
    named('s2', 'y@sent.example', null, { labels: ['sent'] }),
    named('spam1', 'a@junk.example', null, { labels: ['spam'] }),
    named('spam2', 'b@junk.example', null, { labels: ['spam'] }),
  ];

  it('collects two or more messages from one company and leaves the rest alone', () => {
    const { auto, membership } = groupMail(mail, [], NO_CORRECTIONS, on);
    expect(auto.map((group) => [group.id, group.name])).toEqual([['auto:zepto.example', 'Zepto']]);
    expect(membership.get('z2')).toMatchObject({ source: 'rule', groupId: 'auto:zepto.example', reason: expect.stringContaining('Grouped automatically') });
    for (const id of ['one', 'f1', 'f2', 's1', 's2', 'spam1', 'spam2']) expect(membership.get(id)?.groupId).toBeNull();
  });

  it('does nothing when switched off', () => {
    const { auto, membership } = groupMail(mail, [], NO_CORRECTIONS, { ...on, automatic: false });
    expect(auto).toEqual([]);
    expect(membership.get('z1')?.groupId).toBeNull();
  });

  it('lets the person’s own groups win', () => {
    const { auto, membership } = groupMail(mail, [domainGroup('mine', ['zepto.example'], { includeSubdomains: true })], NO_CORRECTIONS, on);
    expect(auto).toEqual([]);
    expect(membership.get('z2')?.groupId).toBe('mine');
  });

  it('keeps a message out once it is taken out, and keeps one added by hand', () => {
    const corrections = {
      manual: new Map([['one', 'auto:zepto.example']]),
      exclusions: new Map([['z1', new Set(['auto:zepto.example'])]]),
    };
    const { membership } = groupMail(mail, [], corrections, on);
    expect(membership.get('z1')?.groupId).toBeNull();
    expect(membership.get('one')).toMatchObject({ source: 'manual', groupId: 'auto:zepto.example' });
  });

  it('never reuses a name the person already gave a group', () => {
    const mine = { ...domainGroup('mine', ['other.example']), name: 'Zepto' };
    expect(groupMail(mail, [mine], NO_CORRECTIONS, on).auto[0]!.name).toBe('Zepto (zepto.example)');
  });

  it('does not group the account’s own messages', () => {
    const own = [named('o1', 'me@mailbox.example', 'Me'), named('o2', 'me@mailbox.example', 'Me')];
    expect(groupMail(own, [], NO_CORRECTIONS, on).auto).toEqual([]);
  });
});

describe('renamed and deleted automatic groups', () => {
  const mail = [
    named('z1', 'orders@zepto.example', 'Zepto'), named('z2', 'help@zepto.example', 'Zepto'),
    named('s1', 'deals@shop.example', 'Shop'), named('s2', 'deals@shop.example', 'Shop'),
  ];
  it('keeps the name the person gave, and other groups make way for it', () => {
    const { auto } = groupMail(mail, [], NO_CORRECTIONS, { ...on, names: new Map([['auto:shop.example', 'Zepto']]) });
    expect(auto.map((group) => [group.id, group.name])).toEqual([['auto:shop.example', 'Zepto'], ['auto:zepto.example', 'Zepto (zepto.example)']]);
  });
  it('doesn’t make a deleted group again and leaves its mail on its own', () => {
    const { auto, membership } = groupMail(mail, [], NO_CORRECTIONS, { ...on, hidden: new Set(['auto:shop.example']) });
    expect(auto.map((group) => group.id)).toEqual(['auto:zepto.example']);
    expect(membership.get('s1')).toMatchObject({ source: 'unassigned', groupId: null });
  });
  it('follows a group when its domains are joined under another one', () => {
    const joined = [...mail, named('z3', 'a@zepto.co.in', 'Zepto'), named('z4', 'b@zepto.co.in', 'Zepto'), named('z5', 'c@zepto.co.in', 'Zepto')];
    const { auto } = groupMail(joined, [], NO_CORRECTIONS, { ...on, names: new Map([['auto:zepto.example', 'Groceries']]), hidden: new Set(['auto:shop.example']) });
    expect(auto.map((group) => [group.id, group.name])).toEqual([['auto:zepto.co.in', 'Groceries']]);
  });
});

describe('one service, several domains', () => {
  const groupOf = (mail: ReturnType<typeof named>[], groups = [] as ReturnType<typeof domainGroup>[], corrections = NO_CORRECTIONS) => {
    const { auto, membership } = groupMail(mail, groups, corrections, on);
    return { auto, of: (id: string) => membership.get(id)!, name: (id: string) => [...groups, ...auto].find((group) => group.id === membership.get(id)!.groupId)?.name ?? null };
  };

  it('reads the service out of a sender name', () => {
    expect(serviceNames('Zepto Customer Support')).toEqual({ whole: 'zepto', first: null });
    expect(serviceNames('Amazon.in')).toEqual({ whole: 'amazon', first: null });
    expect(serviceNames('Swiggy Instamart')).toEqual({ whole: 'swiggyinstamart', first: 'swiggy' });
    expect(serviceNames('Riot Games via Paybox')).toEqual({ whole: 'riotgames', first: null });
    for (const name of ['Support', 'No Reply', 'Team', 'Air', 'orders@shop.example', null]) expect(serviceNames(name).whole).toBeNull();
  });

  it('keeps a help desk’s companies apart', () => {
    expect(organisationDomain('riotgames.zendesk.com')).toBe('riotgames.zendesk.com');
    expect(organisationDomain('mail.riotgames.zendesk.com')).toBe('riotgames.zendesk.com');
    expect(organisationDomain('zendesk.com')).toBe('zendesk.com');
  });

  it('joins domains with the same name, such as .com and .co.in', () => {
    const { auto, of } = groupOf([named('a', 'orders@zepto.example', 'Zepto'), named('b', 'orders@zepto.example', 'Zepto'), named('c', 'help@zepto.co.in', null)]);
    expect(auto.map((group) => [group.id, group.name])).toEqual([['auto:zepto.example', 'Zepto']]);
    expect(of('c')).toMatchObject({ groupId: 'auto:zepto.example', reason: expect.stringContaining('Same service as zepto.example: both domains are named zepto') });
  });

  it('joins a domain whose sender is named after another service’s domain', () => {
    const { auto, of } = groupOf([named('a', 'orders@zepto.example', 'Zepto'), named('b', 'hi@zeptonow.example', 'Zepto Support')]);
    expect(auto).toHaveLength(1);
    expect(of('b')).toMatchObject({ groupId: auto[0]!.id, reason: expect.stringContaining('they send as “Zepto” and “Zepto Support”') });
    // Only the one address named after the other domain moves; the rest of that domain stays where it is.
    const moved = groupOf([named('a', 'orders@zepto.example', null), named('b', 'hi@zeptonow.example', 'Zepto'), named('c', 'jobs@zeptonow.example', 'Hiring')]);
    expect(moved.of('b')).toMatchObject({ groupId: 'auto:zepto.example', reason: 'Grouped automatically: sender is hi@zeptonow.example. Same service as zepto.example: the sender name “Zepto” matches it.' });
    expect(moved.of('c').groupId).toBeNull();
  });

  it('joins domains that send under the same name, and a help desk to its company', () => {
    const { auto } = groupOf([
      named('a', 'hi@kiteboxmail.example', 'Kitebox'), named('b', 'news@kiteboxapp.example', 'Kitebox'),
      named('r1', 'noreply@riotgames.com', 'Riot Games'), named('r2', 'help@riotgames.zendesk.com', 'Player Support'),
    ]);
    expect(auto.map((group) => group.rules.map((rule) => (rule.kind === 'domain' ? rule.domain : '')))).toEqual([
      ['kiteboxapp.example', 'kiteboxmail.example'], ['riotgames.com', 'riotgames.zendesk.com'],
    ]);
  });

  it('never joins different services', () => {
    const { auto, name } = groupOf([
      named('r1', 'a@riotgames.example', 'Riot Games'), named('r2', 'b@riotgames.example', 'Riot Games'),
      named('h1', 'a@hoyoplay.example', 'Hoyo Play'), named('h2', 'b@hoyoplay.example', 'Hoyo Play'),
      // A payment company writing for both stays its own group rather than joining them.
      named('p1', 'pay@paybox.example', 'Riot Games'), named('p2', 'pay@paybox.example', 'Hoyo Play'),
      named('s1', 'support@alpha.example', 'Support'), named('s2', 'support@beta.example', 'Support'),
      named('s3', 'news@alpha.example', 'Alpha'), named('s4', 'news@beta.example', 'Beta'),
      named('i1', 'a@airindia.example', 'Air India'), named('i2', 'b@airindia.example', 'Air India'),
      named('i3', 'a@airasia.example', 'Air Asia'), named('i4', 'b@airasia.example', 'Air Asia'),
    ]);
    expect(auto).toHaveLength(7);
    expect(new Set(['r1', 'h1', 'p1', 's1', 's2', 'i1', 'i3'].map(name)).size).toBe(7);
  });

  it('keeps corrections made before the domains were joined', () => {
    const exclusions = new Map([['c', new Set(['auto:zepto.co.in'])]]);
    const manual = new Map([['lone', 'auto:zepto.co.in']]);
    const { of } = groupOf(
      [named('a', 'x@zepto.example', 'Zepto'), named('b', 'y@zepto.example', 'Zepto'), named('c', 'z@zepto.co.in', 'Zepto'), named('lone', 'friend@gmail.com', 'Asha')],
      [], { manual, exclusions },
    );
    expect(of('c')).toMatchObject({ source: 'unassigned' });
    expect(of('lone')).toMatchObject({ source: 'manual', groupId: 'auto:zepto.example' });
  });

  it('adds mail named after the person’s own group to it, unless taken out', () => {
    const valorant = { ...domainGroup('valorant', ['riotgames.example']), name: 'Valorant' };
    const mail = [named('v1', 'noreply@paybox.example', 'VALORANT'), named('v2', 'a@other.example', 'Riot Games Support'), named('x', 'a@third.example', 'Someone')];
    const { of } = groupOf(mail, [valorant]);
    expect(of('v1')).toMatchObject({ groupId: 'valorant', reason: 'Grouped automatically: the sender name “VALORANT” matches your group Valorant.' });
    expect(of('v2')).toMatchObject({ groupId: 'valorant' });
    expect(of('x').groupId).toBeNull();
    expect(groupOf(mail, [valorant], { manual: new Map(), exclusions: new Map([['v1', new Set(['valorant'])]]) }).of('v1').groupId).toBeNull();
  });
});
