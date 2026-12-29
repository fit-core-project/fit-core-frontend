import { isTrainerEnabled } from "../flag"

export const HELP_PATH = "/trainer/help"
/** `/trainer/help?linkId=…` opens the assistant for one member, once the confirmed list has that link. */
export const LINK_PARAM = "linkId"
const PT_PATH = "/pt-calendar"

export const INSIGHT_TOPICS = ["WORKOUT_DATES", "PT_NEXT_WEEK", "ENERGY_DEFICIT"] as const
export type InsightTopic = (typeof INSIGHT_TOPICS)[number]

/** Who the page was opened for. Only a request: the session selects them once the confirmed list has that link. */
export const readLinkParam = (): string | null => new URLSearchParams(window.location.search).get(LINK_PARAM) || null

/**
 * It counts once, so it leaves the address. Left there, a reload would select them again after the trainer moved on, and a
 * link to a guide on this page would load the page anew and take the conversation with it.
 */
export function dropLinkParam(): void {
    const { pathname, search, hash } = window.location
    const params = new URLSearchParams(search)
    if (!params.has(LINK_PARAM)) return
    params.delete(LINK_PARAM)
    const rest = params.toString()
    // A null state lets Next update what it knows about the address as well.
    window.history.replaceState(null, "", `${pathname}${rest && `?${rest}`}${hash}`)
}

/** Both flags must be exactly "true". Next.js inlines the literals, so they must stay spelled out. */
export function isHelpEnabled(): boolean {
    return isTrainerEnabled() && process.env.NEXT_PUBLIC_TRAINER_HELP_ENABLED === "true"
}

export function isPtEnabled(): boolean {
    return isTrainerEnabled() && process.env.NEXT_PUBLIC_TRAINER_PT_ENABLED === "true"
}

/**
 * Screens a trainer guide may open, with the name shown on the link. Admin and member-only screens are left
 * out on purpose. The test checks each one against its page file.
 */
export const GUIDE_SCREENS: ReadonlyMap<string, string> = new Map([
    ["/trainer", "트레이너 연결"],
    ["/trainer/members", "회원 관리"],
    ["/trainer/shares", "기록 공유"],
    [HELP_PATH, "코치 AI 비서"],
    ["/coaching", "코칭"],
    ["/privacy/trainer", "동의 관리"],
    ["/workout", "운동"],
    ["/nutrition", "식단"],
    ["/ai_quicklog", "AI 빠른 기록"],
    ["/ai_supplement", "AI 영양제"],
    ["/ai_routine", "AI 루틴"],
    ["/ai-budget", "AI 이용 횟수"],
])

/** null: this build has no such screen for a trainer, so nothing may link to it. */
export function screenName(path: string): string | null {
    if (path === PT_PATH) return isPtEnabled() ? "PT 캘린더" : null
    return GUIDE_SCREENS.get(path) ?? null
}

export function availableTopics(): InsightTopic[] {
    return INSIGHT_TOPICS.filter((topic) => topic !== "PT_NEXT_WEEK" || isPtEnabled())
}
