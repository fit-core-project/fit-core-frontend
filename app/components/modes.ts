/**
 * The three views of the app and what each one has in its menu. A mode only chooses screens: it never gives or removes a
 * permission, and every screen and the server check for themselves. The owner's test roles are not a mode. They stay a
 * separate place with a login of their own.
 */
import {
    BarChart2,
    CalendarDays,
    ClipboardList,
    Dumbbell,
    FileText,
    Home,
    Menu,
    MessageCircle,
    Sparkles,
    User,
    Users,
    Utensils,
    Wallet,
    type LucideIcon,
} from "lucide-react"
import { ADMIN_AI_BUDGET_PATH } from "@/app/ai-budget/budgetApi"
import { isPtCalendarEnabled, PT_CALENDAR_PATH } from "@/app/pt-calendar/flag"
import { TRAINER_PATH } from "@/app/trainer/flag"
import { HELP_PATH, isHelpEnabled } from "@/app/trainer/help/helpRoutes"

export type Mode = "personal" | "trainer" | "admin"

export const MODE_LABEL: Record<Mode, string> = { personal: "개인", trainer: "트레이너", admin: "관리자" }

/** The first screen of a mode. /admin itself needs the old role of the login token, so it is not the start for everyone. */
export const MODE_HOME: Record<Mode, string> = { personal: "/", trainer: TRAINER_PATH, admin: "/admin/accounts" }

const REPORTS_PATH = "/privacy/trainer/reports"
/** Where the rest of a role's screens are listed. */
const MORE_PATH = "/my"

export const isWithin = (path: string, area: string): boolean => path === area || path.startsWith(`${area}/`)

const AREAS: readonly (readonly [Mode, readonly string[]])[] = [
    ["admin", ["/admin", REPORTS_PATH]],
    ["trainer", [TRAINER_PATH, "/coaching", PT_CALENDAR_PATH]],
    ["personal", ["/workout", "/nutrition", "/challenge"]],
]

/** Null for a screen that every mode uses, like /my: there the mode stays what it was. */
function modeOfPath(path: string): Mode | null {
    if (path === "/") return "personal"
    return AREAS.find(([, areas]) => areas.some((area) => isWithin(path, area)))?.[0] ?? null
}

/** `last`: the mode before this screen. A mode the account does not have is never shown, wherever it goes. */
export function modeAt(path: string, modes: readonly Mode[], last: Mode | null): Mode {
    return [modeOfPath(path), last].find((mode) => mode !== null && modes.includes(mode)) ?? "personal"
}

export interface NavItem {
    label: string
    href: string
    icon: LucideIcon
}

const PERSONAL: readonly NavItem[] = [
    { label: "홈", href: "/", icon: Home },
    { label: "운동", href: "/workout", icon: Dumbbell },
    { label: "식단", href: "/nutrition", icon: Utensils },
    { label: "통계", href: "/my?tab=stats", icon: BarChart2 },
    { label: "마이", href: "/my", icon: User },
]

const MORE: NavItem = { label: "더보기", href: MORE_PATH, icon: Menu }

/** At most five, so that each stays wide enough for a thumb on a small phone. Never a screen this build does not have. */
export function navItems(mode: Mode): readonly NavItem[] {
    switch (mode) {
        case "personal":
            return PERSONAL
        case "trainer":
            return [
                { label: "오늘", href: TRAINER_PATH, icon: ClipboardList },
                { label: "회원", href: "/trainer/members", icon: Users },
                isPtCalendarEnabled()
                    ? { label: "일정", href: PT_CALENDAR_PATH, icon: CalendarDays }
                    : { label: "코칭", href: "/coaching", icon: MessageCircle },
                ...(isHelpEnabled() ? [{ label: "코치", href: HELP_PATH, icon: Sparkles }] : []),
                MORE,
            ]
        case "admin":
            return [
                { label: "계정", href: "/admin/accounts", icon: Users },
                { label: "AI 예산", href: ADMIN_AI_BUDGET_PATH, icon: Wallet },
                { label: "보고서", href: REPORTS_PATH, icon: FileText },
                MORE,
            ]
    }
}

/** At most one item is the current one. `tab` is the one of /my, where only the personal menu has two items. */
export function isActive({ href }: NavItem, mode: Mode, path: string, tab: string | null): boolean {
    const stats = mode === "personal" && tab === "stats"
    if (href === "/my?tab=stats") return path === "/my" && stats
    if (href === MORE_PATH) return path === MORE_PATH && !stats
    return href === "/" || href === TRAINER_PATH ? path === href : isWithin(path, href)
}
