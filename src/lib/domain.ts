const SECOND = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'or', 'ne', 'go', 'gob', 'mil']);
export const isIp = (h: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':');
/** Registrable domain, approximated without the 200 KB public-suffix list. IPs are returned as is. */
export function siteOf(host: string): string {
  if (!host || isIp(host)) return host;
  const p = host.toLowerCase().replace(/\.$/, '').split('.');
  const n = p.length > 2 && p.at(-1)!.length === 2 && SECOND.has(p.at(-2)!) ? 3 : 2;
  return p.slice(-n).join('.');
}
/** IPv4-mapped IPv6 -> IPv4 so a device is not counted twice. */
export const cleanIp = (ip: string) => ip.replace(/^::ffff:(?=\d+\.)/i, '');
export const isPrivateIp = (ip: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd]|fe80|::1$)/i.test(ip);
/** numeric order for IPv4, text order for the rest */
export const compareIp = (a: string, b: string) => { const k = (s: string) => (s.includes(':') ? null : s.split('.').reduce((n, x) => n * 256 + Number(x), 0)); const x = k(a); const y = k(b); return x != null && y != null ? x - y : x != null ? -1 : y != null ? 1 : a.localeCompare(b); };
