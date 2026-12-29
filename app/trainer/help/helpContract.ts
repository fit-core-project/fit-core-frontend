/**
 * DTOs of /api/trainer/help/** and the runtime guards that read them. Guards copy only the fields the screen
 * may show. A guide that cannot be cited or opened is withheld; a member answer that contradicts itself is
 * refused as a whole, because a wrong number looks exactly like a right one.
 */
import { addDays } from "@/app/coaching/coachingLogic"
import { ContractError } from "../contract"
import { HELP_PATH, type InsightTopic, screenName } from "./helpRoutes"

export type { InsightTopic } from "./helpRoutes"

export interface Guide {
    id: string
    title: string
    version: string
    path: string
    conditions: string
    steps: string[]
    limitations: string
    /** Always HELP_PATH#guideAnchor(id): the place on this page that shows the same text. */
    source: string
}

export interface GuideList {
    guides: Guide[]
    /** Documents the server sent that this screen will not show. */
    withheld: number
}

interface InsightBase {
    from: string
    to: string
    source: string
    evidenceDays: number
    /** Sorted, without repeats. */
    dates: string[]
}

export type Insight =
    | (InsightBase & { topic: InsightTopic; available: false; reason: string | null })
    | (InsightBase & { topic: "WORKOUT_DATES"; available: true })
    | (InsightBase & { topic: "PT_NEXT_WEEK"; available: true; confirmed: number; pending: number })
    /** Negative when more was eaten than spent. */
    | (InsightBase & { topic: "ENERGY_DEFICIT"; available: true; deficitKcal: number })

const MAX_RESULTS = 3
/** The id becomes a DOM id and a URL fragment. */
const GUIDE_ID = /^[A-Za-z0-9_-]{1,80}$/

export const guideAnchor = (id: string): string => `guide-${id}`

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== ""
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0

function record(value: unknown, field: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(field)
    return value as Record<string, unknown>
}

function parseGuide(value: unknown): Guide | null {
    if (typeof value !== "object" || value === null) return null
    const { id, title, role, version, path, conditions, steps, limitations, source } = value as Record<string, unknown>
    if (role !== "TRAINER" || !isText(id) || !GUIDE_ID.test(id)) return null
    if (!isText(title) || !isText(version) || !isText(conditions) || !isText(limitations)) return null
    if (!Array.isArray(steps) || steps.length === 0 || !steps.every(isText)) return null
    if (!isText(path) || screenName(path) === null || source !== `${HELP_PATH}#${guideAnchor(id)}`) return null
    return { id, title, version, path, conditions, steps: [...steps], limitations, source }
}

export function parseGuides(data: unknown): GuideList {
    if (!Array.isArray(data)) throw new ContractError("guides")
    const valid = data.map(parseGuide).filter((guide): guide is Guide => guide !== null)
    // Two documents under one anchor: a citation could point at either, so neither is shown.
    const guides = valid.filter((guide) => valid.filter((other) => other.id === guide.id).length === 1)
    return { guides, withheld: data.length - guides.length }
}

export function parseSearch(data: unknown): Guide[] {
    return parseGuides(record(data, "search").results).guides.slice(0, MAX_RESULTS)
}

/** Every field is compared: an answer must quote the very text this page shows under its anchor. */
export const sameGuide = (a: Guide, b: Guide): boolean => JSON.stringify(a) === JSON.stringify(b)

function isDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const date = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** The period a topic covers on a given day in Korea. Weeks start on Monday. */
function topicRange(topic: InsightTopic, today: string): { from: string; to: string } {
    const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7))
    switch (topic) {
        case "WORKOUT_DATES":
            return { from: `${today.slice(0, 8)}01`, to: today }
        case "PT_NEXT_WEEK":
            return { from: addDays(monday, 7), to: addDays(monday, 13) }
        case "ENERGY_DEFICIT":
            return { from: monday, to: today }
    }
}

export const rangeDays = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1

/**
 * `today` is the date in Korea. Within its month or week, an answer may reach a day less or more. Another month or week
 * is accepted only for a day in `alsoToday`: the dates it can also be right now, just before or after midnight.
 */
export function parseInsight(data: unknown, topic: InsightTopic, today: string, alsoToday: readonly string[] = []): Insight {
    const d = record(data, "insight")
    const { from, to, source, evidenceDays } = d
    // The heading on screen says "this month" or "next week", so an answer about another period must not appear under it.
    if (d.topic !== topic) throw new ContractError("topic")
    if (!isDate(from) || !isDate(to)) throw new ContractError("range")
    const asked = topicRange(topic, today)
    const current = [-1, 0, 1].some((shift) => {
        const day = addDays(today, shift)
        const expected = topicRange(topic, day)
        return expected.from === from && expected.to === to && (from === asked.from || alsoToday.includes(day))
    })
    if (!current) throw new ContractError("range")
    if (!isText(source)) throw new ContractError("source")
    if (!Array.isArray(d.dates) || !d.dates.every((date) => isDate(date) && date >= from && date <= to)) throw new ContractError("dates")
    // Distinct days in every topic. For appointments it is checked below, together with the counts.
    if (!isCount(evidenceDays) || (topic !== "PT_NEXT_WEEK" && evidenceDays > rangeDays(from, to))) throw new ContractError("evidenceDays")
    const dates = [...new Set(d.dates as string[])].sort()
    const base = { from, to, source: source.trim(), evidenceDays, dates }

    if (d.available === false) {
        // "Unavailable" with an amount is a contradiction. Neither half of it can be trusted.
        if ([d.confirmed, d.pending, d.deficitKcal].some((amount) => amount != null)) throw new ContractError("available")
        return { ...base, topic, available: false, reason: isText(d.reason) ? d.reason.trim() : null }
    }
    if (d.available !== true) throw new ContractError("available")

    switch (topic) {
        case "WORKOUT_DATES":
            if (dates.length !== evidenceDays) throw new ContractError("evidenceDays")
            return { ...base, topic, available: true }
        case "PT_NEXT_WEEK":
            if (!isCount(d.confirmed)) throw new ContractError("confirmed")
            if (!isCount(d.pending)) throw new ContractError("pending")
            // Days that have a lesson of either kind: never more than lessons, and as many as the dates, if those came.
            if (evidenceDays > d.confirmed + d.pending || (dates.length > 0 && dates.length !== evidenceDays)) throw new ContractError("evidenceDays")
            return { ...base, topic, available: true, confirmed: d.confirmed, pending: d.pending }
        case "ENERGY_DEFICIT":
            if (typeof d.deficitKcal !== "number" || !Number.isFinite(d.deficitKcal)) throw new ContractError("deficitKcal")
            if (evidenceDays === 0 || (dates.length > 0 && dates.length !== evidenceDays)) throw new ContractError("evidenceDays")
            return { ...base, topic, available: true, deficitKcal: d.deficitKcal }
    }
}

/* ---------- POST /api/trainer/help/ask, coach assistant contract v3: v2 with optional parts and history ---------- */

export const COACH_TOPICS = [
    "GUIDE",
    "UNKNOWN",
    "PT_BALANCE",
    "PT_UNSCHEDULED",
    "INACTIVE",
    "LOW_ATTENDANCE",
    "ROSTER_PLATEAU",
    "AGENDA",
    "ATTENDANCE",
    "WORKOUT_DATES",
    "BENCH_TREND",
    "PLATEAU",
    "CALORIE_DEFICIT",
    "PROTEIN_GOAL",
    "BODY_TREND",
] as const
export type CoachTopic = (typeof COACH_TOPICS)[number]

export const COACH_PERIODS = [
    "TODAY", "THIS_WEEK", "NEXT_WEEK", "THIS_MONTH", "LAST_MONTH", "LAST_14_DAYS", "LAST_3_MONTHS",
    "THIS_WEEK_MON",
    "THIS_WEEK_TUE",
    "THIS_WEEK_WED",
    "THIS_WEEK_THU",
    "THIS_WEEK_FRI",
    "THIS_WEEK_SAT",
    "THIS_WEEK_SUN",
    "NEXT_WEEK_MON",
    "NEXT_WEEK_TUE",
    "NEXT_WEEK_WED",
    "NEXT_WEEK_THU",
    "NEXT_WEEK_FRI",
    "NEXT_WEEK_SAT",
    "NEXT_WEEK_SUN",
] as const
export type CoachPeriod = (typeof COACH_PERIODS)[number]

const COACH_MODES = ["LOCAL", "AI", "GUIDE", "CLARIFY"] as const
export type CoachMode = (typeof COACH_MODES)[number]

/** All that a follow-up carries over from an answer. Never any text. */
export interface CoachContext {
    topic: CoachTopic
    period: CoachPeriod
}
/** How many of them the server takes as history. The last one is the context itself. */
export const MAX_HISTORY = 3

/** The answer to one thing that was asked. It has no parts of its own. */
export interface CoachPart {
    text: string
    topic: CoachTopic
    /** null: the server named none that this screen knows, so none is shown and none is sent back. */
    period: CoachPeriod | null
    mode: CoachMode
    sources: { title: string; path: string }[]
    rows: { label: string; value: string }[]
    suggestions: string[]
}

export interface CoachAnswer extends CoachPart {
    /** Each thing that was asked, with its own topic and period. Never empty, and absent from a server that sends none. */
    parts?: CoachPart[]
}

/** The server accepts 1 to 300 characters. */
export const MAX_QUESTION_LENGTH = 300
const MAX_SUGGESTIONS = 4

const known = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined => allowed.find((item) => item === value)

/**
 * The two texts of every entry. A value without its label could be read as another one, so that refuses the answer. The
 * second text may be empty: a value the server does not have, or a source without a screen.
 */
function textPairs(value: unknown, field: string, first: string, second: string): [string, string][] {
    if (value == null) return []
    if (!Array.isArray(value)) throw new ContractError(field)
    return value.map((item) => {
        const entry = record(item, field)
        const [a, b] = [entry[first], entry[second]]
        if (!isText(a) || typeof b !== "string") throw new ContractError(field)
        return [a.trim(), b.trim()]
    })
}

function parsePart(data: unknown): CoachPart {
    const d = record(data, "answer")
    const topic = known(d.topic, COACH_TOPICS)
    const mode = known(d.mode, COACH_MODES)
    if (!isText(d.answer)) throw new ContractError("answer")
    if (!topic) throw new ContractError("topic")
    if (!mode) throw new ContractError("mode")
    const suggestions = Array.isArray(d.suggestions) ? d.suggestions.filter(isText).map((text) => text.trim()) : []
    return {
        text: d.answer.trim(),
        topic,
        period: known(d.period, COACH_PERIODS) ?? null,
        mode,
        sources: textPairs(d.sources, "sources", "title", "path").map(([title, path]) => ({ title, path })),
        rows: textPairs(d.rows, "rows", "label", "value").map(([label, value]) => ({ label, value })),
        suggestions: [...new Set(suggestions)].filter((text) => text.length <= MAX_QUESTION_LENGTH).slice(0, MAX_SUGGESTIONS),
    }
}

/** One part that cannot be read refuses the whole answer: without it, the rest would look complete. */
export function parseCoachAnswer(data: unknown): CoachAnswer {
    const answer = parsePart(data)
    const { parts } = record(data, "answer")
    if (parts == null) return answer
    if (!Array.isArray(parts) || parts.length > 3) throw new ContractError("parts")
    return parts.length === 0 ? answer : { ...answer, parts: parts.map((part) => parsePart(part)) }
}

/**
 * Several things at once: in parts, or as one paragraph for each with an empty line between them. Sources and rows are those
 * of all of them, but topic and period only of the last: what they say about this answer is not true for the rest of it.
 */
export const isCompound = ({ text, parts }: Pick<CoachAnswer, "text" | "parts">): boolean => (parts?.length ?? 0) > 1 || /\n\s*\n/.test(text)

/**
 * What the next question can follow up on: the last thing that was answered. A question that has to be asked more clearly, or
 * one about nothing that this assistant looks up, leaves nothing.
 */
export function contextOf(answer: CoachAnswer): CoachContext | null {
    const contexts = (answer.parts ?? [answer]).flatMap(({ mode, topic, period }) => (mode === "CLARIFY" || topic === "UNKNOWN" || period === null ? [] : { topic, period }))
    return contexts.at(-1) ?? null
}
