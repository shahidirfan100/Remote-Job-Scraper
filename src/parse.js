export const BASE_URL = 'https://remote.co';
export const BUILD_ID_URL = `${BASE_URL}/company/remote-jobs`;
// Verified 2026-12-04: serves the same Next.js build id, so a block on the primary path is survivable.
export const BUILD_ID_FALLBACK_URL = `${BASE_URL}/company`;

export const hasValue = (value) => {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim() !== '';
    if (Array.isArray(value)) return value.length > 0;
    return true;
};

export const cleanRecord = (value) => {
    if (value === null || value === undefined) return undefined;

    if (Array.isArray(value)) {
        const cleanedArray = value
            .map((entry) => cleanRecord(entry))
            .filter((entry) => entry !== undefined);
        return cleanedArray.length > 0 ? cleanedArray : undefined;
    }

    if (typeof value === 'object') {
        const entries = Object.entries(value)
            .map(([key, entry]) => [key, cleanRecord(entry)])
            .filter(([, entry]) => entry !== undefined);
        return entries.length > 0 ? Object.fromEntries(entries) : undefined;
    }

    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed !== '' ? trimmed : undefined;
    }

    return value;
};

export const toNumberOrNull = (value) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return parsed;
};

export const toArray = (value) => (Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && v !== '') : []);

export const toCsv = (value) => {
    const arr = toArray(value);
    return arr.length > 0 ? arr.join(', ') : null;
};

export const normalizeUrl = (url) => {
    if (!url) return null;
    try {
        const normalized = new URL(url);
        normalized.hash = '';
        normalized.searchParams.delete('utm_source');
        normalized.searchParams.delete('utm_medium');
        normalized.searchParams.delete('utm_campaign');
        return normalized.href;
    } catch {
        return url;
    }
};

export const extractBuildId = (html) => {
    const marker = '<script id="__NEXT_DATA__" type="application/json">';
    const start = html.indexOf(marker);
    if (start < 0) return null;
    const from = start + marker.length;
    const end = html.indexOf('</script>', from);
    if (end < 0) return null;
    try {
        return JSON.parse(html.slice(from, end))?.buildId ?? null;
    } catch {
        return html.match(/"buildId"\s*:\s*"([^"]+)"/)?.[1] ?? null;
    }
};

export const buildPageUrl = (buildId, { keyword, location, page }) => {
    const url = new URL(`${BASE_URL}/_next/data/${buildId}/remote-jobs/search.json`);
    if (keyword) url.searchParams.set('searchkeyword', keyword);
    if (location) url.searchParams.set('location', location);
    url.searchParams.set('page', String(page));
    return url.href;
};

export const locationMatches = (job, locationNeedle) => {
    if (!locationNeedle) return true;
    const haystack = [
        ...toArray(job?.jobLocations),
        ...toArray(job?.allowedCandidateLocation),
        ...toArray(job?.countries),
        ...toArray(job?.states),
        ...toArray(job?.cities),
        typeof job?.locations === 'string' ? job.locations : null,
    ]
        .join(' | ')
        .toLowerCase();
    return haystack.includes(locationNeedle.toLowerCase());
};

// Remote.co's own location filter is authoritative. The text check only refines it, so a query
// like "USA" or "Europe" must not empty a page the site already filtered for that location.
export const filterByLocation = (jobs, location) => {
    if (!location) return jobs;
    const matched = jobs.filter((job) => locationMatches(job, location));
    return matched.length > 0 ? matched : jobs;
};

export const mapJob = (job, keyword, location) => {
    const jobUrl = normalizeUrl(job?.slug ? `${BASE_URL}/remote-jobs/${job.slug}` : null);
    const applyUrl = normalizeUrl(job?.applyUrl || jobUrl);

    return cleanRecord({
        id: job?.id ?? null,
        title: job?.title ?? null,
        company: typeof job?.company === 'string' ? job.company : job?.company?.name ?? null,
        location: toCsv(job?.jobLocations),
        job_locations: toArray(job?.jobLocations),
        candidate_locations: toArray(job?.allowedCandidateLocation),
        countries: toArray(job?.countries),
        states: toArray(job?.states),
        cities: toArray(job?.cities),
        remote_type: toCsv(job?.remoteOptions),
        remote_options: toArray(job?.remoteOptions),
        job_type: toCsv(job?.jobSchedules),
        job_schedules: toArray(job?.jobSchedules),
        employment_type: toCsv(job?.jobTypes),
        job_types: toArray(job?.jobTypes),
        salary: job?.salaryRange ?? null,
        salary_min: toNumberOrNull(job?.salaryMin),
        salary_max: toNumberOrNull(job?.salaryMax),
        salary_unit: job?.salaryUnit ?? null,
        salary_currency: job?.salaryCurrency ?? null,
        date_posted: job?.postedDate ?? null,
        created_on: job?.createdOn ?? null,
        expire_on: job?.expireOn ?? null,
        career_level: toArray(job?.careerLevel),
        education_levels: toArray(job?.educationLevels),
        travel_required: job?.travelRequired ?? null,
        is_flexible_schedule: Boolean(job?.isFlexibleSchedule),
        is_telecommute: Boolean(job?.isTelecommute),
        is_freelancing_contract: Boolean(job?.isFreelancingContract),
        is_featured: Boolean(job?.featured),
        is_hosted: Boolean(job?.hosted),
        is_free_job: Boolean(job?.isFreeJob),
        eligible_for_expert_apply: Boolean(job?.eligibleForExpertApply),
        apply_status: job?.applyJobStatus ?? null,
        score: Number.isFinite(Number(job?.score)) ? Number(job.score) : null,
        match_id: job?.matchID ?? null,
        region_ids: toArray(job?.regionID),
        postal_code: job?.postalCode ?? null,
        coordinates: job?.coordinates ?? null,
        url: jobUrl,
        apply_url: applyUrl,
        _source: 'remote.co',
        search_keyword: keyword || null,
        search_location: location || null,
    });
};

export const createDedupeKey = (job, mapped) => {
    if (hasValue(job?.id)) return `id:${String(job.id).trim().toLowerCase()}`;
    if (hasValue(mapped?.url)) return `url:${String(mapped.url).trim().toLowerCase()}`;

    const composite = [mapped?.title, mapped?.company, mapped?.date_posted, mapped?.location]
        .filter(hasValue)
        .map((value) => String(value).trim().toLowerCase())
        .join('|');
    return composite || null;
};

export const parseStartUrl = (startUrl) => {
    if (!hasValue(startUrl)) return { keyword: '', page: 1 };
    try {
        const parsed = new URL(startUrl);
        return {
            keyword: (parsed.searchParams.get('searchkeyword') || '').trim(),
            page: Math.max(1, Number(parsed.searchParams.get('page')) || 1),
        };
    } catch {
        return { keyword: '', page: 1 };
    }
};

// A supplied startUrl is explicit URL mode: input.keyword may be the schema default.
export const resolveSearch = (input) => {
    const start = parseStartUrl(input?.startUrl);
    return {
        keyword: start.keyword || String(input?.keyword ?? '').trim(),
        page: start.page,
    };
};
