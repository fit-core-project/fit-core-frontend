"use client"

import { useCallback, useRef, useState } from "react"
import dietApiClient from "@/lib/api/diet/dietApiClient"
import type { DietLogRequest, DietLogResponse } from "@/types/project"
import { httpStatusOf } from "@/utils/activeWorkout"
import { clearDietDraft, keepUnanswered, type DietDraftSlot } from "@/utils/dietDraftStorage"
import { matchedRequestCount, sameDietLogs } from "@/utils/dietSaveCheck"
import { mealLabel } from "@/utils/displayLabels"
import { requestOutcome } from "@/utils/requestOutcome"
import { Button, Notice } from "@/components/ui"

/** Rows that were sent without an answer, and what the day's records say about them. */
export interface UnconfirmedDietSave {
    requests: DietLogRequest[]
    check: "needed" | "checking" | "failed" | { found: DietLogResponse[] }
}

export type DietSaveResult = { kind: "saved" } | { kind: "refused"; error: unknown } | { kind: "unknown" } | { kind: "ignored" }

/**
 * New diet rows. POST /api/diet-logs has no idempotency key, so one press sends one request, and after a lost answer
 * nothing more goes out until the day's records were read and the user decided.
 *
 * With a `slot`, the rows are also kept on the device from before they leave until there is an answer, and the draft of
 * that slot goes away with the save. Both happen here and not in the page, which may be closed by then.
 */
export function useDietSave(slot?: DietDraftSlot, unanswered?: DietLogRequest[] | null) {
    const [unconfirmed, setUnconfirmed] = useState<UnconfirmedDietSave | null>(unanswered ? { requests: unanswered, check: "needed" } : null)
    const [isSaving, setIsSaving] = useState(false)
    // State updates only on the next render; two taps in one frame would both pass a state check.
    const busyRef = useRef(false)

    const send = async (requests: DietLogRequest[], again: boolean): Promise<DietSaveResult> => {
        if (busyRef.current) return { kind: "ignored" }
        busyRef.current = true
        setIsSaving(true)
        if (slot) keepUnanswered(slot, requests)
        try {
            await dietApiClient.save(requests)
            if (slot) clearDietDraft(slot)
            setUnconfirmed(null)
            return { kind: "saved" }
        } catch (error) {
            const refused = requestOutcome(error) === "refused"
            // A refused resend says nothing about the lost request before it, unless the values themselves were refused.
            const settled = refused && (!again || httpStatusOf(error) === 400)
            if (slot && settled) keepUnanswered(slot, null)
            setUnconfirmed(settled ? null : { requests, check: "needed" })
            return refused ? { kind: "refused", error } : { kind: "unknown" }
        } finally {
            busyRef.current = false
            setIsSaving(false)
        }
    }

    /** Rows kept from an earlier visit: asked about again before anything else is sent. */
    const restore = useCallback((requests: DietLogRequest[]) => setUnconfirmed({ requests, check: "needed" }), [])

    const check = async () => {
        if (!unconfirmed || busyRef.current) return
        busyRef.current = true
        const { requests } = unconfirmed
        setUnconfirmed({ requests, check: "checking" })
        try {
            const summary = await dietApiClient.getSummary(requests[0].logDate)
            if (!Array.isArray(summary?.items)) throw new Error("[Runtime Guard] diet summary has no items")
            setUnconfirmed({ requests, check: { found: sameDietLogs(requests, summary.items) } })
        } catch {
            setUnconfirmed({ requests, check: "failed" })
        } finally {
            busyRef.current = false
        }
    }

    return {
        isSaving,
        unconfirmed,
        save: async (requests: DietLogRequest[]): Promise<DietSaveResult> => (unconfirmed ? { kind: "ignored" } : send(requests, false)),
        check,
        /** Possible only after the records were read. */
        saveAgain: async (): Promise<DietSaveResult> =>
            unconfirmed && typeof unconfirmed.check === "object" ? send(unconfirmed.requests, true) : { kind: "ignored" },
        /** The user recognised the found rows as this save. */
        settle: () => {
            if (slot) clearDietDraft(slot)
            setUnconfirmed(null)
        },
        restore,
    }
}

const dateLabel = (date: string): string => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`

type Props = {
    unconfirmed: UnconfirmedDietSave
    isSaving: boolean
    onCheck: () => void
    onAlreadySaved: () => void
    onSaveAgain: () => void
}

export function DietSaveCheck({ unconfirmed, isSaving, onCheck, onAlreadySaved, onSaveAgain }: Props) {
    const { requests, check } = unconfirmed
    const found = typeof check === "object" ? check.found : null
    const day = dateLabel(requests[0].logDate)

    if (found === null) {
        return (
            <Notice tone="danger" title="저장됐는지 확인이 필요해요">
                <p>
                    저장 요청의 답을 받지 못했어요({requests.map((item) => item.foodName).join(", ")}). 이미 저장됐을 수 있으니 {day} 기록을 먼저 확인해 주세요.
                    확인하기 전에는 다시 보내지 않아요.
                </p>
                {check === "failed" && <p className="mt-2 font-bold">기록을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.</p>}
                <Button className="mt-3" loading={check === "checking"} onClick={onCheck}>
                    기록 확인하기
                </Button>
            </Notice>
        )
    }

    if (found.length === 0) {
        return (
            <Notice title={`${day} 기록에 아직 없어요`}>
                <p>다시 저장할 수 있어요. 앞선 요청이 뒤늦게 저장되면 같은 기록이 두 번 남을 수 있으니, 저장한 뒤 식단 화면에서 한 번 확인해 주세요.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="primary" loading={isSaving} onClick={onSaveAgain}>
                        다시 저장
                    </Button>
                    <Button variant="ghost" disabled={isSaving} onClick={onCheck}>
                        기록 다시 확인
                    </Button>
                </div>
            </Notice>
        )
    }

    return (
        <Notice title="같은 음식이 이미 있어요">
            <p>
                보낸 음식 {requests.length}건 중 {matchedRequestCount(requests, found)}건이 {day} 기록에 있어요. 방금 저장한 기록이 맞나요?
            </p>
            <ul className="mt-2 flex flex-col gap-1 tabular-nums">
                {found.map((item) => (
                    <li key={item.id}>
                        {mealLabel(item.mealType)} · {item.foodName} · {item.kcal}kcal
                    </li>
                ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="primary" disabled={isSaving} onClick={onAlreadySaved}>
                    네, 저장됐어요
                </Button>
                <Button loading={isSaving} onClick={onSaveAgain}>
                    아니요, {requests.length}건 다시 저장
                </Button>
            </div>
        </Notice>
    )
}
