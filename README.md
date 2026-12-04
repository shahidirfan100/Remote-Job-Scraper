## What does Remote.co Jobs Scraper do?

Collect remote job listings from Remote.co by keyword and optional location. Each run returns cleaned job records with compensation, schedule, location, seniority and application links, ready for spreadsheets, dashboards or your own database.

## Why use Remote.co Jobs Scraper?

- Clean output. Empty and null values are removed, so downstream tools do not have to filter blank columns.
- No duplicates. Listings are deduplicated by job id across pages.
- Location aware. Narrow a search to a country or city and get roles that are open there.
- Broad coverage. Pull up to 50 listings per page, across as many pages as you allow.
- Predictable cost. Cap the number of jobs and pages per run.

## What data can you extract?

| Field | Type | Description |
|---|---|---|
| `id` | String | Unique listing identifier |
| `title` | String | Job title |
| `company` | String | Employer name, when the listing includes it |
| `location` | String | Location summary as shown on the listing |
| `job_locations` | Array | Detailed job location values |
| `candidate_locations` | Array | Locations a candidate may be based in |
| `countries` | Array | Countries attached to the role |
| `states` | Array | States or regions |
| `cities` | Array | Cities |
| `remote_type` | String | Remote setup, for example Hybrid Remote Work |
| `remote_options` | Array | Remote setup values |
| `job_type` | String | Schedule summary, for example Full-Time |
| `job_schedules` | Array | Schedule values |
| `employment_type` | String | Employment classification |
| `job_types` | Array | Employment classification values |
| `salary` | String | Compensation text as shown on the listing |
| `salary_min` | Number | Structured minimum pay, when the listing provides one |
| `salary_max` | Number | Structured maximum pay, when the listing provides one |
| `salary_unit` | String | Pay period |
| `salary_currency` | String | Pay currency |
| `date_posted` | String | Publish timestamp |
| `created_on` | String | Listing creation timestamp |
| `expire_on` | String | Listing expiry timestamp |
| `career_level` | Array | Seniority labels |
| `education_levels` | Array | Education requirements |
| `travel_required` | String | Travel expectation |
| `apply_status` | String | Application status flag |
| `apply_url` | String | Where to apply |
| `url` | String | Listing page |
| `score` | Number | Relevance score for the search |
| `_source` | String | Always `remote.co` |
| `search_keyword` | String | Keyword used for the run |
| `search_location` | String | Location used for the run |

Boolean flags such as `is_featured`, `is_telecommute` and `is_flexible_schedule` are included when the listing provides them.

## How to use Remote.co Jobs Scraper

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `keyword` | String | No | `software engineer` | Job title or skill to search for |
| `location` | String | No | none | Country or city filter. Leave empty for worldwide results |
| `results_wanted` | Integer | No | `20` | Maximum number of jobs to save |
| `max_pages` | Integer | No | `10` | Maximum number of result pages to read |
| `startUrl` | String | No | none | A Remote.co search URL. Its keyword and page win over the `keyword` field when the URL contains one |
| `proxyConfiguration` | Object | No | Apify Proxy on | Proxy settings for the run. Set `useApifyProxy` to `false`, or clear the field, to run without a proxy |

### Basic search

```json
{
  "keyword": "software engineer",
  "results_wanted": 20
}
```

### Search in one country

```json
{
  "keyword": "data analyst",
  "location": "Germany",
  "results_wanted": 50,
  "max_pages": 5
}
```

### Continue from a prepared search URL

```json
{
  "startUrl": "https://remote.co/remote-jobs/search?searchkeyword=marketing+manager&page=2",
  "results_wanted": 30,
  "max_pages": 4
}
```

The URL's `searchkeyword` and `page` are used as given. The `keyword` field is ignored for this run, so a keyword left in the Console form does not change the search.

## Sample output

```json
{
  "id": "e326556b-ac69-4636-9faa-bc9472c48b21",
  "title": "Senior Consultant, Software Engineer - Platform Engineering",
  "location": "Columbus, OH, Des Moines, IA, Scottsdale, AZ",
  "job_locations": ["Columbus, OH, Des Moines, IA, Scottsdale, AZ"],
  "candidate_locations": ["Columbus, OH, Des Moines, IA, Scottsdale, AZ"],
  "countries": ["United States"],
  "states": ["OH", "IA", "AZ"],
  "cities": ["Columbus", "Des Moines", "Scottsdale"],
  "remote_type": "Hybrid Remote Work",
  "job_type": "Alternative Schedule, Full-Time",
  "employment_type": "Employee",
  "salary": "149,000.00 - 262,000.00 USD Annually",
  "date_posted": "2026-11-25T21:26:08Z",
  "career_level": ["Experienced"],
  "education_levels": ["Bachelor's/Undergraduate Degree"],
  "apply_status": "None",
  "score": 326.15253,
  "url": "https://remote.co/remote-jobs/senior-consultant-software-engineer-platform-engineering-e326556b-ac69-4636-9faa-bc9472c48b21",
  "apply_url": "https://remote.co/remote-jobs/senior-consultant-software-engineer-platform-engineering-e326556b-ac69-4636-9faa-bc9472c48b21",
  "_source": "remote.co",
  "search_keyword": "software engineer"
}
```

## Tips for best results

- Start with `results_wanted: 20` to check that the keyword returns the roles you expect, then raise it.
- A specific location returns fewer, more relevant jobs. Location is a relevance filter, so read `candidate_locations` and `countries` when you need a strict match.
- `max_pages` limits how far the run reads. 50 jobs per page are available.
- The same job can appear on several pages. Duplicates are removed inside a run.
- When both `startUrl` and `keyword` are set, a URL that carries a `searchkeyword` decides the search; otherwise `keyword` does.

## Proxy configuration

Apify Proxy is on by default. Set `useApifyProxy` to `false`, or clear the field, to run over your own connection. A blocked or rate-limited request is retried once from a fresh session before the run gives up on that page.

## Integrations

Send the dataset to Google Sheets, Airtable, Slack, Make, Zapier or a webhook from the Apify Console. Export as JSON, CSV, Excel or XML from the dataset tab.

## Frequently asked questions

### Why is `company` missing on some jobs?

Remote.co does not expose an employer name for every listing. When the field is absent, the listing itself did not provide one.

### Why are `salary_min` and `salary_max` often missing?

Many listings publish pay as text only. The structured numbers appear when the listing includes a pay range.

### How many jobs can one run return?

Up to 50 jobs per page and as many pages as `max_pages` allows, limited by `results_wanted`.

### Does the location filter match every job exactly?

No. It selects roles that are open to that location, which can include global roles. Use `countries` and `candidate_locations` to filter further. If the listing text never contains the place you entered, such as `USA` or `Europe`, the jobs returned by Remote.co's own filter are kept instead of dropping the page.

### What happens when there are no more results?

The run stops at the first empty page and reports the stop reason in the final log line.

### What happens when Remote.co rejects a request?

The actor retries with a fresh session, a new proxy IP when a proxy is configured, and a fresh site build id. If the first page still fails, the run fails with the HTTP status in the message. If a later page fails, the jobs already saved are kept and the log names the page that stopped the run. The run also stops before the platform timeout and keeps everything it has collected.

## Support

Open an issue from the actor page in Apify Console.

## Legal notice

This actor is intended for legitimate data collection and market research. Users are responsible for complying with applicable laws and the terms of the website they collect from.
