"use client"

import Link from "next/link"
import { useId, useState } from "react"
import { isPtCalendarEnabled, PT_CALENDAR_PATH } from "@/app/pt-calendar/flag"
import { ButtonLink, cx } from "@/components/ui"
import { TRAINER_PATH } from "./flag"
import { MEMBERS_PATH } from "./members/membersModel"
import { roleLinks, SEND_ROUTINE_ID } from "./roleLinks"

export type TrainerTab = "today" | "members" | "schedule"

/**
 * What a trainer opens every day, the same on each of these screens. Everything else sits behind "더보기", so that consent
 * settings do not weigh as much as today's lessons. Show it only to a trainer: the role comes from GET /api/trainer/me.
 */
export function TrainerTabs({ current }: { current: TrainerTab }) {
    const [more, setMore] = useState(false)
    const id = useId()
    const tabs: { tab: TrainerTab; href: string; label: string }[] = [
        { tab: "today", href: TRAINER_PATH, label: "오늘" },
        { tab: "members", href: MEMBERS_PATH, label: "회원" },
        ...(isPtCalendarEnabled() ? [{ tab: "schedule" as const, href: PT_CALENDAR_PATH, label: "일정" }] : []),
    ]
    const rest = roleLinks({ role: "TRAINER" }).filter(({ href }) => !tabs.some((tab) => tab.href === href))
    const item = "flex min-h-11 flex-1 items-center justify-center rounded-control px-2 text-body-sm font-bold sm:flex-none sm:px-5"

    return (
        <nav aria-label="트레이너 메뉴" className="flex flex-col gap-2">
            <div className="flex gap-1 rounded-panel bg-surface p-1 sm:self-start">
                {tabs.map(({ tab, href, label }) => (
                    <Link
                        key={tab}
                        href={href}
                        aria-current={tab === current ? "page" : undefined}
                        className={cx(item, tab === current ? "bg-ground text-brand" : "text-ink-2 hover:text-ink")}
                    >
                        {label}
                    </Link>
                ))}
                <button
                    type="button"
                    aria-expanded={more}
                    aria-controls={id}
                    onClick={() => setMore(!more)}
                    className={cx(item, more ? "text-ink" : "text-ink-2 hover:text-ink")}
                >
                    {more ? "접기" : "더보기"}
                </button>
            </div>
            <div id={id} hidden={!more} className={more ? "grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" : undefined}>
                {/* It is further down on this one page. */}
                {current === "today" && <ButtonLink href={`#${SEND_ROUTINE_ID}`}>루틴 보내기</ButtonLink>}
                {rest.map(({ href, label }) => (
                    <ButtonLink key={href} href={href}>
                        {label}
                    </ButtonLink>
                ))}
            </div>
        </nav>
    )
}
