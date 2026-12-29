"use client"

import { useEffect, useState } from "react"
import { Button, Notice } from "@/components/ui"
import {
    AI_READINESS_PATH,
    AI_READINESS_TIMEOUT_MS,
    readinessFromError,
    readReadiness,
    type AiReadiness,
} from "@/lib/axios/aiReadiness"
import AxiosController from "@/lib/axios/AxiosController"
import { ManualRecording } from "./AiBudgetCard"
import type { AiBudget } from "./AiBudgetStatus"
import type { BudgetFeature } from "./contract"
import { canUse, FEATURE_LABEL } from "./memberBudget"

/**
 * Whether the server says the screen's AI feature is ready. It only informs: every request is checked again before it
 * leaves the browser and once more by the server. Hidden while the budget already explains why AI is closed.
 *
 * Only the first feature is judged. The others stand for voice input, which uses no paid model and is not checked.
 */
export function AiOutageNotice({ view, features }: { view: AiBudget["view"]; features: readonly BudgetFeature[] }) {
    const [feature] = features
    const open = view.status === "ready" && canUse(view.budget, [feature])
    const [attempt, setAttempt] = useState(0)
    const [answer, setAnswer] = useState<{ attempt: number; readiness: AiReadiness } | null>(null)

    // One question when the counts arrive, which is on opening the screen and after each request, and one per press of
    // the button. `open` is a boolean on purpose: the counts also refresh on a timer, and that must not ask again.
    useEffect(() => {
        if (!open) return
        const controller = new AbortController()
        AxiosController.get<unknown>(AI_READINESS_PATH, { signal: controller.signal, timeout: AI_READINESS_TIMEOUT_MS })
            .then((data) => readReadiness(data, feature), readinessFromError)
            .then((readiness) => {
                if (!controller.signal.aborted) setAnswer({ attempt, readiness })
            })
        return () => {
            controller.abort()
            // The request in between may have been refused, so "ready" is not repeated without a new answer.
            setAnswer((last) => (last?.readiness === "ready" ? null : last))
        }
    }, [open, feature, attempt])

    // An outage stays while the counts reload, so the notice does not blink after every request.
    if (!answer || !(open || view.status === "loading")) return null
    return (
        <OutageView
            readiness={answer.readiness}
            feature={feature}
            checking={open && answer.attempt !== attempt}
            onRecheck={() => setAttempt((n) => n + 1)}
        />
    )
}

interface OutageViewProps {
    readiness: AiReadiness
    feature: BudgetFeature
    checking?: boolean
    onRecheck: () => void
}

/**
 * The no-charge sentences name their condition, a refusal because AI is not ready, since that is all the server promises.
 * An answer that settles nothing gets no such sentence, and a server without the check gets no notice at all.
 */
export function OutageView({ readiness, feature, checking, onRecheck }: OutageViewProps) {
    if (readiness === "legacy") return null
    const label = FEATURE_LABEL[feature]
    if (readiness === "ready") {
        return (
            <p role="status" className="text-caption text-ink-2">
                지금 쓸 수 있어요: {label}. 보낼 때 서버가 먼저 다시 확인하고, 준비되지 않아 거절된 요청은 횟수에서 차감되지 않아요.
            </p>
        )
    }
    const notReady = readiness === "notReady"
    return (
        <Notice title={`${notReady ? "지금은 쓸 수 없어요" : "쓸 수 있는지 확인하지 못했어요"}: ${label}`}>
            <p>
                {notReady
                    ? "이 AI 기능을 잠시 이용할 수 없어요. 서버가 AI를 쓰기 전에 먼저 확인하고, 준비되지 않아 거절된 요청은 횟수에서 차감되지 않아요."
                    : "지금 이용할 수 있는지 아직 알 수 없어요. 요청하면 먼저 다시 확인하고, 확인되지 않으면 AI에 보내지 않아요."}
            </p>
            <Button className="mt-2" loading={checking} onClick={onRecheck}>
                AI 상태 다시 확인
            </Button>
            <ManualRecording features={[feature]} />
        </Notice>
    )
}
