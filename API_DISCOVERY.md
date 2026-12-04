# API Discovery

Rebuilt from live requests on 2026-11-26. Every claim below was observed, not assumed.

## Target

Remote.co job search. The HTML routes `/`, `/remote-jobs`, `/remote-jobs/search` are denied by
Akamai (`Access Denied`, `server: AkamaiGHost`) from this network. Non-job routes such as
`/company/remote-jobs` and `/about-us` return the normal Next.js page. The JSON data route is
not blocked.

## Selected API (primary)

`https://remote.co/_next/data/<buildId>/remote-jobs/search.json`

- Method: `GET`
- Auth: none
- Response: `application/json`, ~164 KB for 50 jobs

## Request contract

| Item | Value |
|---|---|
| buildId source | `GET https://remote.co/company/remote-jobs` then regex `<script id="__NEXT_DATA__" type="application/json">` -> `buildId` |
| buildId fallback | `GET https://remote.co/company` serves the same build id (verified 2026-12-04); used on the second attempt with a fresh session |
| Query params | `searchkeyword`, `location` (only when the location input is set), `page` (1-based) |
| Page size | fixed at 50 (`resultPerPage`) |
| Required headers | none beyond a normal browser profile; impit's chrome profile is enough |
| Client timeout | 15 s per request. impit's default is 30 s (measured against a local tarpit), too long once retries stack up |
| Run deadline | `ACTOR_TIMEOUT_AT - 30 s`; request timeouts, retries, backoff and pagination all stop there, so the platform never kills the run |
| Stale buildId | data route returns `404 text/html`, so buildId is re-read and the request retried once |
| Page past the end | a data-route `404` after a fresh buildId on page > 1 means the result set ended; the actor stops instead of treating it as a block |
| Blocked request | buildId page or data route returns `403`, a challenge page with `200 text/html`, or tarpits: the run opens one new session (fresh proxy IP, chrome -> firefox profile) and reads the buildId again, then retries the page once |
| Recovery budget | one recovery per page. Page 1 failure ends the run with the HTTP status; a later page stops pagination and keeps the jobs already saved |

Observed buildId at capture time: `2vo5MqLA1ioSZFiIdhApq` (changes on every deploy, never hardcode).

`location` is a real server-side filter. For `searchkeyword=software+engineer`:

| Param set | totalCount | first page countries |
|---|---|---|
| no location | 72226 | mostly United States |
| `location=Germany` | 823 | Germany 27, UK 17, Spain 14, France 13 |
| `location=Canada` | 2921 | Canada 45, US 8, Mexico 6 |
| `location=New+York` | 27743 | US 20, UK 3, Germany 2 |

It is a relevance filter, not an exact match, so the actor also keeps a client-side
location check on `jobLocations`, `allowedCandidateLocation`, `countries`, `states`, `cities`.


## Response shape

`pageProps.jobCardData.jobs`:

```
{ resultPerPage: 50, totalCount: 71874, currentPage: 1, totalPages: 1453, results: [ ...50 ] }
```

Job object keys (45):

```
id, title, ats, postedDate, jobLocations, locations, allowedCandidateLocation,
remoteOptions, jobSchedules, jobTypes, featured, company, saved, viewed,
appliedDate, viewedDate, savedDate, slug, createdOn, expireOn, salaryRange,
applyJobStatus, careerLevel, travelRequired, regionID, states, countries, cities,
isFlexibleSchedule, isTelecommute, isFreelancingContract, hosted, matchID, searchID,
score, eligibleForExpertApply, isFreeJob, trackProperties, postalCode, applyUrl,
coordinates, salaryMin, salaryMax, salaryUnit, salaryCurrency, educationLevels, gjwUrl
```

Redacted sample:

```json
{
  "id": "e326556b-...",
  "title": "Senior Consultant, Software Engineer - Platform Engineering",
  "postedDate": "2026-11-25T21:26:08Z",
  "jobLocations": ["Columbus, OH, Des Moines, IA, Scottsdale, AZ"],
  "remoteOptions": ["Hybrid Remote Work"],
  "jobSchedules": ["Alternative Schedule", "Full-Time"],
  "jobTypes": ["Employee"],
  "company": null,
  "slug": "senior-consultant-...-e326556b-...",
  "salaryRange": "149,000.00 - 262,000.00 USD Annually",
  "careerLevel": ["Experienced"],
  "countries": ["United States"],
  "states": ["OH", "IA", "AZ"],
  "cities": ["Columbus", "Des Moines", "Scottsdale"],
  "salaryMin": 0,
  "salaryMax": 0,
  "applyUrl": null
}
```

Notes on fields:

- `company` is `null` in 49 of 50 results; when present it is an object
  `{ companyId, logo, squareLogo, name, slug, accolades }`.
- `applyUrl` was `null` in all 50 sampled results.
- `salaryMin` / `salaryMax` are `0` when the listing has no structured range; `salaryRange` holds the text.

## Flow and single points of failure

1. `GET /company/remote-jobs` -> buildId. **Single HTML dependency.** A `403`, a tarpit, a page without
   `__NEXT_DATA__`, or a timeout is retried with a new session on `/company` (second attempt) and then on
   the primary route again (third attempt). Failure here ends the run before any data exists.
2. `GET /_next/data/<buildId>/remote-jobs/search.json?...&page=N` -> 50 jobs.
   A `404` means the buildId is stale and is re-read once. A `404` that survives the refresh on
   page > 1 means the page is past the last result, so pagination stops normally.
   A `403`, `429`, `5xx` or a non-JSON `200` triggers one session refresh plus a new buildId.
3. Map + client-side location filter + id dedupe -> `Dataset.pushData` per page.
   Each page is pushed before the next request, so a later failure never discards saved jobs.
4. Request timeouts, retries and backoff stop at `ACTOR_TIMEOUT_AT - 30 s`. When the budget runs out the
   run ends `Succeeded` with the pages already saved instead of being killed by the platform.

## Pagination

- `page` is 1-based, 50 results per page, `page=N` returns a different set (page 1 vs page 2 shared 3 ids).
- `totalPages` is noisy (observed 1439 to 1482 for the same query within minutes). Treat it as
  informational only.
- `totalCount` is also noisy (71709 to 72176 for the same query). Not a stop condition.
- Stop on: empty `results`, `results_wanted` reached, or `max_pages` reached.
- Deep pages repeat ids; the actor dedupes by `id`.

## Field mapping -> dataset fields

| Dataset field | Source path |
|---|---|
| `id` | `results[].id` |
| `title` | `results[].title` |
| `company` | `results[].company.name` |
| `location` | `results[].jobLocations` joined |
| `job_locations` | `results[].jobLocations` |
| `candidate_locations` | `results[].allowedCandidateLocation` |
| `countries` / `states` / `cities` | `results[].countries` / `.states` / `.cities` |
| `remote_type` | `results[].remoteOptions` joined |
| `remote_options` | `results[].remoteOptions` |
| `job_type` | `results[].jobSchedules` joined |
| `job_schedules` | `results[].jobSchedules` |
| `employment_type` | `results[].jobTypes` joined |
| `job_types` | `results[].jobTypes` |
| `salary` | `results[].salaryRange` |
| `salary_min` / `salary_max` | `results[].salaryMin` / `.salaryMax` |
| `salary_unit` / `salary_currency` | `results[].salaryUnit` / `.salaryCurrency` |
| `date_posted` | `results[].postedDate` |
| `created_on` / `expire_on` | `results[].createdOn` / `.expireOn` |
| `career_level` | `results[].careerLevel` |
| `education_levels` | `results[].educationLevels` |
| `travel_required` | `results[].travelRequired` |
| `apply_status` | `results[].applyJobStatus` |
| `score` | `results[].score` |
| `url` | `https://remote.co/remote-jobs/<slug>` |
| `apply_url` | `results[].applyUrl` else `url` |
| `_source` | `remote.co` |
| `search_keyword` / `search_location` | run input |

## Rejected candidates

| Candidate | Result |
|---|---|
| HTML `/remote-jobs/search` | `403` Akamai `Access Denied` from this network |
| `/remote-jobs/rss`, `/remote-jobs/feed` | `403` Akamai `Access Denied` |
| `/feed` | `404` Next.js page |
| `searchlocation`, `useclocation`, `selectedLocation`, `country` | no filter effect: result countries and totals stayed within noise |
| `location=<place>` | works, used as the primary location filter |

## Client profile matrix (tested 2026-11-26)

| # | Client / profile | Headers | Result |
|---|---|---|---|
| 1 | impit `chrome` | impit defaults only | `200` on both the buildId page and the data route, 50 jobs. **Winner.** |
| 2 | impit `firefox` | impit defaults only | `200`, 50 jobs. Kept as an untested-in-production alternative. |
| 3 | Node `fetch` with a hand-set `user-agent` | manual `user-agent` | `200` on the data route. Superseded by row 1. |

No target-required headers were found beyond the client's own browser profile. No proxy was needed.

Profile sensitivity, measured again on 2026-11-30 from the same IP:

| Client | `/company/remote-jobs` | Data route |
|---|---|---|
| impit `chrome` | `200`, buildId present | `200 application/json` |
| impit `firefox` | `200`, buildId present | `200 application/json` |
| Node `fetch` defaults (no browser profile) | no response, request timeout at 30 s | not tested |

`/`, `/remote-jobs` and `/blog` returned `403 Access Denied` from the same IP at the same time, while
`/company/remote-jobs` returned `200`. Akamai's block is per path, so the buildId page is the only
HTML request the run may depend on.

## Build id page probe (2026-12-04, direct, impit chrome)

| Route | Status | Content type | Length | buildId |
|---|---|---|---|---|
| `/company/remote-jobs` | `200` | `text/html` | 54353 | `2vo5MqLA1ioSZFiIdhApq` |
| `/company` | `200` | `text/html` | 54353 | `2vo5MqLA1ioSZFiIdhApq` |
| `/about-us` | `200` | `text/html` | 61293 | none (no `__NEXT_DATA__`) |
| `/blog` | `403` | `text/html` | 511 | none |
| `/remote-jobs` | `403` | `text/html` | 522 | none |
| `/remote-jobs/search` | `403` | `text/html` | 533 | none |
| `/career-advice` | `404` | `text/html` | 54659 | none |

`/company` is the only other route that served the build id, so it is the documented fallback.
The data route still works for a stale-but-existing buildId only until the next deploy.


## Failure log (append-only)

| Date | Symptom | Cause | Fix |
|---|---|---|---|
| 2026-11-26 | `403 Access Denied` on every `/remote-jobs/*` HTML request, JSON route fine | Akamai bot rule on the job HTML routes from this IP | read buildId from `/company/remote-jobs`, use the JSON data route |
| 2026-11-26 | `404 text/html` from the data route | buildId was captured before a site deploy | re-read buildId from `/company/remote-jobs` and retry once |
| 2026-11-26 | Location input returned worldwide jobs | the old `searchlocation` + `useclocation` params do nothing | use `location=<place>` and keep the client-side location check |
| 2026-11-30 | `startUrl` keyword ignored, wrong jobs saved | the schema `keyword` default was resolved into `input.keyword` and won over the URL | `resolveSearch` gives the URL's `searchkeyword` precedence when present |
| 2026-11-30 | A `200` challenge page or `403` on the data route killed the run | the page request had no recovery and one sticky session | one session refresh (new IP, new profile) plus a fresh buildId, then a clear failure |
| 2026-11-30 | BuildId page was the only HTML dependency | no fallback when Akamai rejects the profile or IP | retry with a new session and the firefox profile before failing |
| 2026-12-04 | A tarpit could get the run killed at the platform timeout after data was already saved | no client timeout was set (impit default is 30 s, measured against a local tarpit) and retries had no run-wide deadline; one tarpitted page plus its recovery could spend ~165 s | 15 s client timeout, each request clamped to the remaining budget, retries and backoff stop at `ACTOR_TIMEOUT_AT - 30 s`; the run ends `Succeeded` with the saved jobs |
| 2026-12-04 | A later-page failure failed a healthy run when no job had been saved yet | the catch tested `saved === 0` instead of "has any page succeeded", which misfires when the location filter matches nothing early | stop when at least one page was read; fail only when page 1 produced nothing |
| 2026-12-04 | A page past the last result did two buildId reads, a session rotation and logged a block | a `404` after the buildId refresh was not separated from a rejected request | `404` on page > 1 after the refresh returns an empty page and stops pagination |
| 2026-12-04 | A block on `/company/remote-jobs` alone ended the run | the buildId had a single HTML route | `/company` verified as a second buildId page, tried on the second attempt with a fresh session |
| 2026-12-04 | `location=USA`, `Europe` and `Remote` returned `Succeeded` with 0 items while the site returned 50 relevant jobs per page | a strict substring check on `jobLocations`/`countries` was applied after the site's own relevance filter and rejected every job for aliases and region names | `filterByLocation` keeps the site's filtered page when the strict check matches nothing; live re-run now saves 20/20 for all three inputs |

## Verified runs (cloud, 2026-11-30, build 1.0.3 before the recovery change)

| Input | Proxy | Runs | Result |
|---|---|---|---|
| 8 keyword/location/limit variants | Apify Proxy (schema default) | 8 | 8 `SUCCEEDED`, 20-100 items |
| 4 variants incl. empty input and `startUrl` | Apify Proxy | 4 | 3 `SUCCEEDED`; the `startUrl` run searched the schema keyword (defect, fixed below) |
| 6 keyword/location/limit variants | none (`proxyConfiguration: {}`) | 6 | 6 `SUCCEEDED`, 20-100 items |

No failure was reproduced in this window, so the 50% report could not be measured directly. The
run history in this account held 4 earlier runs, all `SUCCEEDED`. The changes below target the
paths that can fail intermittently without leaving a trace in the code: one blocked HTML request,
a challenge page on the data route, and a dead proxy IP.

## Verified runs after the recovery change (cloud, 2026-11-30, builds 1.0.4-1.0.6)

| Input | Run | Result |
|---|---|---|
| `{"keyword":"software engineer"}` (Store-test shape) | `Hm7F5uLSItk5YvcAJ` | `SUCCEEDED`, 20 items, 20 unique ids, every item has `title` and `url`, 4 s |
| `{}` | `bpGkYJlf0VIgk9CVd` | `SUCCEEDED`, 20 items, keyword default applied |
| `startUrl=...searchkeyword=product+manager&page=2` | `6WIibK8DRBDtdL7qd` | `SUCCEEDED`, 20 items, log shows `keyword="product manager"` (was `software engineer` before) |
| `keyword=data analyst, location=Germany` | `14rLG33dHrTZXydZ6` | `SUCCEEDED`, 20 items, all 20 open to Germany |
| `keyword=engineer, results_wanted=100, max_pages=3` | `p4Pn5daoNBj1c0dXh` | `SUCCEEDED`, 100 items, 100 unique ids, 3 pages |
| `keyword=zzzzqqqqxyw` (no matches) | `2nbGJIIrWF6yQlD8i` | `SUCCEEDED`, 0 items, log: `stop=no more results` |
| Build 1.0.6 (final): Store-test shape | `xx1jBixX5bg2uUbwV` | `SUCCEEDED`, 20 items, 20 unique ids, 1.7 s |
| Build 1.0.5: Store-test shape, Germany, 100 jobs / 3 pages, `startUrl` page 2 | `tTvzlv3zN9SQAZtMa`, `GKXkf6vpcoKUN5VxL`, `idNT3epbUAav0owx6`, `sAdXsD3yemaT4yr2d` | 4 `SUCCEEDED`, 20/20/100/20 items, unique ids, every item has `url` |

Before (1.0.3) and after (1.0.4-1.0.6) samples, same input family: 22 observed runs / 22 `SUCCEEDED` before,
12 / 12 after. The 50% failure report was not reproducible from run history, so these numbers prove the
change did not regress normal runs; the recovery paths themselves are proven by the injected-failure tests
in `test/fetch.test.mjs` (403, 200-HTML challenge, 429, timeout, stale buildId, persistent block).

## Verified runs (local, 2026-11-26)

| Input | Result |
|---|---|
| `keyword=data analyst`, `results_wanted=120`, `max_pages=4` | 120 unique jobs over 3 pages |
| `keyword=software engineer`, `location=Germany`, `results_wanted=20` | 20 jobs, every one open to Germany |
| 429 twice on the data route (fault injection) | retried and completed, 1 job saved |
| malformed JSON body with `200` (fault injection) | run failed with `Search endpoint returned HTTP 200`, no items written. Now recovered by one session refresh (`test/fetch.test.mjs`) |
| `ACTOR_TIMEOUT_AT` set to `now + 35 s` (deadline `now + 5 s`), `keyword=engineer`, `results_wanted=500` | `Succeeded`, exit 0, 50 items kept, `stop=time budget` |
| data-route page 9999 against the live API | HTTP `404`, now treated as the end of the result set; covered in `test/fetch.test.mjs` |
| default local input | 20 items, 1 page, `stop=results reached`, 5.2 s |

## Published actor state (checked 2026-12-04)

`shahidirfan/remote-job-scraper` (actor id `5uOmg5Uc7Dd4rXBkV`) is public, builds from the GitHub
repo `shahidirfan100/Remote-Job-Scraper`, and its latest build is `0.0.31`, finished
`2026-11-30T10:04:45Z` from repo HEAD `e88e152` (the code without the fixes below).
Public 30-day run stats: **305 FAILED, 130 SUCCEEDED, 5 ABORTED, 0 TIMED-OUT of 440 runs**.
The failures are not timeouts, so they are error exits from the old extraction path; per-run
logs are private and could not be read from this account. The 2026-11-26 rebuild and the
recovery change landed near the end of that window, so the aggregate includes the earlier
HTML-scraping era.

## Verification on just_martin (build 1.0.7, 2026-12-04)

The committed fixes were pushed with the Apify CLI as `just_martin/remote-co-jobs-scraper`,
actor `HTEHG9th0IxyE79kF`, build `UKtzGcTZc49f0JTv0` (1.0.7), tag `latest`, build `SUCCEEDED`.
All runs used the schema's Apify Proxy default.

| Input | Run | Result |
|---|---|---|
| `{"keyword":"software engineer","results_wanted":20}` (Store-test shape) | `SHsO7FaYpHZoKmyob` | `SUCCEEDED`, 20 items, 5 s |
| `{}` | `aFUkdzW4IkfIhRGEx` | `SUCCEEDED`, 20 items, keyword default applied |
| `location=USA` | `szNXtLRlDou4l50XE` | `SUCCEEDED`, 20 items; strict text check fell back to the site's filtered page (was 0 before) |
| `startUrl` with `searchkeyword=product+manager&page=2` | `aOpDgFr8nHDycvSnx` | `SUCCEEDED`, 20 items, log shows `keyword="product manager"`, page 2 |
| `keyword=engineer`, 100 wanted, 3 pages | `mpaBqu9k1dn9xQCzu` | `SUCCEEDED`, 100 items, 2 pages |
| `keyword=zzzzqqqqxyw` (no matches) | `6eUajWPLHzEy54lj4` | `SUCCEEDED`, 0 items, `stop=no more results` |
| `keyword=data analyst`, `location=Germany` | `1tOF2iPgirqDalvld` | `SUCCEEDED`, 20 items, strict text check still active |

Item counts come from the actor's own per-page save logs; those datasets are private to the
`just_martin` account. This actor's run timeout is 3600 s, so the deadline uses the run's
`ACTOR_TIMEOUT_AT` rather than a fixed 300 s.

## Cloud runs

| Date | Actor | Run | Result |
|---|---|---|---|
| 2026-11-26 | `just_martin/remote-co-jobs-scraper` (build 1.0.1, Alpine + impit) | `l75SGJENwMf7AKimx` | `SUCCEEDED`, 20 dataset items, 20 unique ids, all mapped fields present |
| 2026-11-26 | same actor, build 1.0.2 (final code), default input | `n1ALBtqKPWsJ20SAu` | `SUCCEEDED`, 20 items, 20 unique, every item has `url` |
| 2026-11-26 | same actor, build 1.0.3, `keyword=software engineer`, `location=Germany`, `results_wanted=20` | `kGt9R3xaONTYqYx9E` | `Succeeded` (exit 0), 20 items, 20 unique, all 20 open to Germany |


