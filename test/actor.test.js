import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { findPages, parseRobots } from '../src/sitemap.js';
import { createHostGuard, isPrivateIp, normalizeUrl } from '../src/net.js';

const ROOT = path.resolve(import.meta.dirname, '..');

async function run(input, env = {}) {
    const storage = process.env.KEEP_STORAGE || await mkdtemp(path.join(tmpdir(), 'actor-'));
    const kv = path.join(storage, 'key_value_stores/default');
    await mkdir(kv, { recursive: true });
    await writeFile(path.join(kv, 'INPUT.json'), JSON.stringify(input));
    const child = spawn('node', [path.join(ROOT, 'src/main.js')], { cwd: storage, env: { ...process.env, CRAWLEE_STORAGE_DIR: storage, ...env } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const code = await new Promise((r) => { child.on('close', r); });
    const dir = path.join(storage, 'datasets/default');
    const names = (await readdir(dir).catch(() => [])).filter((f) => /^\d+\.json$/.test(f)).sort();
    const rows = await Promise.all(names.map(async (f) => JSON.parse(await readFile(path.join(dir, f), 'utf8'))));
    return { code, out, rows, kv, files: await readdir(kv) };
}

const HTML = `<!doctype html><meta name=viewport content="width=device-width"><title>Trang thử</title>
<body style="margin:0;font:24px sans-serif"><div id="onetrust-consent-sdk" style="position:fixed;inset:0;background:red">cookies</div>
<h1>Xin chào</h1><div style="height:3000px;background:linear-gradient(#cde,#fed)"></div>
<img loading=lazy src="/i.svg" width=200 height=100><p>Cuối trang</p>`;

let server; let base; const hits = [];
test.before(async () => {
    server = http.createServer((req, res) => {
        hits.push(req.url);
        if (req.url === '/i.svg') { res.setHeader('content-type', 'image/svg+xml'); return res.end('<svg xmlns="http://www.w3.org/2000/svg"><rect width="200" height="100" fill="green"/></svg>'); }
        if (req.url === '/missing') { res.statusCode = 404; return res.end('no'); }
        if (req.url === '/long') { res.setHeader('content-type', 'text/html'); return res.end('<body style="margin:0;height:40000px;background:#eee">long'); }
        if (req.url === '/robots.txt') return res.end(`User-agent: x\nDisallow: /\n\nUser-agent: *\nDisallow: /private\nSitemap: ${base}/index.xml`);
        if (req.url === '/index.xml') return res.end(`<sitemapindex><sitemap><loc>${base}/pages.xml</loc></sitemap></sitemapindex>`);
        if (req.url === '/pages.xml') return res.end(`<urlset>${['/', '/p1?a=1&amp;b=2', '/private/x', '/file.pdf', '/deep/er/p4', '/p2', '/p3'].map((p) => `<url><loc>${base}${p}</loc></url>`).join('')}<url><loc>https://other.test/</loc></url></urlset>`);
        if (req.url === '/home') { res.statusCode = 302; res.setHeader('location', '/en'); return res.end(); }
        if (req.url === '/en') return res.end(`<!-- <a href="/old"> --><a href="/login">in</a><a class=x href='/en#top'>top</a><a href="/shop/bread?ref=1">q</a><a href="/about/team/">team</a><a href="/private/z">no</a><a href="${base}/about/team#x">again</a><a href="mailto:a@b.c">m</a>`);
        if (req.url === '/busy') { res.setHeader('content-type', 'text/html'); return res.end('<p>busy<script>setTimeout(() => { for (;;); }, 200)</script>'); }
        res.setHeader('content-type', 'text/html; charset=utf-8');
        return res.end(HTML);
    });
    await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('url and address rules', async () => {
    assert.equal(normalizeUrl('example.com'), 'https://example.com/');
    for (const bad of ['', 'file:///etc/passwd', 'ftp://a.b/', 'https://u:p@example.com']) assert.throws(() => normalizeUrl(bad));
    for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '::1', 'fd00::1', '::ffff:127.0.0.1', '[::1]']) assert.equal(isPrivateIp(ip), true, ip);
    for (const ip of ['8.8.8.8', '2606:4700::1111']) assert.equal(isPrivateIp(ip), false, ip);
    const guard = createHostGuard({ resolve: async (h) => [{ address: h === 'inside.test' ? '10.0.0.5' : '93.184.216.34' }] });
    assert.equal(await guard('inside.test'), false);
    assert.equal(await guard('outside.test'), true);
});

test('captures pages on two devices, reports failures, builds the PDF', async () => {
    const r = await run({ urls: [`${base}/`, `${base}/`, `${base}/missing`, 'file:///etc/passwd'], devices: ['desktop', 'mobile'] }, { ALLOW_PRIVATE_HOSTS: '1' });
    assert.equal(r.code, 0, r.out);
    const ok = r.rows.filter((x) => x.ok);
    assert.equal(ok.length, 2, r.out);
    assert.equal(r.rows.filter((x) => !x.ok).length, 3);
    assert.equal(ok[0].title, 'Trang thử');
    assert.ok(ok[0].height > 3000);
    assert.ok(hits.includes('/i.svg'));
    const pdf = await PDFDocument.load(await readFile(path.join(r.kv, r.files.find((f) => f.startsWith('REPORT')))));
    assert.equal(pdf.getPageCount(), 2);
});

test('cuts very long pages and says so', async () => {
    const r = await run({ urls: [`${base}/long`], devices: ['desktop', 'mobile'], format: 'png' }, { ALLOW_PRIVATE_HOSTS: '1' });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.rows.map((x) => [x.truncated, x.height]), [[true, 16000], [true, 16000]]);
});

test('refuses private addresses by default', async () => {
    const before = hits.length;
    const r = await run({ urls: [`${base}/`], devices: ['desktop'] });
    assert.notEqual(r.code, 0);
    assert.match(r.rows[0].error, /private address/);
    assert.equal(hits.length, before);
});

test('stops when the spending limit is reached', async () => {
    const r = await run({ urls: [`${base}/a`, `${base}/b`, `${base}/c`], devices: ['desktop'] }, {
        // Off the platform the SDK prices every event at $1, and it also counts its own per-row event,
        // so each screenshot uses $2 of the limit here. That event must be removed in the Console before pricing.
        ALLOW_PRIVATE_HOSTS: '1', ACTOR_TEST_PAY_PER_EVENT: '1', ACTOR_MAX_TOTAL_CHARGE_USD: '4',
    });
    assert.equal(r.code, 0, r.out);
    assert.equal(r.rows.filter((x) => x.ok).length, 2, r.out);
});

test('a page that blocks the browser hits the time limit and the next page still works', async () => {
    const started = Date.now();
    const r = await run({ urls: [`${base}/busy`, `${base}/`], devices: ['desktop'], timeoutSecs: 10 }, { ALLOW_PRIVATE_HOSTS: '1' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.rows[0].error, /Time limit/);
    assert.equal(r.rows[1].ok, true);
    assert.ok(Date.now() - started < 35000);
});

test('robots rules', () => {
    const r = parseRobots('User-agent: bad\nDisallow: /\nUser-agent: a\nUser-agent: *\nDisallow: /a\nAllow: /a/ok\nDisallow: /*.php$ # note\nSitemap: https://x.test/s.xml');
    assert.deepEqual(['/', '/a/1', '/a/ok', '/x.php', '/x.php5'].map(r.allowed), [true, false, true, false, true]);
    assert.deepEqual(r.sitemaps, ['https://x.test/s.xml']);
});

test('whole site: takes pages from the sitemap up to the limit, adds a cover', async () => {
    const r = await run({ urls: [`${base}/`], devices: ['mobile'], wholeSite: true, maxPagesPerSite: 3, reportTitle: 'Báo cáo Café', hideSelectors: ['h1', '!!bad', 'div'] }, { ALLOW_PRIVATE_HOSTS: '1' });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.rows.map((x) => x.url), [`${base}/`, `${base}/p2`, `${base}/p3`]);
    assert.ok(r.rows[0].height < 2000, 'the tall div is hidden');
    const pdf = await PDFDocument.load(await readFile(path.join(r.kv, r.files.find((f) => f.startsWith('REPORT')))));
    assert.equal(pdf.getPageCount(), 4);
    assert.equal(pdf.getTitle(), 'Báo cáo Café');
});

test('whole site: refuses private addresses by default', async () => {
    const before = hits.length;
    const r = await run({ urls: [`${base}/`], devices: ['desktop'], wholeSite: true });
    assert.notEqual(r.code, 0);
    assert.equal(hits.length, before);
});

test('whole site: linked pages first, then short sitemap paths, weak pages last', async () => {
    const list = async (max) => (await findPages(`${base}/home`, { max, hostAllowed: async () => true })).pages.map((u) => u.slice(base.length));
    assert.deepEqual(await list(2), ['/home', '/about/team/']);
    assert.deepEqual(await list(50), ['/home', '/about/team/', '/', '/p2', '/p3', '/deep/er/p4', '/login', '/shop/bread?ref=1', '/p1?a=1&b=2']);
});
