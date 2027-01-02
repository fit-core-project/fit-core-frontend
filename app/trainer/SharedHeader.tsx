"use client"

import { useViewMode } from "@/app/components/useViewMode"
import { ScreenHeader } from "./ScreenHeader"
import { TRAINER_HOME, TrainerTabs } from "./TrainerTabs"

export function SharedHeader({ title, current }: { title: string; current: "coaching" | "consent" | "usage" }) {
    const { mode } = useViewMode()
    const back = mode === "admin" ? { href: "/admin/accounts", label: "관리자 홈" } : { href: "/my", label: "내 프로필" }
    if (mode !== "trainer") return <ScreenHeader back={back} title={title} />
    return (
        <div>
            <ScreenHeader back={TRAINER_HOME} title={title} className="mb-1" />
            <TrainerTabs current={current} className="mb-3" />
        </div>
    )
}
