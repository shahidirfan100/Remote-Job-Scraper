import { Actor, log } from 'apify';
import { Dataset } from 'crawlee';
import { Impit } from 'impit';

import { createFetcher, REQUEST_TIMEOUT_MS, TIME_MARGIN_MS } from './fetch.js';
import {
    createDedupeKey,
    filterByLocation,
    locationMatches,
    mapJob,
    resolveSearch,
    toArray,
} from './parse.js';

const PROFILES = ['chrome', 'firefox'];

await Actor.main(async () => {
    const input = (await Actor.getInput()) || {};
    const { keyword, page: firstPage } = resolveSearch(input);
    const location = String(input.location ?? '').trim();
    const resultsWanted = Math.max(1, Number(input.results_wanted) || 20);
    const maxPages = Math.max(1, Number(input.max_pages) || 10);

    let proxyConfiguration = null;
    const proxyInput = input.proxyConfiguration;
    const hasCustomProxyUrls = Array.isArray(proxyInput?.proxyUrls) && proxyInput.proxyUrls.length > 0;
    // Apify Proxy URLs are only issued in a cloud run; custom proxy URLs work locally too.
    if (proxyInput && ((Actor.isAtHome() && proxyInput.useApifyProxy) || hasCustomProxyUrls)) {
        proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);
    }

    let profileIndex = 0;
    // A new client drops the old connection, so a new proxy URL means a new egress IP.
    const openSession = async ({ rotate = false } = {}) => {
        if (rotate) profileIndex = (profileIndex + 1) % PROFILES.length;
        const proxyUrl = proxyConfiguration ? await proxyConfiguration.newUrl() : null;
        return new Impit({
            browser: PROFILES[profileIndex],
            timeout: REQUEST_TIMEOUT_MS,
            ...(proxyUrl ? { proxyUrl } : {}),
        });
    };

    // Stop collecting before the platform timeout: a killed run is a failed run, even with data.
    const { timeoutAt } = Actor.getEnv();
    const deadline = timeoutAt ? timeoutAt.getTime() - TIME_MARGIN_MS : Infinity;

    const fetcher = createFetcher({ openSession, log, deadline });
    await fetcher.open();

    log.info(`Search: keyword="${keyword}", location="${location || 'any'}", max ${resultsWanted} jobs / ${maxPages} pages`);

    let buildId = await fetcher.resolveBuildId();
    const seen = new Set();
    let saved = 0;
    let lastPage = firstPage - 1;
    let stopReason = 'page limit';

    for (let page = firstPage; page < firstPage + maxPages && saved < resultsWanted; page++) {
        let fetched;
        try {
            fetched = await fetcher.fetchJobsPage({ keyword, location, page }, buildId);
        } catch (error) {
            // A later page keeps the jobs already saved; only a first-page failure ends the run.
            if (lastPage < firstPage) throw error;
            log.warning(`Stopping at page ${page}: ${error.message}`);
            stopReason = error.code === 'TIME_BUDGET' ? 'time budget' : 'request failed';
            break;
        }
        buildId = fetched.buildId;
        lastPage = page;
        const results = toArray(fetched.jobs?.results);

        if (results.length === 0) {
            // Distinguish "no matches" from a changed response shape; only one is worth alerting on.
            if (!fetched.jobs) log.warning('Search response had no jobCardData; the response shape may have changed');
            else log.info(`Page ${page} had no results, stopping`);
            stopReason = 'no more results';
            break;
        }

        const candidates = filterByLocation(results, location);
        if (location && candidates.length > 0 && !candidates.some((job) => locationMatches(job, location))) {
            log.warning(`Page ${page}: no listing text matched "${location}", kept the site's filtered results`);
        }
        const batch = [];
        for (const job of candidates) {
            if (saved + batch.length >= resultsWanted) break;

            const mapped = mapJob(job, keyword, location);
            const key = createDedupeKey(job, mapped);
            if (key && seen.has(key)) continue;
            if (key) seen.add(key);
            batch.push(mapped);
        }

        if (batch.length > 0) await Dataset.pushData(batch);
        saved += batch.length;
        log.info(`Page ${page}: ${results.length} listed, ${batch.length} new, ${saved}/${resultsWanted} saved`);

        if (saved >= resultsWanted) stopReason = 'results reached';
    }

    const pagesRead = lastPage >= firstPage ? `${firstPage}-${lastPage}` : 'none';
    log.info(`Done | saved=${saved} | pages=${pagesRead} | stop=${stopReason}`);
});
