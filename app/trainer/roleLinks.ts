import { isPtCalendarEnabled, PT_CALENDAR_PATH } from "@/app/pt-calendar/flag"
import type { TrainerMe } from "./contract"
import { HELP_PATH, isHelpEnabled } from "./help/helpRoutes"

export interface RoleLink {
    href: string
    label: string
}

/**
 * The screens an account may open, most important first. `me` must be the answer of GET /api/trainer/me, never the
 * JWT role. This only decides what is shown: every screen and the server check the permission again.
 */
export function roleLinks(me: TrainerMe): RoleLink[] {
    if (me.role === "ADMIN") {
        return [
            { href: "/admin/accounts", label: "계정 관리" },
            { href: "/admin/accounts/applications", label: "트레이너 신청 검토" },
            { href: "/privacy/trainer/reports", label: "AI 품질 보고서" },
        ]
    }
    const trainer = me.role === "TRAINER"
    const links: RoleLink[] = [
        { href: "/trainer/members", label: trainer ? "회원 관리" : "회원 신청" },
        { href: "/trainer/shares", label: "기록 공유" },
        { href: "/coaching", label: "코칭" },
    ]
    if (isPtCalendarEnabled()) links.push({ href: PT_CALENDAR_PATH, label: "PT 캘린더" })
    if (trainer && me.applicationStatus === "APPROVED" && isHelpEnabled()) links.push({ href: HELP_PATH, label: "코치 도우미" })
    if (!trainer) links.push({ href: "/challenge", label: "주간 챌린지" })
    links.push({ href: "/privacy/trainer", label: "동의 관리" })
    if (!trainer) {
        links.push(
            { href: "/ai-budget", label: "AI 이용 횟수" },
            { href: "/trainer/apply", label: me.applicationStatus === "NONE" ? "트레이너 신청" : "트레이너 신청 현황" },
        )
    }
    return links
}
