"use client"

import { isPtCalendarEnabled, PT_CALENDAR_PATH } from "@/app/pt-calendar/flag"
import { TRAINER_PATH } from "./flag"
import { MEMBERS_PATH } from "./members/membersModel"
import { roleLinks, SEND_ROUTINE_ID } from "./roleLinks"
import { type NavEntry, SubNav } from "./ScreenHeader"
import { isSettlementsEnabled, SETTLEMENTS_PATH } from "./settlements/flag"
import { WEIGHT_PATH } from "./weight/weightModel"

const DAILY = { today: TRAINER_PATH, members: MEMBERS_PATH, schedule: PT_CALENDAR_PATH } as const
const OTHER = { coaching: "/coaching", help: "/trainer/help", consent: "/privacy/trainer", usage: "/ai-budget", weight: WEIGHT_PATH, shares: "/trainer/shares", settlements: SETTLEMENTS_PATH } as const

export type TrainerTab = keyof typeof DAILY | keyof typeof OTHER

export const TRAINER_HOME: NavEntry = { href: TRAINER_PATH, label: "트레이너 홈" }

/**
 * What a trainer opens every day, the same on each of these screens. Everything else sits behind "더보기", so that consent
 * settings do not weigh as much as today's lessons. Show it only to a trainer: the role comes from GET /api/trainer/me.
 */
export function TrainerTabs({ current, className }: { current: TrainerTab; className?: string }) {
    const tabs: NavEntry[] = [
        { href: DAILY.today, label: "오늘" },
        { href: DAILY.members, label: "회원" },
        ...(isPtCalendarEnabled() ? [{ href: DAILY.schedule, label: "일정" }] : []),
    ]
    const more: NavEntry[] = [
        // It is further down on this one page.
        ...(current === "today" ? [{ href: `#${SEND_ROUTINE_ID}`, label: "루틴 보내기" }] : []),
        { href: OTHER.weight, label: "무게 처방" },
        ...roleLinks({ role: "TRAINER" }).filter(({ href }) => !tabs.some((tab) => tab.href === href)),
        ...(isSettlementsEnabled() ? [{ href: OTHER.settlements, label: "PT 정산" }] : []),
    ]
    return <SubNav label="트레이너 메뉴" tabs={tabs} more={more} current={{ ...DAILY, ...OTHER }[current]} className={className} />
}
