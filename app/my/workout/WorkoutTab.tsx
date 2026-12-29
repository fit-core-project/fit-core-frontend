"use client"

import Link from "next/link"
import { ChevronRight, Dumbbell } from "lucide-react"
import WorkoutSettingsSection from "@/app/my/workout/WorkoutSettingsSection"

export default function WorkoutTab() {
    return (
        <div className="flex flex-col gap-8">
            {/* A plain link: the settings below must work, and nobody may be signed out, where the equipment API is missing. */}
            <Link
                href="/my/equipment"
                className="flex min-h-14 items-center gap-3 rounded-panel border border-hairline bg-ground px-4 py-3 hover:bg-surface"
            >
                <Dumbbell className="size-5 shrink-0 text-brand" aria-hidden />
                <span className="min-w-0 flex-1">
                    <span className="block text-body font-bold text-ink">내 헬스장 장비</span>
                    <span className="block text-body-sm text-ink-2">머신 별명과 실제 중량 목록을 등록해요</span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
            </Link>
            <WorkoutSettingsSection />
        </div>
    )
}
