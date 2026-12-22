import { domainMatches, parseAddress } from './address';
import type { Corrections, GroupRule, MailGroup, MailMessage, Membership } from './models';

const STRENGTH = { address: 4, domainWithSubject: 3, domain: 2, keyword: 1 } as const;

export const NO_CORRECTIONS: Corrections = { manual: new Map(), exclusions: new Map() };

const hasPhrase = (subject: string, phrases: string[]) => {
  const text = subject.toLocaleLowerCase();
  return phrases.some((phrase) => phrase.trim() !== '' && text.includes(phrase.trim().toLocaleLowerCase()));
};

/** Returns 0 when the rule does not match, otherwise how strong the evidence is. */
function ruleStrength(rule: GroupRule, message: MailMessage, sender: ReturnType<typeof parseAddress>): number {
  if (rule.kind === 'keyword') return hasPhrase(message.subject, rule.phrases) ? STRENGTH.keyword : 0;
  if (!sender) return 0;
  if (rule.kind === 'address') return parseAddress(rule.address)?.full === sender.full ? STRENGTH.address : 0;
  if (!domainMatches(sender.domain, rule.domain, rule.includeSubdomains)) return 0;
  if (rule.subjectPhrases.length === 0) return STRENGTH.domain;
  return hasPhrase(message.subject, rule.subjectPhrases) ? STRENGTH.domainWithSubject : 0;
}

function describe(rule: GroupRule): string {
  if (rule.kind === 'address') return `Sender is ${rule.address}`;
  if (rule.kind === 'keyword') return 'Subject contains a suggested phrase';
  const scope = rule.includeSubdomains ? ` or a subdomain of ${rule.domain}` : '';
  const phrase = rule.subjectPhrases.length ? ' and the subject matches' : '';
  return `Sender domain is ${rule.domain}${scope}${phrase}`;
}

/** Decides the single group a message belongs to, or says why there is none. */
export function classify(message: MailMessage, groups: readonly MailGroup[], corrections: Corrections): Membership {
  if (message.labels.includes('spam') || message.labels.includes('bin')) {
    return { source: 'unassigned', groupId: null, reason: 'Spam and deleted messages stay out of groups' };
  }

  const chosen = corrections.manual.get(message.id);
  if (chosen && groups.some((group) => group.id === chosen)) {
    return { source: 'manual', groupId: chosen, reason: 'You added this message' };
  }

  const removedFrom = corrections.exclusions.get(message.id);
  const sender = parseAddress(message.from.address);
  const candidates: { groupId: string; rule: GroupRule; strength: number }[] = [];

  for (const group of groups) {
    if (removedFrom?.has(group.id)) continue;
    if (group.rules.some((rule) => rule.mode === 'exclude' && ruleStrength(rule, message, sender) > 0)) continue;
    let best: { rule: GroupRule; strength: number } | null = null;
    for (const rule of group.rules) {
      if (rule.mode !== 'include') continue;
      const strength = ruleStrength(rule, message, sender);
      if (strength > (best?.strength ?? 0)) best = { rule, strength };
    }
    if (best) candidates.push({ groupId: group.id, ...best });
  }

  if (candidates.length === 0) {
    return {
      source: 'unassigned',
      groupId: null,
      reason: sender ? 'No group rule matches this sender' : 'The sender address is missing or unreadable',
    };
  }

  const top = Math.max(...candidates.map((candidate) => candidate.strength));
  const strongest = candidates.filter((candidate) => candidate.strength === top);
  const [winner] = strongest;
  if (winner && strongest.length === 1 && top > STRENGTH.keyword) {
    return { source: 'rule', groupId: winner.groupId, ruleId: winner.rule.id, reason: describe(winner.rule) };
  }
  return {
    source: 'review',
    groupId: null,
    candidateIds: strongest.map((candidate) => candidate.groupId),
    reason: top === STRENGTH.keyword ? 'Only the subject suggests a group' : 'More than one group matches equally',
  };
}

export function classifyAll(
  messages: Iterable<MailMessage>,
  groups: readonly MailGroup[],
  corrections: Corrections,
): Map<string, Membership> {
  const result = new Map<string, Membership>();
  for (const message of messages) result.set(message.id, classify(message, groups, corrections));
  return result;
}
