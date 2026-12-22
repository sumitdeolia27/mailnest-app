const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Lowercases and IDNA-encodes a host name. Returns null when it is not a usable domain. */
export function normalizeDomain(input: string): string | null {
  const raw = input.trim().replace(/\.$/, '');
  if (!raw || raw.length > 253 || /[\s/@:?#\\[\]%]/.test(raw)) return null;
  let host: string;
  try {
    host = new URL(`http://${raw}`).hostname;
  } catch {
    return null;
  }
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return null;
  if (/^\d+$/.test(labels[labels.length - 1]!)) return null;
  return host;
}

/**
 * Splits an address at its last "@" and normalizes only the domain.
 * The local part is kept exactly: plus tags and letter case may be significant.
 */
export function parseAddress(input: string | null): { local: string; domain: string; full: string } | null {
  if (!input) return null;
  const value = input.trim();
  const at = value.lastIndexOf('@');
  if (at < 1) return null;
  const local = value.slice(0, at);
  if (/[\s<>,;]/.test(local) || local.includes('@') || local.length > 64) return null;
  const domain = normalizeDomain(value.slice(at + 1));
  return domain ? { local, domain, full: `${local}@${domain}` } : null;
}

/** Compares whole host labels, so "notvalorant.example" never matches "valorant.example". */
export function domainMatches(domain: string, rule: string, includeSubdomains: boolean): boolean {
  return domain === rule || (includeSubdomains && domain.endsWith(`.${rule}`));
}
