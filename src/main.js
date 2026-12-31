import { Actor, log } from 'apify';
import { chromium } from 'playwright';
import { capture, DEVICES } from './capture.js';
import { createHostGuard, normalizeUrl } from './net.js';
import { buildReport } from './report.js';
import { findPages } from './sitemap.js';

const REPORT_MAX_SHOTS = 100;
const REPORT_MAX_BYTES = 150 * 1024 * 1024;

await Actor.init();
let failure;
try {
    const input = await Actor.getInput();
    const { urls = [], fullPage = true, format = 'jpeg', hideCookieBanners = true, createPdfReport = true, waitMs = 0, timeoutSecs = 30,
        wholeSite = false, maxPagesPerSite = 10, reportTitle = '', hideSelectors = [] } = input;
    const devices = [...new Set(input.devices?.length ? input.devices : ['desktop', 'mobile'])];
    const unknown = devices.filter((d) => !DEVICES[d]);
    if (unknown.length) throw new Error(`Unknown device: ${unknown.join(', ')}. Use ${Object.keys(DEVICES).join(', ')}.`);
    if (!['jpeg', 'png'].includes(format)) throw new Error('Format must be jpeg or png.');
    if (!Array.isArray(urls) || !urls.length) throw new Error('Add at least one URL.');

    const store = await Actor.openKeyValueStore();
    const hostAllowed = createHostGuard({ allowPrivate: process.env.ALLOW_PRIVATE_HOSTS === '1' });
    const jobs = [];
    const seen = new Set();
    let failed = 0;
    for (const raw of urls) {
        const text = typeof raw === 'string' ? raw : raw?.url;
        try {
            const start = normalizeUrl(text);
            let pages = [start];
            if (wholeSite) {
                const found = await findPages(start, { max: maxPagesPerSite, hostAllowed });
                pages = found.pages;
                log.info(`${start}: ${pages.length} pages to capture`, { linkedFromStartPage: found.linked });
                if (pages.length === 1 && maxPagesPerSite > 1) log.warning(`No sitemap or links found on ${start}. Only this page is captured.`);
            }
            for (const url of pages) {
                if (seen.has(url)) continue;
                seen.add(url);
                for (const device of devices) jobs.push({ url, device });
            }
        } catch (error) {
            failed += 1;
            await Actor.pushData({ url: String(text ?? ''), ok: false, error: error.message });
        }
    }

    const launch = () => chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
    let browser = await launch();
    const reportShots = [];
    let reportBytes = 0;
    let done = 0;
    let budgetReached = false;
    try {
        for (const [index, { url, device }] of jobs.entries()) {
            const capturedAt = new Date().toISOString();
            const startedAt = Date.now();
            const limitMs = Math.min(timeoutSecs, 30) * 1000; // Covers both attempts.
            let shot;
            for (let attempt = 1; attempt <= 2 && !shot; attempt += 1) {
                try {
                    shot = await capture(browser, { url, device, fullPage, format, hideCookieBanners, hideSelectors, waitMs, timeoutMs: startedAt + limitMs - Date.now(), hostAllowed });
                } catch (error) {
                    const message = error.message.split('\n')[0];
                    const permanent = error.timedOut || /HTTP 4\d\d|private address|ERR_NAME_NOT_RESOLVED/.test(message)
                        || Date.now() - startedAt > limitMs / 2; // A slow page is not tried twice.
                    if (error.browserStuck || !browser.isConnected()) {
                        await Promise.race([browser.close().catch(() => {}), new Promise((r) => { setTimeout(r, 3000).unref(); })]);
                        browser = await launch();
                    }
                    if (attempt === 1 && !permanent) log.info(`Trying again: ${url} (${device}): ${message}`);
                    if (attempt === 2 || permanent) {
                        failed += 1;
                        log.warning(`Failed: ${url} (${device}): ${message}`);
                        await Actor.pushData({ url, device, ok: false, error: message, capturedAt });
                        break;
                    }
                }
            }
            if (!shot) continue;

            log.info(`Done: ${url} (${device}) in ${Date.now() - startedAt} ms`);
            const { buffer, ...meta } = shot;
            const host = new URL(url).hostname.replace(/[^a-z0-9.-]/gi, '-').slice(0, 80);
            const key = `${String(index + 1).padStart(4, '0')}-${host}-${device}.${format === 'jpeg' ? 'jpg' : 'png'}`;
            await store.setValue(key, buffer, { contentType: `image/${format}` });
            const charge = await Actor.pushData({
                url, device, ok: true, ...meta, format, sizeBytes: buffer.length, screenshotUrl: await store.getPublicUrl(key), key, capturedAt,
            }, 'screenshot');
            done += 1;
            if (createPdfReport && reportShots.length < REPORT_MAX_SHOTS && reportBytes + buffer.length <= REPORT_MAX_BYTES) {
                reportShots.push({ url, device, title: meta.title, capturedAt, buffer });
                reportBytes += buffer.length;
            }
            await Actor.setStatusMessage(`${done} of ${jobs.length} screenshots done, ${failed} failed`);
            if (charge?.eventChargeLimitReached) { budgetReached = index < jobs.length - 1; break; }
        }
    } finally {
        await browser.close();
    }

    if (createPdfReport && reportShots.length) {
        await store.setValue('REPORT.pdf', await buildReport(reportShots, format, reportTitle), { contentType: 'application/pdf' });
        if (reportShots.length < done) log.warning(`The PDF report holds the first ${reportShots.length} of ${done} screenshots.`);
    }
    const summary = { screenshots: done, failed, inReport: reportShots.length, budgetReached };
    await store.setValue('SUMMARY', summary);
    log.info('Finished', summary);
    if (!done) failure = 'No screenshot could be taken. See the dataset for the reason for each URL.';
} catch (error) {
    failure = error.message;
}
if (failure) await Actor.fail(failure);
else await Actor.exit();
