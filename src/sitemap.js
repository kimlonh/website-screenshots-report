import { gunzipSync } from 'node:zlib';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_SITEMAPS = 5;
const NOT_PAGES = /\.(?:pdf|jpe?g|png|gif|webp|svg|ico|css|js|json|xml|zip|gz|mp[34]|webm|docx?|xlsx?|pptx?)$/i;
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&(?:#39|#x27|apos);/gi, "'").replace(/&amp;/g, '&');
const bareHost = (u) => u.host.replace(/^www\./, '');

/** Fetches text. Every redirect hop is checked with the host guard, and the size is capped. */
async function getText(start, hostAllowed, signal) {
    let url = start;
    for (let hop = 0; hop < 5; hop += 1) {
        const target = new URL(url);
        if (!['http:', 'https:'].includes(target.protocol) || !(await hostAllowed(target.hostname))) return null;
        const res = await fetch(url, { redirect: 'manual', signal });
        const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
        if (next) { await res.body?.cancel(); url = new URL(next, url).href; continue; }
        if (!res.ok) { await res.body?.cancel(); return null; }
        const parts = [];
        let size = 0;
        for await (const part of res.body) {
            size += part.length;
            if (size > MAX_BYTES) return null;
            parts.push(part);
        }
        const body = Buffer.concat(parts);
        const zipped = body[0] === 0x1f && body[1] === 0x8b;
        return { url, text: (zipped ? gunzipSync(body, { maxOutputLength: MAX_BYTES * 5 }) : body).toString('utf8') };
    }
    return null;
}

// Plain text search instead of a regular expression, so that a hostile robots.txt cannot make it slow.
function robotsMatch(pattern, path) {
    const toEnd = pattern.endsWith('$');
    const [first, ...rest] = (toEnd ? pattern.slice(0, -1) : pattern).split('*');
    if (!path.startsWith(first)) return false;
    let at = first.length;
    for (const [i, part] of rest.entries()) {
        const last = toEnd && i === rest.length - 1;
        const found = last ? path.length - part.length : path.indexOf(part, at);
        if (found < at || (last && !path.endsWith(part))) return false;
        at = found + part.length;
    }
    return !toEnd || at === path.length;
}

/** Reads the rules for all robots ("User-agent: *") and the sitemap addresses. */
export function parseRobots(text) {
    const rules = [];
    const sitemaps = [];
    let applies = false;
    let inAgents = false;
    for (const raw of text.split(/\r?\n/)) {
        const [, key, value] = raw.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i) ?? [];
        if (!key) continue;
        const name = key.toLowerCase();
        if (name === 'sitemap') sitemaps.push(value);
        else if (name === 'user-agent') {
            applies = (inAgents && applies) || value === '*';
            inAgents = true;
        } else {
            inAgents = false;
            if (applies && value && (name === 'allow' || name === 'disallow')) rules.push({ allow: name === 'allow', value });
        }
    }
    const matches = ({ value }, path) => robotsMatch(value, path);
    return {
        sitemaps,
        // The longest matching rule wins, and "allow" wins a tie.
        allowed(path) {
            const hit = rules.filter((r) => matches(r, path)).sort((a, b) => b.value.length - a.value.length || b.allow - a.allow)[0];
            return !hit || hit.allow;
        },
    };
}

// Pages that say little about a site. They are used only when nothing better is left.
const WEAK = /(?:^|\/)(?:log-?in|log-?out|sign-?in|sign-?up|sign-?out|register|cart|basket|checkout|account|password[-_]?reset|search|feed|rss)(?:\/|\.|$)/i;
const depth = (url) => new URL(url).pathname.split('/').filter(Boolean).length;

/**
 * Lists pages of the site that `start` belongs to, `start` first, up to `max`.
 * Pages linked from the start page come first, in the order of the page. Then come sitemap pages, shortest path first.
 */
export async function findPages(start, { max, hostAllowed, timeoutMs = 10000 }) {
    const signal = AbortSignal.timeout(timeoutMs);
    const get = (url) => getText(url, hostAllowed, signal).catch(() => null);
    const site = new URL(start);
    const [robotsFile, home] = await Promise.all([get(new URL('/robots.txt', site).href), get(site.href)]);
    const robots = parseRobots(robotsFile?.text ?? '');
    const same = (href) => { const u = new URL(href); return `${bareHost(u)}${u.pathname.replace(/\/$/, '')}${u.search}`; };
    // The start page can redirect, for example from / to /en. That address is the same page.
    const seen = new Set([same(site.href), ...(home ? [same(home.url)] : [])]);
    const good = [];
    const weak = [];
    const add = (raw, base, list = good) => {
        if (!URL.canParse(raw, base)) return;
        const url = new URL(raw, base);
        url.hash = '';
        if (!['http:', 'https:'].includes(url.protocol) || url.username || bareHost(url) !== bareHost(site)) return;
        if (NOT_PAGES.test(url.pathname) || !robots.allowed(url.pathname + url.search) || seen.has(same(url.href))) return;
        seen.add(same(url.href));
        (url.search || WEAK.test(url.pathname) ? weak : list).push(url.href);
    };

    const html = home?.text.replace(/<!--[\s\S]*?-->/g, '') ?? '';
    for (const m of html.matchAll(/<a\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) add(decode(m[1] ?? m[2]), home.url);
    const linked = good.length;

    const fromSitemap = [];
    const queue = good.length + 1 >= max ? [] : robots.sitemaps.length ? [...robots.sitemaps] : [new URL('/sitemap.xml', site).href];
    for (let i = 0; i < queue.length && i < MAX_SITEMAPS; i += 1) {
        const file = URL.canParse(queue[i], site) ? await get(new URL(queue[i], site).href) : null;
        if (!file) continue;
        const locs = [...file.text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => decode(m[1]));
        if (/<sitemapindex/i.test(file.text)) queue.push(...locs);
        else for (const loc of locs) add(loc, site, fromSitemap);
    }
    const byDepth = fromSitemap.map((url) => [depth(url), url]).sort((a, b) => a[0] - b[0]).map(([, url]) => url);
    const pages = [site.href, ...good, ...byDepth, ...weak].slice(0, max);
    return { pages, linked: Math.min(linked, max - 1) };
}
