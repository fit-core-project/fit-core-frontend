import {
    createStaffCall,
    malformed,
    readCount,
    readDay,
    readFlag,
    readId,
    readList,
    readOneOf,
    readRecord,
    readRequiredText,
    readText,
    type StaffApiOptions,
} from "@/lib/api/staff/staffHttp"

/**
 * Research data contract (data.md), section 2: weekly averages over consenting members, and what the fields mean. There is
 * no call for one member, a custom period or raw records, and none may be added here.
 */

export const PURPOSES = ["TRAINING", "NUTRITION", "RECOMMENDATION"] as const
export type Purpose = (typeof PURPOSES)[number]

/** The smallest group that may be shown, whatever the server says its own limit is. */
export const MIN_GROUP = 10

export interface ReportMetric {
    metric: string
    unit: string
    /** Null when it cannot be shown safely. The reason is not given on purpose, and it is not zero. */
    value: { contributors: number; mean: number } | null
}

export interface WeeklyReport {
    purpose: Purpose
    weekStart: string
    weekEnd: string
    noticeVersion: string
    dictionaryVersion: string
    metrics: ReportMetric[]
}

export interface ReportList {
    minContributors: number
    reports: WeeklyReport[]
}

export interface DictionaryMetric {
    metric: string
    purpose: Purpose
    unit: string
    min: number
    max: number
    roundingStep: number
    description: string | null
}

export interface Dictionary {
    version: string
    minContributors: number
    contributorRounding: number
    usage: string
    limitations: string[]
    fields: { name: string; type: string; description: string | null }[]
    metrics: DictionaryMetric[]
}

const readNumber = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : malformed())

/** Dots are allowed here and not in ids: a version is "2026-12-29.1". */
const readVersion = (value: unknown): string => (typeof value === "string" && /^[A-Za-z0-9._-]{1,40}$/.test(value) ? value : malformed())

const parseMetric =
    (floor: number) =>
    (value: unknown): ReportMetric => {
        const raw = readRecord(value)
        const base = { metric: readId(raw.metric), unit: readRequiredText(raw.unit) }
        if (readFlag(raw.suppressed)) return { ...base, value: null }
        const contributors = readCount(raw.contributors)
        const mean = readNumber(raw.mean)
        // A group below the limit is never shown, even if the server forgot to hide it.
        return { ...base, value: contributors >= floor ? { contributors, mean } : null }
    }

const parseReports = (value: unknown): ReportList => {
    const raw = readRecord(value)
    const minContributors = Math.max(MIN_GROUP, readCount(raw.minContributors))
    return {
        minContributors,
        reports: readList(raw.reports, (item) => {
            const report = readRecord(item)
            return {
                purpose: readOneOf(report.purpose, PURPOSES),
                weekStart: readDay(report.weekStart),
                weekEnd: readDay(report.weekEnd),
                noticeVersion: readVersion(report.noticeVersion),
                dictionaryVersion: readVersion(report.dictionaryVersion),
                metrics: readList(report.metrics, parseMetric(minContributors)),
            }
        }),
    }
}

const parseDictionary = (value: unknown): Dictionary => {
    const raw = readRecord(value)
    return {
        version: readVersion(raw.version),
        minContributors: Math.max(MIN_GROUP, readCount(raw.minContributors)),
        contributorRounding: readCount(raw.contributorRounding),
        usage: readRequiredText(raw.usage),
        limitations: readList(raw.limitations, readRequiredText),
        fields: readList(raw.fields, (item) => {
            const field = readRecord(item)
            return { name: readId(field.name), type: readRequiredText(field.type), description: readText(field.description) }
        }),
        metrics: readList(raw.metrics, (item) => {
            const metric = readRecord(item)
            return {
                metric: readId(metric.metric),
                purpose: readOneOf(metric.purpose, PURPOSES),
                unit: readRequiredText(metric.unit),
                min: readNumber(metric.min),
                max: readNumber(metric.max),
                roundingStep: readNumber(metric.roundingStep),
                description: readText(metric.description),
            }
        }),
    }
}

export const CSV_HEADER = "purpose,week_start,week_end,metric,unit,suppressed,contributors,mean,notice_version,dictionary_version"

/** Only the promised columns are saved: an error page or a wider table must not end up on somebody's computer. */
async function parseCsv(value: unknown): Promise<Blob> {
    if (!(value instanceof Blob)) malformed()
    const [header] = (await value.text()).replace(/^\uFEFF/, "").split(/\r?\n/, 1)
    return header === CSV_HEADER ? value : malformed()
}

export function createResearchApi(options: StaffApiOptions) {
    const call = createStaffCall(options)
    const { http } = options
    return {
        /** Every purpose, newest week first. */
        getReports: (signal?: AbortSignal): Promise<ReportList> => call(() => http.get("/api/v1/research/reports", { signal }), parseReports),
        getDictionary: (signal?: AbortSignal): Promise<Dictionary> => call(() => http.get("/api/v1/research/dictionary", { signal }), parseDictionary),
        /** The same stored rows as getReports. A plain link would not carry the login. */
        exportCsv: (purpose: Purpose | null): Promise<Blob> =>
            call(() => http.get("/api/v1/research/reports/export", { responseType: "blob", ...(purpose ? { params: { purpose } } : {}) }), parseCsv),
    }
}
