import assert from 'node:assert/strict';
import test from 'node:test';

import { createFetcher } from '../src/fetch.js';

const BUILD_PAGE = '<html><script id="__NEXT_DATA__" type="application/json">{"buildId":"bid-one"}</script></html>';

const json = (status, body) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: new Map([['content-type', 'application/json']]),
    text: async () => JSON.stringify(body),
});

const html = (status, text = '<html>Access Denied</html>') => ({
    status,
    ok: status >= 200 && status < 300,
    headers: new Map([['content-type', 'text/html']]),
    text: async () => text,
});

const jobsPage = (buildId) => json(200, {
    pageProps: { jobCardData: { jobs: { results: [{ id: buildId }] } } },
});

const setup = (handler, options = {}) => {
    const opened = [];
    const warnings = [];
    const fetcher = createFetcher({
        openSession: async ({ rotate } = {}) => {
            opened.push(Boolean(rotate));
            return { fetch: async (url) => handler(url, opened.length) };
        },
        log: { warning: (message) => warnings.push(message) },
        sleepMs: async () => {},
        ...options,
    });
    return { fetcher, opened, warnings };
};

test('resolves the build id and returns page jobs with one session', async () => {
    const { fetcher, opened } = setup((url) => (url.includes('_next/data') ? jobsPage('bid-one') : html(200, BUILD_PAGE)));
    await fetcher.open();
    const buildId = await fetcher.resolveBuildId();
    const page = await fetcher.fetchJobsPage({ keyword: 'engineer', location: '', page: 1 }, buildId);

    assert.equal(buildId, 'bid-one');
    assert.equal(page.jobs.results.length, 1);
    assert.deepEqual(opened, [false]);
});

test('retries the build id page with a rotated session', async () => {
    const { fetcher, opened, warnings } = setup((url, session) => {
        if (url.includes('_next/data')) return jobsPage('bid-two');
        return session === 1 ? html(403) : html(200, BUILD_PAGE);
    });
    await fetcher.open();
    const buildId = await fetcher.resolveBuildId();

    assert.equal(buildId, 'bid-one');
    assert.deepEqual(opened, [false, true]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /HTTP 403/);
});

test('recovers a challenge page on the data route with a new session', async () => {
    let seen = 0;
    const { fetcher, opened } = setup((url) => {
        if (!url.includes('_next/data')) return html(200, BUILD_PAGE);
        seen += 1;
        return seen === 1 ? html(200, '<html>Please verify you are human</html>') : jobsPage('bid-one');
    });
    await fetcher.open();
    const page = await fetcher.fetchJobsPage({ keyword: 'engineer', location: '', page: 1 }, await fetcher.resolveBuildId());

    assert.equal(page.jobs.results[0].id, 'bid-one');
    assert.deepEqual(opened, [false, true]);
});

test('refreshes a stale build id once on 404', async () => {
    let buildReads = 0;
    let pageReads = 0;
    const { fetcher } = setup((url) => {
        if (!url.includes('_next/data')) {
            buildReads += 1;
            return html(200, BUILD_PAGE);
        }
        pageReads += 1;
        return pageReads === 1 ? html(404) : jobsPage('bid-one');
    });
    await fetcher.open();
    const page = await fetcher.fetchJobsPage({ keyword: 'engineer', location: '', page: 1 }, 'stale-bid');

    assert.equal(page.jobs.results.length, 1);
    assert.equal(buildReads, 1);
    assert.equal(pageReads, 2);
});

test('fails cleanly after one recovery when the data route stays blocked', async () => {
    const { fetcher, opened } = setup((url) => (url.includes('_next/data') ? html(403) : html(200, BUILD_PAGE)));
    await fetcher.open();
    const buildId = await fetcher.resolveBuildId();

    await assert.rejects(
        fetcher.fetchJobsPage({ keyword: 'engineer', location: '', page: 1 }, buildId),
        /after a session refresh/,
    );
    assert.equal(opened.length, 2);
});

test('retries 429 with Retry-After and keeps the same session', async () => {
    let attempts = 0;
    const { fetcher, opened, warnings } = setup((url) => {
        if (!url.includes('_next/data')) return html(200, BUILD_PAGE);
        attempts += 1;
        if (attempts === 1) return { ...json(429, {}), headers: new Map([['retry-after', '1']]) };
        return jobsPage('bid-one');
    });
    await fetcher.open();
    const page = await fetcher.fetchJobsPage({ keyword: 'engineer', location: '', page: 1 }, await fetcher.resolveBuildId());

    assert.equal(page.jobs.results.length, 1);
    assert.deepEqual(opened, [false]);
    assert.match(warnings[0], /retrying in 1000ms/);
});

test('retries a network error before giving up on the request', async () => {
    let attempts = 0;
    const { fetcher } = setup((url) => {
        if (!url.includes('_next/data')) return html(200, BUILD_PAGE);
        attempts += 1;
        if (attempts === 1) throw new Error('Request timeout (30000 ms) exceeded.');
        return jobsPage('bid-one');
    });
    await fetcher.open();
    const buildId = await fetcher.resolveBuildId();
    const page = await fetcher.fetchJobsPage({ keyword: 'engineer', location: '', page: 1 }, buildId);

    assert.equal(page.jobs.results.length, 1);
    assert.equal(attempts, 2);
});

test('reports the last HTTP status when the build id page keeps failing', async () => {
    const { fetcher, opened } = setup(() => html(403));
    await fetcher.open();

    await assert.rejects(fetcher.resolveBuildId(), /last HTTP 403/);
    assert.deepEqual(opened, [false, true, true]);
});

test('reads the build id from the alternate page when the primary path is blocked', async () => {
    let pageReads = 0;
    const { fetcher, opened } = setup((url) => {
        if (url.includes('/company/remote-jobs')) {
            pageReads += 1;
            return html(403);
        }
        return html(200, BUILD_PAGE);
    });
    await fetcher.open();

    assert.equal(await fetcher.resolveBuildId(), 'bid-one');
    assert.equal(pageReads, 1);
    assert.deepEqual(opened, [false, true]);
});

test('stops when a page past the first keeps returning 404', async () => {
    const { fetcher, opened } = setup((url) => (url.includes('_next/data') ? html(404) : html(200, BUILD_PAGE)));
    await fetcher.open();
    const page = await fetcher.fetchJobsPage({ keyword: 'engineer', location: '', page: 2 }, 'bid-one');

    assert.deepEqual(page.jobs.results, []);
    // One build id refresh, no session rotation: past the last page is an end, not a block.
    assert.deepEqual(opened, [false]);
});

test('stops retrying when the run deadline has passed', async () => {
    let requests = 0;
    const { fetcher } = setup(() => {
        requests += 1;
        return html(200, BUILD_PAGE);
    }, { deadline: Date.now() - 1 });
    await fetcher.open();

    await assert.rejects(fetcher.resolveBuildId(), (error) => error.code === 'TIME_BUDGET');
    assert.equal(requests, 0);
});

test('rotates the session when the data route keeps timing out', async () => {
    let attempts = 0;
    const { fetcher, opened, warnings } = setup((url) => {
        if (!url.includes('_next/data')) return html(200, BUILD_PAGE);
        attempts += 1;
        if (attempts <= 3) throw new Error('Request timeout (30000 ms) exceeded.');
        return jobsPage('bid-one');
    });
    await fetcher.open();
    const page = await fetcher.fetchJobsPage({ keyword: 'engineer', location: '', page: 1 }, await fetcher.resolveBuildId());

    assert.equal(page.jobs.results.length, 1);
    assert.deepEqual(opened, [false, true]);
    assert.ok(warnings.some((message) => /Page 1 request failed: Request timeout/.test(message)));
});
