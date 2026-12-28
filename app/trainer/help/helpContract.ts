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
