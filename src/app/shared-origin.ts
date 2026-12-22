/**
 * Some hosts publish every site of an account at one address (GitHub Pages: you.github.io/a/ and
 * you.github.io/b/ are the same origin), and browsers share storage by origin. Any other site
 * published there could read the keys saved in this app, so the key screens say so.
 */
const SHARED_HOSTS: readonly { suffix: string; service: string }[] = [
  { suffix: '.github.io', service: 'GitHub' },
  { suffix: '.gitlab.io', service: 'GitLab' },
  { suffix: '.codeberg.page', service: 'Codeberg' },
];

export interface SharedOrigin {
  host: string;
  /** Whose account the address belongs to. */
  service: string;
}

/** Set when this page is served from an address other sites of the same account share. */
export function sharedOrigin(hostname = typeof location === 'undefined' ? '' : location.hostname): SharedOrigin | null {
  const host = hostname.toLowerCase();
  const hit = SHARED_HOSTS.find((h) => host.endsWith(h.suffix));
  return hit ? { host, service: hit.service } : null;
}
