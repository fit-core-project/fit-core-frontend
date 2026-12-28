"use client"

import { useState } from "react"
import Link from "next/link"
import Image from "next/image"
import { useRouter } from "next/navigation"
import { CalendarDays, ChevronRight } from "lucide-react"
import TodayWorkoutCard from "@/app/components/TodayWorkoutCard"
import CoachInsightCard from "@/app/components/CoachInsightCard"
import DietSummaryCard from "@/app/components/DietSummaryCard"
import ManualEntryModal from "@/app/my/nutrition/ManualEntryModal"
import { getKstToday } from "@/utils/date"
import { useAuthStore } from "@/store/authStore"

export default function HomePage() {
    const router = useRouter()
    const today = getKstToday()
    const token = useAuthStore((state) => state.token)
    const [showManualModal, setShowManualModal] = useState(false)
    const [dietRefreshKey, setDietRefreshKey] = useState(0)

    const handleManualSaved = () => {
        setShowManualModal(false)
        setDietRefreshKey((k) => k + 1)
    }

    return (
        <main className="page-width page-body">
            {showManualModal && (
                <ManualEntryModal defaultDate={today} onClose={() => setShowManualModal(false)} onSaved={handleManualSaved} />
            )}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2 md:mb-7">
                <h1 className="page-title">오늘의 운동</h1>
                <time dateTime={today} className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-ink-2">
                    <CalendarDays className="size-4" aria-hidden />
                    {new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "long", timeZone: "Asia/Seoul" }).format(
                        new Date(today)
                    )}
                </time>
            </div>
            <div className="page-grid">
                <div className="page-stack">
                    <TodayWorkoutCard />
                    {token && <CoachInsightCard />}
                </div>
                <div className="page-stack">
                    {token && (
                        <DietSummaryCard
                            showDetails={false}
                            onManualAdd={() => setShowManualModal(true)}
                            onAiLog={() => router.push("/ai_quicklog")}
                            refreshKey={dietRefreshKey}
                        />
                    )}

                    <Link href="/ai_supplement" className="flex min-h-20 items-center gap-4 rounded-panel bg-tint p-5 hover:bg-[#dfe8ff]">
                        <Image
                            src="/images/supplements.webp"
                            unoptimized
                            alt=""
                            width={64}
                            height={64}
                            className="size-16 shrink-0 mix-blend-multiply"
                        />
                        <span className="min-w-0 flex-1">
                            <span className="block text-body font-bold text-ink">영양제 코치</span>
                            <span className="block text-body-sm text-ink-2">복용 전 주의사항과 조합을 확인해요.</span>
                        </span>
                        <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
                    </Link>
                    {!token && (
                        <section className="page-stack">
                            <h2 className="text-title font-bold">운동부터 식단까지 한곳에서</h2>
                            <p className="text-body text-ink-2">
                                세트마다 중량과 횟수를 기록하고 휴식 시간을 확인하세요. 식사 후에는 먹은 음식을 말로 기록하고 하루 영양
                                목표와 비교할 수 있어요.
                            </p>
                        </section>
                    )}
                </div>
            </div>
        </main>
    )
}
