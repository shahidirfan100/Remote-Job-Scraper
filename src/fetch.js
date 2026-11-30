import { BUILD_ID_URL, buildPageUrl, extractBuildId } from './parse.js';

const MAX_ATTEMPTS = 3;

const sleep = (ms) => new Promise((resolve) => {
    setTimeout(resolve, ms);
});

// One client per request cycle. A blocked IP or profile is replaced by openSession({ rotate: true }).
export const createFetcher = ({ openSession, log, sleepMs = sleep, attempts = MAX_ATTEMPTS }) => {
    let client;

    const send = async (url) => {
        let lastError;
        let lastStatus;
        for (let attempt = 1; attempt <= attempts; attempt++) {
            try {
                const response = await client.fetch(url);
                const text = await response.text();
                lastStatus = response.status;

                if (response.status === 429 || response.status >= 500) {
                    const retryAfter = Number(response.headers.get('retry-after'));
                    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * attempt;
                    if (attempt === attempts) break;
                    log.warning(`HTTP ${response.status}, retrying in ${waitMs}ms (attempt ${attempt}/${attempts})`);
                    await sleepMs(waitMs);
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
                if (attempt === attempts) break;
                await sleepMs(1000 * attempt);
            }
        }
        throw lastError ?? new Error(`Request failed after ${attempts} attempts (last HTTP ${lastStatus}): ${url}`);
    };

    const open = async ({ rotate = false } = {}) => {
        client = await openSession({ rotate });
        return client;
    };

    // The build id changes on every deploy; a stale one makes the data route 404.
    // It is also the one HTML request the run depends on, so a rejected profile gets a fresh session.
    const resolveBuildId = async () => {
        let lastStatus;
        for (let attempt = 1; attempt <= 2; attempt++) {
            if (attempt > 1) await open({ rotate: true });
            try {
                const response = await send(BUILD_ID_URL);
                lastStatus = response.status;
                const buildId = response.ok ? extractBuildId(response.text) : null;
                if (buildId) return buildId;
                log.warning(`Build id page returned HTTP ${response.status} without a build id`);
            } catch (error) {
                log.warning(`Build id request failed: ${error.message}`);
            }
        }
        throw new Error(`Could not read the site build id from ${BUILD_ID_URL} (last HTTP ${lastStatus})`);
    };

    const loadPage = async (query, buildId) => {
        try {
            let currentBuildId = buildId;
            let response = await send(buildPageUrl(currentBuildId, query));
            if (response.status === 404) {
                currentBuildId = await resolveBuildId();
                response = await send(buildPageUrl(currentBuildId, query));
            }
            if (response.ok && response.body) {
                return { jobs: response.body.pageProps?.jobCardData?.jobs ?? null, buildId: currentBuildId };
            }
            log.warning(`Search endpoint returned HTTP ${response.status} without JSON on page ${query.page}`);
            return null;
        } catch (error) {
            log.warning(`Page ${query.page} request failed: ${error.message}`);
            return null;
        }
    };

    // One recovery: fresh IP/profile and build id, so a challenge page does not cost the run.
    const fetchJobsPage = async (query, buildId) => {
        const direct = await loadPage(query, buildId);
        if (direct) return direct;

        await open({ rotate: true });
        const recovered = await loadPage(query, await resolveBuildId());
        if (recovered) return recovered;

        throw new Error(`Search endpoint returned no JSON for page ${query.page} after a session refresh`);
    };

    return {
        open,
        resolveBuildId,
        fetchJobsPage,
    };
};
