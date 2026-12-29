"use client"

import { startTransition, useEffect, useState } from "react"
import { toast } from "sonner"
import { Button, ButtonLink, Notice } from "@/components/ui"
import { getKstToday, koreanDay } from "@/utils/date"
import { clearDietDraft, onDietDraftChange, readReviewDraft, writeReviewDraft } from "@/utils/dietDraftStorage"

type Draft = NonNullable<ReturnType<typeof readReviewDraft>>

const namesOf = (names: string[]) => (names.length > 1 ? `${names[0]} 외 ${names.length - 1}개` : names[0])

/** The way back to foods that were analysed or picked and never saved. Text alone waits quietly on the page itself. */
export default function DietDraftNotice({ className }: { className?: string }) {
    const [draft, setDraft] = useState<Draft | null>(null)

    // Read after mount, so that the server render and the first client render match.
    useEffect(() => {
        const read = () => {
            const kept = readReviewDraft()
            startTransition(() => setDraft(kept?.items || kept?.unanswered ? kept : null))
        }
        read()
        return onDietDraftChange(read)
    }, [])

    if (!draft) return null

    if (draft.unanswered) {
        return (
            <Notice tone="danger" title="저장됐는지 확인이 필요한 식단이 있어요" className={className}>
                <p>
                    {namesOf(draft.unanswered.map((row) => row.foodName))} · {koreanDay(draft.unanswered[0].logDate)}
                </p>
                <ButtonLink href="/ai_quicklog" className="mt-3">
                    식단 확인하기
                </ButtonLink>
            </Notice>
        )
    }

    const discard = () => {
        clearDietDraft("review")
        // An analysis may have used up one of the day's AI requests, so a slip of the finger must not cost it.
        toast("저장 전 식단을 지웠어요.", { action: { label: "되돌리기", onClick: () => writeReviewDraft(draft) } })
    }

    const day = draft.logDate && draft.logDate !== getKstToday() ? ` · ${koreanDay(draft.logDate)}` : ""
    return (
        <Notice title="아직 저장하지 않은 식단이 있어요" className={className}>
            <p>
                {namesOf((draft.items ?? []).map((item) => item.foodName))}
                {day}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
                <ButtonLink href="/ai_quicklog">저장 전 식단 이어보기</ButtonLink>
                <Button variant="ghost" onClick={discard}>
                    지우기
                </Button>
            </div>
        </Notice>
    )
}
