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

// Only the part that ends up in the image is scrolled. Scrolling a very long article to its end is slow and wasted.
async function loadLazyContent(page, maxHeight) {
    await page.evaluate(async (limit) => {
        const end = Date.now() + 5000;
        for (let y = 0; y < Math.min(limit, document.documentElement.scrollHeight) && Date.now() < end; y += window.innerHeight) {
            window.scrollTo(0, y);
            await new Promise((r) => setTimeout(r, 120));
        }
        window.scrollTo(0, 0);
        const pending = [...document.images].filter((i) => !i.complete && i.getBoundingClientRect().top < limit);
        await Promise.race([
            Promise.all(pending.map((i) => new Promise((r) => { i.onload = r; i.onerror = r; }))),
            new Promise((r) => setTimeout(r, 3000)),
        ]);
    }, maxHeight);
}

// Hides what lies below the part that ends up in the image, so that Chromium does not have to draw it.
async function hideBelow(page, limit) {
    await page.evaluate((max) => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
        const below = [];
        let el = walker.nextNode();
        while (el) {
            const box = el.getBoundingClientRect();
            if (box.height && box.top + window.scrollY > max) {
                below.push(el);
                // Skip the whole subtree.
                let next = walker.nextSibling();
                while (!next && walker.parentNode() && walker.currentNode !== document.body) next = walker.nextSibling();
                el = next;
            } else el = walker.nextNode();
        }
        for (const e of below) e.style.setProperty('display', 'none', 'important');
    }, limit);
}

async function captureInContext(context, preset, { url, fullPage, format, hideCookieBanners, hideSelectors = [], waitMs, timeoutMs, hostAllowed }) {
    const deadline = Date.now() + timeoutMs;
    const left = (max = Infinity) => Math.max(1, Math.min(max, deadline - Date.now()));
    await context.route('**/*', async (route) => {
        const target = new URL(route.request().url());
        if (['http:', 'https:'].includes(target.protocol) && !(await hostAllowed(target.hostname))) return route.abort('blockedbyclient');
        return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);
    if (!(await hostAllowed(new URL(url).hostname))) throw new Error('Host not found, or it points to a private address');

    const response = await page.goto(url, { waitUntil: 'load', timeout: left(timeoutMs * 0.6) }).catch((error) => {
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

    await page.waitForLoadState('networkidle', { timeout: left(4000) }).catch(() => {});
    if (hideCookieBanners) await page.addStyleTag({ content: BANNER_CSS }).catch(() => {});
    if (hideSelectors.length) {
        // One bad selector must not stop the others.
        await page.evaluate((list) => {
            const sheet = document.createElement('style');
            document.head.append(sheet);
            for (const selector of list) {
                try { sheet.sheet.insertRule(`${selector}{display:none!important}`); } catch { /* not a valid selector */ }
            }
        }, hideSelectors).catch(() => {});
    }
    const { width, height: viewportHeight } = preset.viewport;
    const maxHeight = Math.floor(MAX_DEVICE_PX / preset.deviceScaleFactor);
    if (fullPage) await loadLazyContent(page, maxHeight);
    if (waitMs) await page.waitForTimeout(waitMs);

    const pageHeight = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0));
    let height = fullPage ? Math.min(Math.max(pageHeight, viewportHeight), maxHeight) : viewportHeight;
    if (fullPage && pageHeight > maxHeight * 1.5) await hideBelow(page, maxHeight + 1000).catch(() => {});
    const shoot = (timeout) => page.screenshot({
        type: format,
        ...(format === 'jpeg' ? { quality: 85 } : {}),
        fullPage,
        ...(fullPage ? { clip: { x: 0, y: 0, width, height } } : {}),
        animations: 'disabled',
        timeout,
    });
    const canShrink = fullPage && height > 4000;
    const buffer = await shoot(left(canShrink ? (deadline - Date.now()) * 0.7 : Infinity)).catch((error) => {
        // Chromium can be too slow or short of memory for a very tall image. A shorter one is better than none.
        if (!canShrink || page.isClosed() || /crashed/i.test(error.message)) throw error;
        height = 4000;
        return shoot(left());
    });
    return {
        buffer, statusCode, finalUrl: page.url(), title: await page.title(),
        width: width * preset.deviceScaleFactor, height: height * preset.deviceScaleFactor,
        truncated: fullPage && pageHeight > height,
    };
}

/**
 * Takes one screenshot and never runs longer than timeoutMs plus a few seconds, whatever the page does.
 * A page that blocks its own thread ignores Playwright's timeouts, so the limit is enforced from outside.
 * The error has `browserStuck` set when the browser has to be replaced.
 */
export async function capture(browser, options) {
    const preset = DEVICES[options.device];
    let timer;
    let context;
    const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('Time limit reached'), { timedOut: true })), options.timeoutMs);
    });
    let failure;
    try {
        const work = (async () => {
            context = await browser.newContext({ ...preset, serviceWorkers: 'block', acceptDownloads: false });
            return captureInContext(context, preset, options);
        })();
        work.catch(() => {}); // It may still fail after the limit has been reported.
        return await Promise.race([work, limit]);
    } catch (error) {
        failure = error;
        throw error;
    } finally {
        clearTimeout(timer);
        const closed = await Promise.race([
            Promise.resolve(context?.close()).then(() => true, () => false),
            new Promise((r) => { setTimeout(r, 3000, false).unref(); }),
        ]);
        if (failure && !closed) failure.browserStuck = true;
    }
}
