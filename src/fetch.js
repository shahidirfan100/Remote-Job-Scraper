import { BUILD_ID_FALLBACK_URL, BUILD_ID_URL, buildPageUrl, extractBuildId } from './parse.js';

const MAX_ATTEMPTS = 3;
export const REQUEST_TIMEOUT_MS = 15000;
// The platform kills a run at ACTOR_TIMEOUT_AT; a killed run is reported as failed even with data.
export const TIME_MARGIN_MS = 30000;

const sleep = (ms) => new Promise((resolve) => {
    setTimeout(resolve, ms);
});

const timeBudgetError = () => {
    const error = new Error('Run time budget exhausted');
    error.code = 'TIME_BUDGET';
    return error;
};

// One client per request cycle. A blocked IP or profile is replaced by openSession({ rotate: true }).
export const createFetcher = ({
    openSession,
    log,
    sleepMs = sleep,
    attempts = MAX_ATTEMPTS,
    deadline = Infinity,
    requestTimeoutMs = REQUEST_TIMEOUT_MS,
}) => {
    let client;

    const timeLeft = () => deadline - Date.now();
    const assertTime = () => {
        if (timeLeft() <= 0) throw timeBudgetError();
    };
    // Retries and backoff stop at the deadline instead of outliving the run.
    const wait = async (ms) => {
        await sleepMs(Math.max(0, Math.min(ms, timeLeft())));
    };

    const send = async (url) => {
        let lastError;
        let lastStatus;
        for (let attempt = 1; attempt <= attempts; attempt++) {
            assertTime();
            try {
                const remaining = timeLeft();
                const response = await client.fetch(url, {
                    timeout: Number.isFinite(remaining)
                        ? Math.max(1000, Math.min(requestTimeoutMs, remaining))
                        : requestTimeoutMs,
                });
                const text = await response.text();
                lastStatus = response.status;

                if (response.status === 429 || response.status >= 500) {
                    const retryAfter = Number(response.headers.get('retry-after'));
                    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * attempt;
                    if (attempt === attempts) break;
                    // Never sleep past the run deadline; the next attempt then ends the run cleanly.
                    const applied = Math.max(0, Math.min(waitMs, timeLeft()));
                    log.warning(`HTTP ${response.status}, retrying in ${applied}ms (attempt ${attempt}/${attempts})`);
                    await sleepMs(applied);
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
                if (error.code === 'TIME_BUDGET') throw error;
                lastError = error;
                if (attempt === attempts) break;
                await wait(1000 * attempt);
            }
        }
        throw lastError ?? new Error(`Request failed after ${attempts} attempts (last HTTP ${lastStatus}): ${url}`);
    };

    const open = async ({ rotate = false } = {}) => {
        client = await openSession({ rotate });
        return client;
    };

    // The build id changes on every deploy; a stale one makes the data route 404.
    // It is also the one HTML request the run depends on, so a rejected path or profile
    // is retried with a fresh session on the alternate page before the run gives up.
    const resolveBuildId = async () => {
        const routes = [BUILD_ID_URL, BUILD_ID_FALLBACK_URL];
        let lastStatus;
        for (let attempt = 0; attempt < 3; attempt++) {
            if (attempt > 0) await open({ rotate: true });
            assertTime();
            try {
                const response = await send(routes[attempt === 1 ? 1 : 0]);
                lastStatus = response.status;
                const buildId = response.ok ? extractBuildId(response.text) : null;
                if (buildId) return buildId;
                log.warning(`Build id page returned HTTP ${response.status} without a build id`);
            } catch (error) {
                if (error.code === 'TIME_BUDGET') throw error;
                log.warning(`Build id request failed: ${error.message}`);
            }
        }
        throw new Error(
            `Could not read the site build id${lastStatus === undefined ? '' : ` (last HTTP ${lastStatus})`}`,
        );
    };

    const loadPage = async (query, buildId) => {
        try {
            let currentBuildId = buildId;
            let response = await send(buildPageUrl(currentBuildId, query));
            if (response.status === 404) {
                currentBuildId = await resolveBuildId();
                response = await send(buildPageUrl(currentBuildId, query));
                // A fresh build id still returning 404 means the page is past the last result.
                if (response.status === 404 && query.page > 1) {
                    return { jobs: { results: [] }, buildId: currentBuildId };
                }
            }
            if (response.ok && response.body) {
                return { jobs: response.body.pageProps?.jobCardData?.jobs ?? null, buildId: currentBuildId };
            }
            log.warning(`Search endpoint returned HTTP ${response.status} without JSON on page ${query.page}`);
            return null;
        } catch (error) {
            if (error.code === 'TIME_BUDGET') throw error;
            log.warning(`Page ${query.page} request failed: ${error.message}`);
            return null;
        }
    };

    // One recovery: fresh IP/profile and build id, so a challenge page does not cost the run.
    const fetchJobsPage = async (query, buildId) => {
        const direct = await loadPage(query, buildId);
        if (direct) return direct;

        assertTime();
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
