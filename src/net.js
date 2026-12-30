import { lookup } from 'node:dns/promises';
import net from 'node:net';

const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
    ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) blocked.addSubnet(a, p, 'ipv6');

export function isPrivateIp(raw) {
    const ip = raw.replace(/^\[|\]$/g, '');
    const family = net.isIP(ip);
    if (!family) return true;
    // BlockList also matches IPv4-mapped IPv6 addresses against the IPv4 rules.
    return blocked.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}

export function normalizeUrl(input) {
    const text = String(input ?? '').trim();
    if (!text) throw new Error('Empty URL');
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https URLs are supported');
    if (url.username || url.password) throw new Error('URLs with a user name or password are not supported');
    return url.href;
}

/** Rejects hosts that resolve to a private or local address. Results are cached per run. */
export function createHostGuard({ allowPrivate = false, resolve = lookup } = {}) {
    const cache = new Map();
    return (hostname) => {
        if (allowPrivate) return Promise.resolve(true);
        if (!cache.has(hostname)) {
            cache.set(hostname, (async () => {
                const host = hostname.replace(/^\[|\]$/g, '');
                if (net.isIP(host)) return !isPrivateIp(host);
                try {
                    const found = await resolve(host, { all: true });
                    return found.length > 0 && found.every(({ address }) => !isPrivateIp(address));
                } catch { return false; }
            })());
        }
        return cache.get(hostname);
    };
}
