import { isPtCalendarEnabled, PT_CALENDAR_PATH } from "@/app/pt-calendar/flag"
import type { TrainerMe } from "./contract"
import { HELP_PATH, isHelpEnabled } from "./help/helpRoutes"

export interface RoleLink {
    href: string
    label: string
}

/** On the trainer's own screen: where the routine invites start, below the members. */
export const SEND_ROUTINE_ID = "send-routine"

/** Every role may use AI. A member sees a state there and never a count, so the name promises none. */
const AI_USAGE: RoleLink = { href: "/ai-budget", label: "AI 이용 상태" }

/**
 * The screens an account may open, most important first. `me` must be the answer of GET /api/trainer/me, never the
 * JWT role or the login provider. Only its role counts: the owner gives it directly, so the old application state says
 * nothing. This only decides what is shown: every screen and the server check the permission again.
 */
export function roleLinks({ role }: Pick<TrainerMe, "role">): RoleLink[] {
    if (role === "ADMIN") {
        return [
            { href: "/admin/accounts", label: "회원·계정 관리" },
            { href: "/privacy/trainer/reports", label: "AI 품질 보고서" },
            AI_USAGE,
        ]
    }
    const trainer = role === "TRAINER"
    const links: RoleLink[] = [
        { href: "/trainer/members", label: trainer ? "회원 관리" : "회원 신청" },
        { href: "/trainer/shares", label: "기록 공유" },
        { href: "/coaching", label: "코칭" },
    ]
    if (isPtCalendarEnabled()) links.push({ href: PT_CALENDAR_PATH, label: "PT 캘린더" })
    if (trainer && isHelpEnabled()) links.push({ href: HELP_PATH, label: "코치 AI 비서" })
    if (!trainer) links.push({ href: "/challenge", label: "주간 챌린지" })
    links.push({ href: "/privacy/trainer", label: "동의 관리" }, AI_USAGE)
    return links
}
