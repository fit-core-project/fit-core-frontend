"use client"

import { type Dispatch, type SetStateAction, useEffect, useMemo, useState } from "react"
import type { RoutineBlock } from "@/types/routine"
import type { ActualSet } from "@/utils/activeWorkout"
import { withWeight } from "@/utils/weightCarry"
import { actualFor, setKey } from "@/utils/workoutSets"
import weightApi from "./weightApi"
import { type ConditionAnswers, isSameLoad, type RecommendRequest, type WeightHint, type WeightProgress, weightViewFor, withCondition } from "./weightSession"

interface Input {
    /** Null: nobody is signed in, so nothing is asked. */
    accountId: string | null
    /** False outside the running workout. */
    active: boolean
    blocks: RoutineBlock[]
    blockIndex: number
    setIndex: number
    checkedSets: ReadonlySet<string>
    actuals: Record<string, ActualSet>
    setActuals: Dispatch<SetStateAction<Record<string, ActualSet>>>
    progress: WeightProgress
    setProgress: Dispatch<SetStateAction<WeightProgress>>
    profilePain: readonly string[]
}

/**
 * The load suggestion for the set at hand. It is asked for once per set and state of the workout. After a failure nothing
 * more is asked until the member wants to, and the workout goes on with its planned loads. A load only changes in `accept`
 * and `undo`, which the member presses.
 */
export function useWeightRecommendation(input: Input) {
    const { accountId, active, blocks, blockIndex, setIndex, checkedSets, actuals, setActuals, progress, setProgress, profilePain } = input
    const [failed, setFailed] = useState(false)

    const view = useMemo(
        () => weightViewFor({ blocks, blockIndex, setIndex, checkedSets, actuals, progress, profilePain }),
        [blocks, blockIndex, setIndex, checkedSets, actuals, progress, profilePain],
    )
    const key = setKey(blockIndex, setIndex)
    const wanted = active && accountId && !failed && view.kind === "wanted" ? view.signature : null

    useEffect(() => {
        if (!wanted || !accountId) return
        const controller = new AbortController()
        // Started a moment later, so an effect that is undone right away (Strict Mode) has not sent anything.
        const timer = setTimeout(() => {
            weightApi.recommend(accountId, JSON.parse(wanted) as RecommendRequest, controller.signal).then(
                (recommendation) => {
                    // Aborted: the set was done or something about it changed, so the answer is for the past.
                    if (controller.signal.aborted) return
                    setProgress((prev) => ({ ...prev, hints: { ...prev.hints, [key]: { signature: wanted, recommendation } } }))
                },
                () => {
                    if (!controller.signal.aborted) setFailed(true)
                },
            )
        }, 0)
        return () => {
            clearTimeout(timer)
            controller.abort()
        }
    }, [accountId, key, wanted, setProgress])

    const keepHint = (hint: WeightHint) => setProgress((prev) => ({ ...prev, hints: { ...prev.hints, [key]: hint } }))
    const setLoad = (weightKg: number | null) =>
        setActuals((prev) => ({ ...prev, [key]: withWeight(actualFor(prev, blocks[blockIndex], blockIndex, setIndex), weightKg) }))

    const current = view.kind === "hint" ? view.hint : null
    const currentKg = blocks[blockIndex] ? actualFor(actuals, blocks[blockIndex], blockIndex, setIndex).weightKg : null

    return {
        view,
        /** The last request failed, and nothing was asked since. */
        failed: failed && view.kind === "wanted",
        currentKg,
        accept: () => {
            if (!current || current.recommendation.blocked || current.recommendation.weightKg === null) return
            keepHint({ ...current, decision: "ACCEPTED", beforeKg: currentKg })
            setLoad(current.recommendation.weightKg)
        },
        reject: () => {
            if (current) keepHint({ ...current, decision: "REJECTED" })
        },
        undo: () => {
            if (!current) return
            keepHint({ signature: current.signature, recommendation: current.recommendation })
            // A load the member changed afterwards is theirs and stays.
            const untouched = current.decision === "ACCEPTED" && isSameLoad(currentKg, current.recommendation.weightKg)
            if (untouched && current.beforeKg !== undefined) setLoad(current.beforeKg)
        },
        setReason: (reason: string | undefined) => {
            if (current) keepHint({ ...current, reason })
        },
        retry: () => setFailed(false),
        saveCondition: (condition: ConditionAnswers | null) => {
            setFailed(false)
            setProgress((prev) => withCondition(prev, condition, checkedSets))
        },
        /** The member marked pain by mistake. */
        clearPain: () =>
            setActuals((prev) =>
                Object.fromEntries(
                    Object.entries(prev).map(([setId, actual]) => {
                        if (!actual.pain || !setId.startsWith(`${blockIndex}-`)) return [setId, actual]
                        const rest = { ...actual }
                        delete rest.pain
                        return [setId, rest]
                    }),
                ),
            ),
    }
}
