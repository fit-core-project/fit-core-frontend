import type { GrantAccess } from "@/lib/api/staff/delegationAccessApi"
import { formatDay } from "@/lib/api/staff/staffHttp"
import type { Dictionary, Purpose, WeeklyReport } from "./researchApi"

/** Wording and rules for the research screen. No React and no requests. */

export const PURPOSE_LABEL: Record<Purpose, string> = { TRAINING: "운동", NUTRITION: "식단", RECOMMENDATION: "추천" }

/** What the research screen may do for this login. Only the server's own yes opens it. */
export type ResearchStep = "open" | "code" | "none"

export function researchStep({ research, grants, verified }: GrantAccess): ResearchStep {
    if (research) return "open"
    return grants.includes("RESEARCHER") && !verified ? "code" : "none"
}

const UNIT_LABEL: Record<string, string> = { days: "일", sets: "세트" }

/** A unit this build has no word for is shown as the dictionary writes it. */
const withUnit = (text: string, unit: string): string => (UNIT_LABEL[unit] ? `${text}${UNIT_LABEL[unit]}` : `${text} ${unit}`)

const NUMBER = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 })

export const formatMean = (mean: number, unit: string): string => withUnit(NUMBER.format(mean), unit)

export const formatRange = ({ min, max, roundingStep, unit }: Dictionary["metrics"][number]): string =>
    `${NUMBER.format(min)}부터 ${withUnit(NUMBER.format(max), unit)}까지, ${NUMBER.format(roundingStep)} 단위로 반올림`

/** The count is rounded down, so it is never an exact number of people. */
export const formatContributors = (contributors: number): string => `${contributors}명 이상`

/** "2027년 1월 4일 ~ 1월 10일", with the second year only when it differs. */
export function formatWeek({ weekStart, weekEnd }: Pick<WeeklyReport, "weekStart" | "weekEnd">): string {
    const end = formatDay(weekEnd)
    return `${formatDay(weekStart)} ~ ${weekStart.slice(0, 4) === weekEnd.slice(0, 4) ? end.replace(/^\d+년 /, "") : end}`
}

export interface ReportWeek {
    weekStart: string
    weekEnd: string
    reports: WeeklyReport[]
}

/** Newest week first, whatever order they came in. */
export function groupByWeek(reports: readonly WeeklyReport[], purpose: Purpose | null): ReportWeek[] {
    const weeks = new Map<string, ReportWeek>()
    for (const report of reports) {
        if (purpose && report.purpose !== purpose) continue
        const { weekStart, weekEnd } = report
        const week = weeks.get(weekStart) ?? { weekStart, weekEnd, reports: [] }
        week.reports.push(report)
        weeks.set(weekStart, week)
    }
    return [...weeks.values()].sort((a, b) => b.weekStart.localeCompare(a.weekStart))
}

/** The browser cannot read the name the server suggests, so it is chosen here. */
export function csvName(purpose: Purpose | null, now: Date): string {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(now)
    return `fitcore-research-${purpose ? purpose.toLowerCase() : "all"}-${day}.csv`
}
