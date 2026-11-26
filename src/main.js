import { Actor, log } from 'apify';
import { Dataset } from 'crawlee';
import { Impit } from 'impit';

import {
    BUILD_ID_URL,
    buildPageUrl,
    createDedupeKey,
    extractBuildId,
    locationMatches,
    mapJob,
    parseStartUrl,
    toArray,
} from './parse.js';

const MAX_ATTEMPTS = 3;

// One client for the whole run so the TLS profile and connections are reused.
let client;

const sleep = (ms) => new Promise((resolve) => {
    setTimeout(resolve, ms);
});

// Transient failures only. 4xx other than 429 is returned to the caller as-is.
const request = async (url) => {
    let lastError;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            const response = await client.fetch(url);
            const text = await response.text();

            if (response.status === 429 || response.status >= 500) {
                const retryAfter = Number(response.headers.get('retry-after'));
                const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * attempt;
                log.warning(`HTTP ${response.status}, retrying in ${waitMs}ms (attempt ${attempt}/${MAX_ATTEMPTS})`);
                await sleep(waitMs);
                continue;
            }

            let body = null;
            if ((response.headers.get('content-type') || '').includes('json')) {
                try {
                    body = JSON.parse(text);
                } catch {
                    log.warning('Response was not valid JSON');
                }
            }

            return { status: response.status, ok: response.ok, text, body };
        } catch (error) {
            lastError = error;
            if (attempt === MAX_ATTEMPTS) break;
            await sleep(1000 * attempt);
        }
    }
    throw lastError ?? new Error(`Request failed after ${MAX_ATTEMPTS} attempts: ${url}`);
};

// The build id changes on every deploy; a stale one makes the data route 404.
const resolveBuildId = async () => {
    const response = await request(BUILD_ID_URL);
    const buildId = response.ok ? extractBuildId(response.text) : null;
    if (!buildId) throw new Error(`Could not read the site build id from ${BUILD_ID_URL}`);
    return buildId;
};

const fetchJobsPage = async (query, currentBuildId) => {
    let buildId = currentBuildId;
    for (let attempt = 1; attempt <= 2; attempt++) {
        const response = await request(buildPageUrl(buildId, query));

        if (response.status === 404) {
            buildId = await resolveBuildId();
            continue;
        }

        if (!response.ok || !response.body) {
            throw new Error(`Search endpoint returned HTTP ${response.status}`);
        }

        return { jobs: response.body.pageProps?.jobCardData?.jobs ?? null, buildId };
    }
    throw new Error('Search endpoint kept returning 404 after refreshing the build id');
};

await Actor.main(async () => {
    const input = (await Actor.getInput()) || {};
    const start = parseStartUrl(input.startUrl);
    const keyword = String(input.keyword ?? '').trim() || start.keyword;
    const location = String(input.location ?? '').trim();
    const resultsWanted = Math.max(1, Number(input.results_wanted) || 20);
    const maxPages = Math.max(1, Number(input.max_pages) || 10);

    let proxyUrl;
    const proxyInput = input.proxyConfiguration;
    const hasCustomProxyUrls = Array.isArray(proxyInput?.proxyUrls) && proxyInput.proxyUrls.length > 0;
    // Apify Proxy URLs are only issued in a cloud run; custom proxy URLs work locally too.
    if (proxyInput && ((Actor.isAtHome() && proxyInput.useApifyProxy) || hasCustomProxyUrls)) {
        const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);
        proxyUrl = proxyConfiguration ? await proxyConfiguration.newUrl() : null;
    }
    client = new Impit({ browser: 'chrome', ...(proxyUrl ? { proxyUrl } : {}) });

    log.info(`Search: keyword="${keyword}", location="${location || 'any'}", max ${resultsWanted} jobs / ${maxPages} pages`);

    let buildId = await resolveBuildId();
    const seen = new Set();
    let saved = 0;
    let lastPage = start.page - 1;

    for (let {page} = start; page < start.page + maxPages && saved < resultsWanted; page++) {
        const fetched = await fetchJobsPage({ keyword, location, page }, buildId);
        buildId = fetched.buildId;
        lastPage = page;
        const results = toArray(fetched.jobs?.results);

        if (results.length === 0) {
            log.info(`Page ${page} had no results, stopping`);
            break;
        }

        const batch = [];
        for (const job of results) {
            if (saved + batch.length >= resultsWanted) break;
            if (!locationMatches(job, location)) continue;

            const mapped = mapJob(job, keyword, location);
            const key = createDedupeKey(job, mapped);
            if (key && seen.has(key)) continue;
            if (key) seen.add(key);
            batch.push(mapped);
        }

        if (batch.length > 0) await Dataset.pushData(batch);
        saved += batch.length;
        log.info(`Page ${page}: ${results.length} listed, ${batch.length} new, ${saved}/${resultsWanted} saved`);
    }

    log.info(`Done. Saved ${saved} jobs from pages ${start.page}-${Math.max(lastPage, start.page)}`);
});
