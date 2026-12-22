import { normalizeDomain, parseAddress } from './address';
import type { GroupRule } from './models';

export interface GroupDraft {
  name: string;
  /** Exact addresses or domains, one per entry. */
  senders: string[];
  includeSubdomains: boolean;
  /** Optional. Narrows the domains above; never matches on its own. */
  subjectPhrases: string[];
}

export interface DraftRules {
  rules: GroupRule[];
  invalid: string[];
}

export function rulesFromDraft(draft: GroupDraft): DraftRules {
  const rules: GroupRule[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  const subjectPhrases = draft.subjectPhrases.map((phrase) => phrase.trim()).filter(Boolean);

  for (const entry of draft.senders.map((sender) => sender.trim()).filter(Boolean)) {
    const address = entry.includes('@') ? parseAddress(entry) : null;
    const domain = entry.includes('@') ? null : normalizeDomain(entry);
    const key = address?.full ?? domain;
    if (!key) invalid.push(entry);
    else if (!seen.has(key)) {
      seen.add(key);
      const id = `r${rules.length + 1}`;
      rules.push(address
        ? { id, mode: 'include', kind: 'address', address: address.full }
        : { id, mode: 'include', kind: 'domain', domain: key, includeSubdomains: draft.includeSubdomains, subjectPhrases });
    }
  }
  return { rules, invalid };
}
