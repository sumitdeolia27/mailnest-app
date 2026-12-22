import { parseAddress } from './address';
import { classify } from './grouping';
import type { Corrections, MailGroup, MailMessage, Membership } from './models';

/**
 * Automatic groups: mail from one organisation's domain is collected without any setup.
 * Plain rules, no AI: the sender's domain decides. Groups the person made always win.
 */

/** Suffixes where the organisation's name is the third label from the right, as in shop.co.in. */
const TWO_PART_SUFFIXES = new Set([
  'co.in', 'org.in', 'net.in', 'ac.in', 'edu.in', 'gov.in', 'nic.in', 'res.in', 'firm.in', 'gen.in', 'ind.in',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'com.au', 'net.au', 'org.au', 'edu.au', 'co.nz', 'co.jp',
  'co.za', 'com.br', 'com.sg', 'com.my', 'com.mx', 'com.cn', 'com.tr', 'com.hk', 'co.kr', 'com.ar', 'co.id',
]);

/** Mailboxes anyone can sign up for. Mail from these is from people, not one organisation. */
const PERSONAL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.in', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'live.in',
  'msn.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'ymail.com', 'rocketmail.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'rediffmail.com', 'zohomail.com', 'zohomail.in', 'gmx.com',
  'gmx.net', 'mail.com', 'yandex.com', 'yandex.ru', 'tutanota.com', 'tuta.io', 'fastmail.com', 'hey.com',
]);

/** The fewest messages that make a group. One message alone stays in the list as it is. */
export const AUTO_MINIMUM = 2;
export const AUTO_PREFIX = 'auto:';

export const isAutoGroup = (groupId: string | null | undefined): boolean => !!groupId?.startsWith(AUTO_PREFIX);

/** Help desks and shops that give each company its own subdomain, as in riotgames.zendesk.com. */
const TENANT_PLATFORMS = new Set(['zendesk.com', 'freshdesk.com', 'myshopify.com', 'atlassian.net']);

/**
 * "mail.zepto.co.in" -> "zepto.co.in". Null for personal mailboxes.
 * On a help desk the company is the part before it: "riotgames.zendesk.com" stays whole.
 */
export function organisationDomain(domain: string): string | null {
  const labels = domain.split('.');
  const two = labels.slice(-2).join('.');
  const size = TWO_PART_SUFFIXES.has(two) && labels.length > 2 ? 3 : 2;
  const organisation = labels.slice(-size).join('.');
  if (PERSONAL_DOMAINS.has(organisation) || PERSONAL_DOMAINS.has(domain)) return null;
  return TENANT_PLATFORMS.has(organisation) && labels.length > size ? labels.slice(-size - 1).join('.') : organisation;
}

/** Words that say what a message is about, not whose it is: "Zepto Support" is Zepto. */
const GENERIC = new Set([
  'support', 'team', 'care', 'customer', 'customers', 'service', 'services', 'help', 'helpdesk', 'desk', 'notification',
  'notifications', 'alert', 'alerts', 'update', 'updates', 'news', 'newsletter', 'info', 'information', 'hello', 'hi',
  'contact', 'admin', 'account', 'accounts', 'security', 'billing', 'payment', 'payments', 'receipt', 'receipts', 'order',
  'orders', 'invoice', 'invoices', 'noreply', 'no', 'reply', 'donotreply', 'do', 'not', 'mailer', 'daemon', 'mail', 'email',
  'official', 'the', 'and', 'of', 'from', 'by', 'via', 'india', 'in', 'online', 'app', 'community', 'feedback', 'marketing',
  'sales', 'careers', 'jobs', 'rewards', 'offers', 'deals', 'digest', 'weekly', 'daily', 'verification', 'verify', 'login',
  'signin', 'otp', 'store', 'shop', 'example', 'www', 'my', 'your', 'our', 'automated', 'system', 'bot', 'message', 'messages',
]);

const plain = (text: string) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();

/** What names an organisation in its domain: "zepto" for zepto.co.in, "riotgames" for riotgames.zendesk.com. */
export function domainName(organisation: string): string | null {
  const name = plain(organisation.split('.')[0]!).replace(/[^\p{L}\p{N}]+/gu, '');
  return name.length >= 4 && !GENERIC.has(name) ? name : null;
}

/**
 * The service a sender name points to, with the general words taken off:
 * "Zepto Support" -> zepto, "Amazon.in" -> amazon, "Swiggy Instamart" -> swiggyinstamart (and swiggy).
 */
export function serviceNames(name: string | null | undefined): { whole: string | null; first: string | null } {
  if (!name || name.includes('@')) return { whole: null, first: null };
  const text = plain(name).replace(/["'“”]/g, '').split(/\s+via\s+/)[0]!.replace(/\.(?:co\.in|com|in|net|org|co|io|app|ai)\b/g, ' ');
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  while (words.length && GENERIC.has(words.at(-1)!)) words.pop();
  while (words.length && GENERIC.has(words[0]!)) words.shift();
  const whole = words.join('');
  const first = words.length > 1 && words[0]!.length >= 5 ? words[0]! : null;
  return { whole: whole.length >= 4 && /\p{L}/u.test(whole) ? whole : null, first };
}

const capitalise = (word: string) => word.charAt(0).toLocaleUpperCase() + word.slice(1);

/** The words every sender name starts with, such as "Zepto" from "Zepto" and "Zepto Support", else the name most use. */
export function autoGroupName(organisation: string, senderNames: readonly string[]): string {
  const names = senderNames
    .map((name) => name.replace(/["'“”]/g, '').trim())
    .filter((name) => name && !name.includes('@'))
    .map((name) => name.split(/\s+/));
  if (names.length) {
    const shared: string[] = [];
    for (let index = 0; index < names[0]!.length; index += 1) {
      const word = names[0]![index]!;
      if (!names.every((words) => words[index]?.toLocaleLowerCase() === word.toLocaleLowerCase())) break;
      shared.push(word);
    }
    const name = shared.join(' ').replace(/[\s,:;|·-]+$/, '');
    if (name.length >= 2 && /\p{L}/u.test(name)) return name.slice(0, 60);
    // Otherwise a name most of the messages carry, so one odd sender doesn't rename the group.
    const counts = new Map<string, number>();
    for (const words of names) counts.set(words.join(' '), (counts.get(words.join(' ')) ?? 0) + 1);
    const [common, times] = [...counts].sort((a, b) => b[1] - a[1])[0]!;
    if (times * 2 > names.length && /\p{L}/u.test(common)) return common.slice(0, 60);
  }
  return capitalise(organisation.split('.')[0]!);
}

export interface GroupingResult {
  /** The automatic groups found this time, after the person's own groups. */
  auto: MailGroup[];
  membership: Map<string, Membership>;
}

const ownMail = (message: MailMessage, owner: string | null) =>
  message.labels.includes('sent') || message.labels.includes('draft')
  || (!!owner && message.from.address?.toLocaleLowerCase() === owner.toLocaleLowerCase());

/**
 * Sorts every message: first into the person's groups, then, for what is left, into automatic
 * groups by organisation. With automatic grouping off, this is the same as classify alone.
 */
export function groupMail(
  messages: Iterable<MailMessage>,
  groups: readonly MailGroup[],
  corrections: Corrections,
  options: {
    automatic: boolean;
    owner: string | null;
    /** Names the person gave automatic groups, by group id. */
    names?: ReadonlyMap<string, string>;
    /** Automatic groups the person deleted. Their mail stays on its own. */
    hidden?: ReadonlySet<string>;
  },
): GroupingResult {
  const membership = new Map<string, Membership>();
  const all = [...messages];
  for (const message of all) membership.set(message.id, classify(message, groups, corrections));
  if (!options.automatic) return { auto: [], membership };

  // Messages no group of the person's took, by the organisation that sent them.
  const found = new Map<string, MailMessage[]>();
  const orgOf = new Map<string, string>();
  for (const message of all) {
    const decided = membership.get(message.id)!;
    const chosen = corrections.manual.get(message.id);
    if (decided.source !== 'unassigned' && !isAutoGroup(chosen)) continue;
    if (message.labels.includes('spam') || message.labels.includes('bin') || ownMail(message, options.owner)) continue;
    const sender = parseAddress(message.from.address);
    const organisation = sender && organisationDomain(sender.domain);
    if (!organisation) continue;
    orgOf.set(message.id, organisation);
    const list = found.get(organisation);
    if (list) list.push(message);
    else found.set(organisation, [message]);
  }

  const services = linkServices(found);

  // Several domains of one service make one group, named and kept under the domain with the most mail.
  type Cluster = { messages: MailMessage[]; orgs: Map<string, number>; addresses: Map<string, string> };
  const clusters = new Map<string, Cluster>();
  const destination = new Map<string, string>();
  for (const [organisation, messages] of found) {
    for (const message of messages) {
      const address = parseAddress(message.from.address)!.full;
      const moved = services.moved.get(address);
      const target = moved ? moved.organisation : organisation;
      const root = services.root(target);
      const cluster: Cluster = clusters.get(root) ?? { messages: [], orgs: new Map(), addresses: new Map() };
      cluster.messages.push(message);
      cluster.orgs.set(target, (cluster.orgs.get(target) ?? 0) + 1);
      if (moved) cluster.addresses.set(address, moved.note);
      clusters.set(root, cluster);
      destination.set(message.id, root);
    }
  }
  const homeOf = new Map<string, string>();
  for (const [root, cluster] of clusters) {
    homeOf.set(root, [...cluster.orgs].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))[0]![0]);
  }
  // An earlier group id still finds its mail after domains are joined, so corrections are kept.
  const idOf = new Map<string, string>();
  for (const [organisation, messages] of found) {
    const counts = new Map<string, number>();
    for (const message of messages) counts.set(destination.get(message.id)!, (counts.get(destination.get(message.id)!) ?? 0) + 1);
    const root = [...counts].sort(([, a], [, b]) => b - a)[0]![0];
    idOf.set(`${AUTO_PREFIX}${organisation}`, `${AUTO_PREFIX}${homeOf.get(root)}`);
  }
  const current = (groupId: string | undefined) => (groupId && idOf.get(groupId)) || groupId;

  const renamed = new Map([...(options.names ?? [])].map(([groupId, name]) => [current(groupId)!, name]));
  const deleted = new Set([...(options.hidden ?? [])].map((groupId) => current(groupId)!));
  const taken = new Set([...groups.map((group) => group.name), ...renamed.values()].map((name) => name.toLocaleLowerCase()));
  const auto: MailGroup[] = [];
  const notes = new Map<string, string>();
  for (const [root, cluster] of [...clusters].sort(([a], [b]) => (homeOf.get(a)! < homeOf.get(b)! ? -1 : 1))) {
    const home = homeOf.get(root)!;
    const id = `${AUTO_PREFIX}${home}`;
    if (deleted.has(id)) continue;
    const handPicked = cluster.messages.some((message) => current(corrections.manual.get(message.id)) === id);
    if (cluster.messages.length < AUTO_MINIMUM && !handPicked) continue;
    let name = renamed.get(id);
    if (!name) {
      name = autoGroupName(home, cluster.messages.flatMap((message) => (message.from.name ? [message.from.name] : [])));
      if (taken.has(name.toLocaleLowerCase())) name = `${name} (${home})`;
      taken.add(name.toLocaleLowerCase());
    }
    const rules: MailGroup['rules'] = [];
    for (const organisation of [home, ...[...cluster.orgs.keys()].filter((other) => other !== home).sort()]) {
      const ruleId = organisation === home ? `${id}:rule` : `${id}:rule:${organisation}`;
      rules.push({ id: ruleId, mode: 'include', kind: 'domain', domain: organisation, includeSubdomains: true, subjectPhrases: [] });
      const note = services.notes.get(organisation);
      if (organisation !== home && note) notes.set(ruleId, note);
    }
    for (const [address, note] of [...cluster.addresses].sort(([a], [b]) => (a < b ? -1 : 1))) {
      rules.push({ id: `${id}:from:${address}`, mode: 'include', kind: 'address', address });
      notes.set(`${id}:from:${address}`, note);
    }
    auto.push({ id, name, automatic: true, rules });
  }

  const exclusions = new Map(corrections.exclusions);
  for (const [messageId, groupIds] of corrections.exclusions) {
    if ([...groupIds].some((groupId) => idOf.has(groupId))) exclusions.set(messageId, new Set([...groupIds].map((groupId) => current(groupId)!)));
  }
  const translated: Corrections = { manual: corrections.manual, exclusions };
  const people = ownGroupNames(groups);

  for (const message of all) {
    const chosen = current(corrections.manual.get(message.id));
    if (chosen && isAutoGroup(chosen) && auto.some((group) => group.id === chosen)) {
      membership.set(message.id, { source: 'manual', groupId: chosen, reason: 'You added this message' });
      continue;
    }
    if (membership.get(message.id)!.source !== 'unassigned' || ownMail(message, options.owner)) continue;
    if (message.labels.includes('spam') || message.labels.includes('bin')) continue;
    // A sender named after one of the person's groups joins it, whatever domain it writes from.
    const named = joinOwnGroup(message, people, corrections);
    if (named) { membership.set(message.id, named); continue; }
    const result = classify(message, auto, translated);
    if (result.source === 'rule') {
      const note = notes.get(result.ruleId);
      membership.set(message.id, { ...result, reason: `Grouped automatically: ${result.reason.charAt(0).toLocaleLowerCase()}${result.reason.slice(1)}.${note ? ` ${note}` : ''}` });
    }
  }
  return { auto, membership };
}

/**
 * Finds domains that belong to one service, by plain evidence only:
 * the same name in the domain (zepto.com, zepto.co.in), the same sender name (both send as "Zepto"),
 * or a sender name that is another domain's name ("Zepto" writing from zeptonow.com).
 * The last moves single addresses, never a whole domain, so a payment or help-desk company
 * that writes for many services doesn't pull them all together.
 */
function linkServices(found: ReadonlyMap<string, readonly MailMessage[]>) {
  const organisations = [...found.keys()].sort();
  const parent = new Map(organisations.map((organisation) => [organisation, organisation]));
  const root = (organisation: string): string => {
    let top = organisation;
    while (parent.get(top) !== top) top = parent.get(top)!;
    for (let step = organisation; step !== top;) { const next = parent.get(step)!; parent.set(step, top); step = next; }
    return top;
  };
  const notes = new Map<string, string>();
  const join = (a: string, b: string, why: string) => {
    const [x, y] = [root(a), root(b)];
    if (x === y) return;
    parent.set(y < x ? x : y, y < x ? y : x);
    if (!notes.has(b)) notes.set(b, `Same service as ${a}: ${why}.`);
    if (!notes.has(a)) notes.set(a, `Same service as ${b}: ${why}.`);
  };

  const byDomainName = new Map<string, string>();
  for (const organisation of organisations) {
    const name = domainName(organisation);
    if (!name) continue;
    const other = byDomainName.get(name);
    if (other) join(other, organisation, `both domains are named ${name}`);
    else byDomainName.set(name, organisation);
  }

  const bySenderName = new Map<string, { organisation: string; name: string }>();
  for (const organisation of organisations) {
    const names = found.get(organisation)!.flatMap((message) => (message.from.name ? [message.from.name] : []));
    if (!names.length) continue;
    const name = autoGroupName(organisation, names);
    const key = serviceNames(name).whole;
    if (!key) continue;
    const other = bySenderName.get(key);
    if (!other) bySenderName.set(key, { organisation, name });
    else join(other.organisation, organisation, other.name === name ? `both send as “${name}”` : `they send as “${other.name}” and “${name}”`);
  }

  // Addresses whose every named message points to another service's domain move there.
  const moved = new Map<string, { organisation: string; note: string }>();
  for (const organisation of organisations) {
    const byAddress = new Map<string, string[]>();
    for (const message of found.get(organisation)!) {
      const address = parseAddress(message.from.address)!.full;
      const names = byAddress.get(address) ?? [];
      if (message.from.name) names.push(message.from.name);
      byAddress.set(address, names);
    }
    for (const [address, names] of byAddress) {
      if (!names.length) continue;
      const targets = new Set(names.map((name) => {
        const { whole, first } = serviceNames(name);
        return (whole && byDomainName.get(whole)) || (first && byDomainName.get(first)) || null;
      }));
      const [target] = targets;
      if (targets.size !== 1 || !target || root(target) === root(organisation)) continue;
      moved.set(address, { organisation: target, note: `Same service as ${target}: the sender name “${names[0]}” matches it.` });
    }
  }
  return { root, notes, moved };
}

interface OwnGroupNames { keys: Map<string, MailGroup[]> }

/** The service names of the person's own groups: the group's name and the names in its domains. */
function ownGroupNames(groups: readonly MailGroup[]): OwnGroupNames {
  const keys = new Map<string, MailGroup[]>();
  const add = (key: string | null, group: MailGroup) => {
    if (!key) return;
    const list = keys.get(key) ?? [];
    if (!list.includes(group)) list.push(group);
    keys.set(key, list);
  };
  for (const group of groups) {
    if (group.automatic) continue;
    add(serviceNames(group.name).whole, group);
    for (const rule of group.rules) {
      if (rule.mode !== 'include') continue;
      if (rule.kind === 'domain') add(domainName(organisationDomain(rule.domain) ?? rule.domain), group);
      if (rule.kind === 'address') {
        const domain = parseAddress(rule.address)?.domain;
        const organisation = domain && organisationDomain(domain);
        if (organisation) add(domainName(organisation), group);
      }
    }
  }
  return { keys };
}

function joinOwnGroup(message: MailMessage, own: OwnGroupNames, corrections: Corrections): Membership | null {
  if (!own.keys.size || !message.from.name) return null;
  const { whole, first } = serviceNames(message.from.name);
  const removed = corrections.exclusions.get(message.id);
  for (const key of [whole, first]) {
    const matches = (key && own.keys.get(key)?.filter((group) => !removed?.has(group.id))) || [];
    if (matches.length === 1) {
      const group = matches[0]!;
      return { source: 'rule', groupId: group.id, ruleId: `name:${key}`, reason: `Grouped automatically: the sender name “${message.from.name}” matches your group ${group.name}.` };
    }
  }
  return null;
}
