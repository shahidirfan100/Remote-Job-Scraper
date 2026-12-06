import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const { properties } = JSON.parse(readFileSync(new URL('../.actor/input_schema.json', import.meta.url), 'utf8'));
const defaults = Object.fromEntries(Object.entries(properties)
    .filter(([, field]) => field.default !== undefined)
    .map(([key, field]) => [key, field.default]));
const ids = (count, start = 1) => Array.from({ length: count }, (_, offset) => start + offset);
const log = { info() {}, warning() {}, debug() {}, error(message) { throw new Error(message); } };
let run = 0;

async function withMockModules(modules, fixture) {
    globalThis.actorMatrixFixture = fixture;
    const fixtureId = run++;
    const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
            const source = modules[specifier];
            if (!source) return nextResolve(specifier, context);
            return { url: 'data:text/javascript,' + encodeURIComponent(source + '\n// run ' + fixtureId), shortCircuit: true };
        },
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('Network access not permitted in the fixture'); };
    try {
        await import('../src/main.js?fixture=' + fixtureId);
    } finally {
        globalThis.fetch = originalFetch;
        hooks.deregister();
        delete globalThis.actorMatrixFixture;
    }
}
const apify = 'export const { Actor, log } = globalThis.actorMatrixFixture;';
const impit = 'export const { Impit } = globalThis.actorMatrixFixture;';

const reply = (data, type = 'application/json') => ({
    status: 200, ok: true,
    headers: new Headers({ 'content-type': type }),
    text: async () => typeof data === 'string' ? data : JSON.stringify(data),
});
const job = id => ({ id, title: 'Fixture role', slug: 'fixture-role-' + id, jobLocations: ['Germany'] });
async function exercise(input = {}) {
    const requests = [];
    const items = [];
    const Impit = class {
        async fetch(value) {
            const url = new URL(value);
            assert.equal(url.hostname, 'remote.co');
            if (url.pathname === '/company/remote-jobs') {
                return reply('<script id="__NEXT_DATA__" type="application/json">{"buildId":"fixture"}</script>', 'text/html');
            }
            assert.equal(url.pathname, '/_next/data/fixture/remote-jobs/search.json');
            const page = Number(url.searchParams.get('page'));
            requests.push({ page, keyword: url.searchParams.get('searchkeyword'), location: url.searchParams.get('location') });
            const first = page === 1 ? 1 : (page - 1) * 50;
            const results = ids(50, first).map(job);
            return reply({ pageProps: { jobCardData: { jobs: { results } } } });
        }
    };
    const Actor = {
        main: (callback) => callback(),
        getInput: async () => ({ ...defaults, ...input }),
        getEnv: () => ({}),
        isAtHome: () => false,
    };
    const Dataset = { pushData: async (rows) => { items.push(...rows); } };
    await withMockModules({ apify, impit, crawlee: 'export const { Dataset } = globalThis.actorMatrixFixture;' }, { Actor, Dataset, log, Impit });
    return { items, rows: items.map(({ id }) => id), requests };
}

test('Remote.co schema default searches software engineer and saves IDs 1–20', async () => {
    const actual = await exercise();
    assert.deepEqual(actual.rows, ids(20));
    assert.deepEqual(actual.requests, [{ page: 1, keyword: 'software engineer', location: null }]);
});

test('Remote.co small keyword and country search saves IDs 1–5', async () => {
    const actual = await exercise({ keyword: 'data analyst', location: 'Germany', results_wanted: 5 });
    assert.deepEqual(actual.rows, ids(5));
    assert.deepEqual(actual.requests, [{ page: 1, keyword: 'data analyst', location: 'Germany' }]);
    assert.ok(actual.items.every((item) => item.search_keyword === 'data analyst' && item.search_location === 'Germany'));
});

test('Remote.co large limit saves IDs 1–120 across three pages without overlapping ID', async () => {
    const actual = await exercise({ keyword: 'engineer', results_wanted: 120, max_pages: 3 });
    assert.deepEqual(actual.rows, ids(120));
    assert.deepEqual(actual.requests.map(({ page }) => page), [1, 2, 3]);
    const capped = await exercise({ results_wanted: 120, max_pages: 2 });
    assert.deepEqual(capped.rows, ids(99));
    assert.deepEqual(capped.requests.map(({ page }) => page), [1, 2]);
});

test('Remote.co search URL sets its own keyword and starts at page two', async () => {
    const actual = await exercise({ startUrl: 'https://remote.co/remote-jobs/search/?searchkeyword=product+manager&page=2', results_wanted: 5 });
    assert.deepEqual(actual.rows, ids(5, 50));
    assert.deepEqual(actual.requests, [{ page: 2, keyword: 'product manager', location: null }]);
});
