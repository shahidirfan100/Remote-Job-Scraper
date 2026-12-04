import assert from 'node:assert/strict';
import test from 'node:test';

import {
    buildPageUrl,
    createDedupeKey,
    extractBuildId,
    filterByLocation,
    locationMatches,
    mapJob,
    parseStartUrl,
    resolveSearch,
} from '../src/parse.js';

// Real job object captured from the search endpoint on 2026-11-26.
const job = {
    id: 'e326556b-ac69-4636-9faa-bc9472c48b21',
    title: 'Senior Consultant, Software Engineer - Platform Engineering',
    slug: 'senior-consultant-software-engineer-platform-engineering-e326556b-ac69-4636-9faa-bc9472c48b21',
    postedDate: '2026-11-25T21:26:08Z',
    jobLocations: ['Columbus, OH, Des Moines, IA, Scottsdale, AZ'],
    allowedCandidateLocation: ['Columbus, OH, Des Moines, IA, Scottsdale, AZ'],
    remoteOptions: ['Hybrid Remote Work'],
    jobSchedules: ['Alternative Schedule', 'Full-Time'],
    jobTypes: ['Employee'],
    company: null,
    salaryRange: '149,000.00 - 262,000.00 USD Annually',
    salaryMin: 0,
    salaryMax: 0,
    careerLevel: ['Experienced'],
    countries: ['United States'],
    states: ['OH', 'IA', 'AZ'],
    cities: ['Columbus', 'Des Moines', 'Scottsdale'],
    regionID: [0],
    applyUrl: null,
    score: 336.24106,
};

test('extractBuildId reads __NEXT_DATA__', () => {
    const html = '<html><body><script id="__NEXT_DATA__" type="application/json">{"buildId":"abc123xyz"}</script></body></html>';
    assert.equal(extractBuildId(html), 'abc123xyz');
    assert.equal(extractBuildId('<html></html>'), null);
});

test('mapJob maps the documented fields', () => {
    const mapped = mapJob(job, 'software engineer', '');
    assert.equal(mapped.id, job.id);
    assert.equal(mapped.title, job.title);
    assert.equal(mapped.location, 'Columbus, OH, Des Moines, IA, Scottsdale, AZ');
    assert.equal(mapped.job_type, 'Alternative Schedule, Full-Time');
    assert.equal(mapped.salary, job.salaryRange);
    assert.equal(mapped.region_ids[0], 0);
    assert.equal(mapped.url, `https://remote.co/remote-jobs/${job.slug}`);
    assert.equal(mapped.apply_url, mapped.url);
    // eslint-disable-next-line no-underscore-dangle
    assert.equal(mapped._source, 'remote.co');
    assert.equal(mapped.search_keyword, 'software engineer');
});

test('mapJob keeps false booleans but drops null and empty values', () => {
    const mapped = mapJob({ ...job, company: { name: 'Code.org' } }, '', '');
    assert.equal(mapped.company, 'Code.org');
    assert.equal(mapped.is_featured, false);
    assert.equal('salary_min' in mapped, false);
    assert.equal('postal_code' in mapped, false);
    assert.equal('search_location' in mapped, false);
});

test('buildPageUrl keeps page, keyword and location', () => {
    const url = new URL(buildPageUrl('bid', { keyword: 'data analyst', location: 'Germany', page: 3 }));
    assert.equal(url.searchParams.get('searchkeyword'), 'data analyst');
    assert.equal(url.searchParams.get('location'), 'Germany');
    assert.equal(url.searchParams.get('page'), '3');
    assert.equal(url.searchParams.has('searchlocation'), false);
});

test('locationMatches filters on country and city', () => {
    assert.equal(locationMatches(job, ''), true);
    assert.equal(locationMatches(job, 'united states'), true);
    assert.equal(locationMatches(job, 'Columbus'), true);
    assert.equal(locationMatches(job, 'Germany'), false);
});

test('filterByLocation keeps the site results when the strict text check finds none', () => {
    const other = { ...job, jobLocations: ['Berlin, Germany'], countries: ['Germany'], allowedCandidateLocation: [], states: [], cities: [] };
    assert.deepEqual(filterByLocation([job, other], 'Columbus'), [job]);
    assert.deepEqual(filterByLocation([job, other], 'Germany'), [other]);
    // "USA" and "Europe" are accepted by the site filter but absent from listing text.
    assert.deepEqual(filterByLocation([job, other], 'USA'), [job, other]);
    assert.deepEqual(filterByLocation([job, other], ''), [job, other]);
});

test('createDedupeKey is stable per id and falls back to url', () => {
    const mapped = mapJob(job, '', '');
    assert.equal(createDedupeKey(job, mapped), `id:${job.id}`);
    assert.equal(createDedupeKey({}, mapped), `url:${mapped.url}`);
});

test('parseStartUrl reads keyword and page', () => {
    assert.deepEqual(
        parseStartUrl('https://remote.co/remote-jobs/search?searchkeyword=marketing+manager&page=4'),
        { keyword: 'marketing manager', page: 4 },
    );
    assert.deepEqual(parseStartUrl(''), { keyword: '', page: 1 });
    assert.deepEqual(parseStartUrl('not a url'), { keyword: '', page: 1 });
});

test('resolveSearch uses the startUrl keyword over the injected keyword default', () => {
    assert.deepEqual(
        resolveSearch({ startUrl: 'https://remote.co/remote-jobs/search?searchkeyword=marketing+manager&page=2', keyword: 'software engineer' }),
        { keyword: 'marketing manager', page: 2 },
    );
});

test('resolveSearch uses the keyword when the startUrl has none', () => {
    assert.deepEqual(resolveSearch({ keyword: ' python developer ' }), { keyword: 'python developer', page: 1 });
    assert.deepEqual(resolveSearch({}), { keyword: '', page: 1 });
});
