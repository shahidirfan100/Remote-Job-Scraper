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
| Query params | `searchkeyword`, `location` (only when the location input is set), `page` (1-based) |
| Page size | fixed at 50 (`resultPerPage`) |
| Required headers | none beyond a normal browser profile; impit's chrome profile is enough |
| Stale buildId | data route returns `404 text/html`, so buildId is re-read and the request retried once |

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


## Failure log (append-only)

| Date | Symptom | Cause | Fix |
|---|---|---|---|
| 2026-11-26 | `403 Access Denied` on every `/remote-jobs/*` HTML request, JSON route fine | Akamai bot rule on the job HTML routes from this IP | read buildId from `/company/remote-jobs`, use the JSON data route |
| 2026-11-26 | `404 text/html` from the data route | buildId was captured before a site deploy | re-read buildId from `/company/remote-jobs` and retry once |
| 2026-11-26 | Location input returned worldwide jobs | the old `searchlocation` + `useclocation` params do nothing | use `location=<place>` and keep the client-side location check |

## Verified runs (local, 2026-11-26)

| Input | Result |
|---|---|
| `keyword=data analyst`, `results_wanted=120`, `max_pages=4` | 120 unique jobs over 3 pages |
| `keyword=software engineer`, `location=Germany`, `results_wanted=20` | 20 jobs, every one open to Germany |
| 429 twice on the data route (fault injection) | retried and completed, 1 job saved |
| malformed JSON body with `200` (fault injection) | run failed with `Search endpoint returned HTTP 200`, no items written |

## Cloud runs

| Date | Actor | Run | Result |
|---|---|---|---|
| 2026-11-26 | `just_martin/remote-co-jobs-scraper` (build 1.0.1, Alpine + impit) | `l75SGJENwMf7AKimx` | `SUCCEEDED`, 20 dataset items, 20 unique ids, all mapped fields present |
| 2026-11-26 | same actor, build 1.0.2 (final code), default input | `n1ALBtqKPWsJ20SAu` | `SUCCEEDED`, 20 items, 20 unique, every item has `url` |
| 2026-11-26 | same actor, build 1.0.3, `keyword=software engineer`, `location=Germany`, `results_wanted=20` | `kGt9R3xaONTYqYx9E` | `Succeeded` (exit 0), 20 items, 20 unique, all 20 open to Germany |


