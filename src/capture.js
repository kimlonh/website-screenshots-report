export const DEVICES = {
    desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
    tablet: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
    mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
// Chromium stops painting reliably above 16,384 device pixels.
const MAX_DEVICE_PX = 16000;

// Banners are only hidden. Nothing is clicked, so no consent is given or refused.
const BANNER_CSS = `#onetrust-consent-sdk,#CybotCookiebotDialog,#CybotCookiebotDialogBodyUnderlay,#usercentrics-root,
#usercentrics-cmp-ui,#didomi-host,#truste-consent-track,.truste_overlay,.truste_box_overlay,#cmpbox,#cmpbox2,.qc-cmp2-container,
.fc-consent-root,#cookie-law-info-bar,.cky-consent-container,.cky-overlay,#cookiescript_injected,.osano-cm-window,
#iubenda-cs-banner,#hs-eu-cookie-confirmation,.cc-window.cc-banner,#cookie-notice,#cookie-banner,.cookie-banner
{display:none!important}`;

async function loadLazyContent(page) {
    await page.evaluate(async () => {
        const end = Date.now() + 8000;
        for (let y = 0; y < document.documentElement.scrollHeight && Date.now() < end; y += window.innerHeight) {
            window.scrollTo(0, y);
            await new Promise((r) => setTimeout(r, 120));
        }
        window.scrollTo(0, 0);
        const pending = [...document.images].filter((i) => !i.complete);
        await Promise.race([
            Promise.all(pending.map((i) => new Promise((r) => { i.onload = r; i.onerror = r; }))),
            new Promise((r) => setTimeout(r, 4000)),
        ]);
    });
}

export async function capture(browser, { url, device, fullPage, format, hideCookieBanners, waitMs, timeoutMs, hostAllowed }) {
    const preset = DEVICES[device];
    const context = await browser.newContext({ ...preset, serviceWorkers: 'block', acceptDownloads: false });
    try {
        await context.route('**/*', async (route) => {
            const target = new URL(route.request().url());
            if (['http:', 'https:'].includes(target.protocol) && !(await hostAllowed(target.hostname))) return route.abort('blockedbyclient');
            return route.continue();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(timeoutMs);
        if (!(await hostAllowed(new URL(url).hostname))) throw new Error('Host not found, or it points to a private address');

        const response = await page.goto(url, { waitUntil: 'load', timeout: timeoutMs }).catch((error) => {
            // A slow page that has already drawn its content is still worth capturing.
            if (error.name === 'TimeoutError' && page.url() !== 'about:blank') return null;
            throw error;
        });
        // Redirect hops are not re-routed by Playwright, so check every hop before any output is stored.
        for (let r = response?.request(); r; r = r.redirectedFrom()) {
            if (!(await hostAllowed(new URL(r.url()).hostname))) throw new Error('Redirected to a private address');
        }
        if (!(await hostAllowed(new URL(page.url()).hostname))) throw new Error('Redirected to a private address');
        const statusCode = response?.status() ?? null;
        if (statusCode >= 400) throw new Error(`Page returned HTTP ${statusCode}`);

        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        if (hideCookieBanners) await page.addStyleTag({ content: BANNER_CSS }).catch(() => {});
        if (fullPage) await loadLazyContent(page);
        if (waitMs) await page.waitForTimeout(waitMs);

        const pageHeight = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0));
        const { width, height: viewportHeight } = preset.viewport;
        const maxHeight = Math.floor(MAX_DEVICE_PX / preset.deviceScaleFactor);
        const height = fullPage ? Math.min(Math.max(pageHeight, viewportHeight), maxHeight) : viewportHeight;
        const buffer = await page.screenshot({
            type: format,
            ...(format === 'jpeg' ? { quality: 85 } : {}),
            fullPage,
            ...(fullPage ? { clip: { x: 0, y: 0, width, height } } : {}),
            animations: 'disabled',
            timeout: timeoutMs,
        });
        return {
            buffer, statusCode, finalUrl: page.url(), title: await page.title(),
            width: width * preset.deviceScaleFactor, height: height * preset.deviceScaleFactor,
            truncated: fullPage && pageHeight > maxHeight,
        };
    } finally {
        await context.close();
    }
}
