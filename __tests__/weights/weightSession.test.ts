import { describe, expect, it } from "vitest"
import type { RoutineBlock, RoutineDraft } from "@/types/routine"
import {
    buildFeedback,
    buildRecommendRequest,
    type ConditionAnswers,
    EMPTY_WEIGHT_PROGRESS,
    painStopFor,
    parseWeightProgress,
    takesSuggestion,
    type WeightProgress,
    weightViewFor,
    withCondition,
} from "@/app/ai_routine/weights/weightSession"
import { draftRecommendations, withSuggestedLoads } from "@/app/ai_routine/weights/DraftWeightNote"
import { withExercise, withSetValue } from "@/app/routine/draft/draftEditing"
import { parsePlayerProgress } from "@/utils/activeWorkout"
import { getKstToday } from "@/utils/date"
import { finalRoutineToDraft } from "@/utils/routinePlay"
import { parseWeightRecommendation, withCheckedRecommendations } from "@/utils/weightRecommendation"
import { buildSetsPayload } from "@/utils/workoutSets"

const answer = (patch: object = {}) => ({
    recommendationId: "rec-1",
    exerciseId: "bench",
    weightKg: 62.5,
    confidence: "MEDIUM",
    reasons: ["최근 세 번 모두 목표 횟수를 채웠어요."],
    exploration: false,
    recent: [{ date: "2026-12-27", weightKg: 60, reps: 8, rir: 2 }],
    version: "1",
    blocked: false,
    ...patch,
})
const recommendation = (patch: object = {}) => parseWeightRecommendation(answer(patch), "bench")

const set = (patch: object = {}) => ({ setIndex: 1, setType: "working", targetReps: 8, targetWeightKg: 60, targetRir: 2, targetRestSec: 90, ...patch })
const block = (patch: Partial<RoutineBlock> = {}): RoutineBlock => ({
    order: 1,
    exerciseId: "bench",
    exerciseName: "벤치프레스",
    equipmentType: "BARBELL",
    primaryMuscles: ["chest"],
    exerciseRationale: "",
    prescription: [set({ setType: "warmup", targetWeightKg: 40 }), set(), set()],
    ...patch,
})
const request = (patch: object = {}) =>
    buildRecommendRequest({ block: block(), blockIndex: 0, setIndex: 1, checkedSets: new Set(), actuals: {}, condition: null, ...patch })
const view = (patch: object = {}) =>
    weightViewFor({ blocks: [block()], blockIndex: 0, setIndex: 1, checkedSets: new Set(), actuals: {}, progress: EMPTY_WEIGHT_PROGRESS, profilePain: [], ...patch })

describe("reading a suggestion", () => {
    it("keeps the server's numbers and drops codes and unreadable rows", () => {
        const read = recommendation({ reasons: ["TREND_UP", "꾸준히 늘고 있어요."], recent: [{ date: "x", reps: 8 }, { date: "2026-12-27T10:00:00", weightKg: null, reps: 8 }] })
        expect(read).toMatchObject({ weightKg: 62.5, reasons: ["꾸준히 늘고 있어요."], recent: [{ date: "2026-12-27", weightKg: null, reps: 8, rir: null }] })
        expect(read).not.toHaveProperty("version")
        expect(recommendation({ weightKg: null }).weightKg).toBeNull()
    })

    it.each<[string, object]>([
        ["no id", { recommendationId: "" }],
        ["another exercise", { exerciseId: "squat" }],
        ["a negative load", { weightKg: -5 }],
        ["a load as text", { weightKg: "62.5" }],
        ["an impossible load", { weightKg: 900 }],
        ["an unknown confidence", { confidence: "SURE" }],
        ["no word on whether it is blocked", { blocked: undefined }],
    ])("refuses an answer with %s", (_, patch) => {
        expect(() => recommendation(patch)).toThrow("[Weight Contract]")
    })

    it("says the server's codes in words, once each, and leaves out what explains nothing", () => {
        const { reasons } = recommendation({ reasons: ["LOW_READINESS", "FATIGUED", "ROUNDED_TO_EQUIPMENT", "FATIGUED", "LEAN_MASS_CONTEXT_ONLY", "KG", "constructor"] })
        expect(reasons).toEqual(["오늘 컨디션이 낮다고 답했어요.", "피로, 수면, 근육통 답변을 고려했어요.", "장비에 있는 중량으로 맞췄어요."])
        // Stored on the device and read again: already sentences.
        expect(recommendation({ reasons }).reasons).toEqual(reasons)
    })

    it.each<[string, string[], string[]]>([
        ["the refusal, not a reason to raise", ["CEILING_NOT_REACHED_TWICE", "TARGET_OUT_OF_RANGE"], ["목표 횟수에 맞는 중량을 계산할 수 없어요."]],
        ["pain once", ["PAIN_TODAY", "PAIN"], ["통증 기록이 있어 중량을 추천하지 않아요."]],
        ["the engine's own reason", ["OTHER_EQUIPMENT_ONLY", "NO_LOAD"], ["다른 장비의 기록만 있어 그대로 옮겨 쓰지 않아요."]],
        ["nothing for a bare code", ["NO_LOAD"], []],
    ])("explains a missing number with %s", (_, codes, sentences) => {
        expect(recommendation({ weightKg: null, reasons: codes }).reasons).toEqual(sentences)
    })

    it("names every cause when the exercise is advised against", () => {
        expect(recommendation({ weightKg: null, blocked: true, reasons: ["TRAINER_WEIGHT_UNAVAILABLE", "NO_HISTORY"] }).reasons).toEqual([
            "트레이너가 정한 중량을 이 장비로 맞출 수 없어요. 트레이너와 확인하세요.",
            "아직 이 운동의 기록이 없어요. 운동을 저장하면 다음부터 참고해요.",
        ])
    })

    it("accepts an answer without an id only when there is no number to report on", () => {
        expect(recommendation({ recommendationId: null, weightKg: null, reasons: ["NO_HISTORY"] }).recommendationId).toBeNull()
        expect(() => recommendation({ recommendationId: null })).toThrow("recommendationId")
    })

    it("drops AI texts that name a load once the server set the loads", () => {
        const generated = (sets: object[], recommended: object = {}) =>
            withCheckedRecommendations({
                rationaleSummary: ["최근 60 kg 기록을 반영했어요.", "가슴을 먼저 해요.", "８０㎏부터 시작해요."],
                routineBlocks: [
                    block({ exerciseRationale: "60킬로로 8회를 해요.", prescription: sets as never }),
                    block({ exerciseId: "row", exerciseRationale: "등을 3세트 해요.", prescription: [set(recommended)] }),
                ],
            } as unknown as RoutineDraft)
        const texts = ({ rationaleSummary, routineBlocks }: RoutineDraft) => [rationaleSummary, routineBlocks.map((item) => item.exerciseRationale)]
        const kept = [["가슴을 먼저 해요."], ["", "등을 3세트 해요."]]
        expect(texts(generated([set({ weightRecommendation: answer() })]))).toEqual(kept)
        // The server answered for another exercise only, or in a way that cannot be read: the AI's loads are gone all the same.
        expect(texts(generated([set({ targetWeightKg: null })], { weightRecommendation: { weightKg: 80 } }))).toEqual(kept)
        // No answer from the server: the loads and the texts are both the AI's.
        expect(texts(generated([set()]))[1]).toEqual(["60킬로로 8회를 해요.", "등을 3세트 해요."])
        expect(texts(generated([set()]))[0]).toHaveLength(3)
    })

    it("checks the ones in a generated routine without touching the planned loads", () => {
        const draft = { routineBlocks: [block({ prescription: [set({ weightRecommendation: answer() }), set({ weightRecommendation: { weightKg: 80 } }), set()] })] } as unknown as RoutineDraft
        const [first, second, third] = withCheckedRecommendations(draft).routineBlocks[0].prescription
        expect(first.weightRecommendation).toMatchObject({ weightKg: 62.5, receivedOn: getKstToday() })
        expect([second, third]).toEqual([set(), set()])
        expect(first.targetWeightKg).toBe(60)
    })
})

describe("what is sent", () => {
    it.each(["ASSIST_KG", "PER_HAND_KG", "KG"])("keeps a completed set in %s without converting it", (unit) => {
        const actuals = { "0-1": { weightKg: 20, reps: 8 } }
        const hints = { "0-1": { recommendation: recommendation({ unit }) } }
        const sent = request({ setIndex: 2, checkedSets: new Set(["0-1"]), actuals, hints })
        expect(sent.previousSets).toEqual([{ unit, weightKg: 20, reps: 8, setType: "WORKING" }])
    })


    it("is training data only, without anything that is just planned", () => {
        const actuals = { "0-0": { weightKg: 40, reps: 10 }, "0-1": { weightKg: 60, reps: 7, rir: 0, isFailure: true, formIssue: true, pain: true } }
        expect(request()).toEqual({ exerciseId: "bench", exerciseName: "벤치프레스", setIndex: 2, targetReps: 8, targetRir: 2 })
        expect(request({ setIndex: 2, checkedSets: new Set(["0-0", "0-1", "1-0"]), actuals }).previousSets).toEqual([
            { weightKg: 40, reps: 10, setType: "WARMUP" },
            { weightKg: 60, reps: 7, rir: 0, failed: true, formIssue: true, setType: "WORKING" },
        ])
    })

    it("adds only the condition answers the member gave", () => {
        const health = (condition: ConditionAnswers) => {
            const { readiness, sleepHours, doms, pain } = request({ condition })
            return { readiness, sleepHours, doms, pain }
        }
        expect(health({ readiness: "LOW" })).toEqual({ readiness: "LOW" })
        expect(health({ sleepHours: 0, doms: 0, pain: { muscles: [], other: false } })).toEqual({ sleepHours: 0, doms: 0, pain: false })
        // Something else hurts: that is not "no pain".
        expect(request({ condition: { pain: { muscles: ["biceps"], other: false } } })).not.toHaveProperty("pain")
    })

    const decided = (patch: object = {}, condition: ConditionAnswers | null = null): WeightProgress => ({
        condition,
        hints: { "0-1": { signature: "s", recommendation: recommendation(), decision: "ACCEPTED", ...patch } },
    })
    const feedback = (progress: WeightProgress, actual: object, done = ["0-1"]) =>
        buildFeedback(progress, [block()], new Set(done), { "0-1": { weightKg: 62.5, reps: 8, ...actual } })

    it("reports what was done with a suggestion, and nothing about ignored or unfinished ones", () => {
        const done = { recommendationId: "rec-1", decision: "ACCEPTED", actualWeightKg: 62.5, actualReps: 8, setType: "WORKING" }
        expect(feedback(decided(), {})).toEqual([done])
        expect(feedback(decided({ reason: "무거워 보여요" }), { weightKg: 60, rir: 1 })).toEqual([
            { ...done, decision: "MODIFIED", actualWeightKg: 60, actualRir: 1, reason: "무거워 보여요" },
        ])
        expect(feedback(decided({ decision: "REJECTED" }), {})).toEqual([{ ...done, decision: "REJECTED" }])
        expect(feedback(decided({ decision: undefined }), {})).toEqual([])
        expect(feedback(decided(), {}, [])).toEqual([])
    })

    it("reports pain only after the member agreed", () => {
        expect(feedback(decided(), { pain: true })[0]).not.toHaveProperty("pain")
        expect(feedback(decided({}, { readiness: "HIGH" }), { pain: true })[0]).toMatchObject({ pain: true })
    })
})

describe("when nothing is suggested", () => {
    it("leaves out warm-ups, bodyweight and sets it cannot name", () => {
        const kinds = ["warmup", "working", "", "drop", "timed"].map((setType) => set({ setType }))
        expect(kinds.map((_, index) => takesSuggestion(block({ prescription: kinds }), index))).toEqual([false, true, true, false, false])
        expect(takesSuggestion(block({ equipmentType: "BODYWEIGHT" }), 1)).toBe(false)
        expect(view({ setIndex: 0 })).toEqual({ kind: "none" })
        expect(view({ blockIndex: -1, setIndex: -1 })).toEqual({ kind: "none" })
    })

    it.each<[string, Parameters<typeof painStopFor>, string | null]>([
        ["pain on any set of the exercise", [block(), 0, { "0-2": { weightKg: 60, reps: 8, pain: true } }, null, []], "set"],
        ["pain on another exercise", [block(), 0, { "1-0": { weightKg: 60, reps: 8, pain: true } }, null, []], null],
        ["a part the exercise trains", [block(), 0, {}, { pain: { muscles: ["chest"], other: false } }, []], "condition"],
        ["a part it does not train", [block(), 0, {}, { pain: { muscles: ["biceps"], other: false } }, []], null],
        ["an exercise that does not say what it trains", [block({ primaryMuscles: undefined }), 0, {}, { pain: { muscles: ["biceps"], other: false } }, []], "condition"],
        ["a part outside the routine", [block(), 0, {}, { pain: { muscles: [], other: true } }, []], "condition"],
        ["no pain", [block(), 0, {}, { pain: { muscles: [], other: false } }, []], null],
        ["a part in the profile", [block(), 0, {}, null, ["chest"]], "profile"],
    ])("stops for %s", (_, args, stop) => {
        expect(painStopFor(...args)).toBe(stop)
    })

    it("does not ask again for an exercise the server advised against, until the condition changes", () => {
        const blocked = { signature: "s", recommendation: recommendation({ blocked: true }) }
        const progress = { condition: null, hints: { "0-1": blocked } }
        const later = { setIndex: 2, checkedSets: new Set(["0-0", "0-1"]) }
        expect(view({ ...later, progress })).toMatchObject({ kind: "hint", hint: { recommendation: { blocked: true } } })
        expect(view({ ...later, progress: withCondition(progress, { doms: 0 }, later.checkedSets) }).kind).toBe("wanted")
    })
})

describe("the suggestion from the generation", () => {
    const generated = (receivedOn: string) => block({ prescription: [set({ weightRecommendation: { ...recommendation(), receivedOn } }), set()] })

    it("is used for the first set of the day it was made", () => {
        const first = { setIndex: 0, blocks: [generated(getKstToday())] }
        expect(view(first).kind).toBe("hint")
        expect(view({ ...first, blocks: [generated("2026-12-01")] }).kind).toBe("wanted")
        expect(view({ ...first, progress: { condition: { doms: 2 }, hints: {} } }).kind).toBe("wanted")
    })

    it("goes with its set and exercise, and never comes back with a saved routine", () => {
        const source = generated(getKstToday())
        const swapped = withExercise(source, { id: "row", nameKr: "로우", equipment: "CABLE", primaryMuscle: "upper-back" } as never, null)
        expect(JSON.stringify(swapped)).not.toContain("weightRecommendation")
        const final = { routineFinalId: "f", routineDraftId: "d", finalRoutinePayload: { routineBlocks: [source] } }
        expect(JSON.stringify(finalRoutineToDraft(final as never))).not.toContain("weightRecommendation")
    })

    it("is gone once the target changes, so the server is asked about the new one", () => {
        const source = generated(getKstToday())
        const edited = (field: "targetReps" | "targetWeightKg" | "targetRestSec", value: number) =>
            block({ prescription: source.prescription.map((item, index) => (index === 0 ? withSetValue(item, field, value) : item)) })
        const more = edited("targetReps", 20)
        expect([draftRecommendations(more).size, withSuggestedLoads(more).prescription[0].targetWeightKg]).toEqual([0, 60])
        const asked = view({ setIndex: 0, blocks: [more] })
        expect(asked.kind === "wanted" && JSON.parse(asked.signature)).toMatchObject({ setIndex: 1, targetReps: 20 })
        expect([edited("targetWeightKg", 50), edited("targetRestSec", 30)].map((item) => draftRecommendations(item).size)).toEqual([1, 1])
    })

    it("is applied to its own working sets only", () => {
        const applied = withSuggestedLoads(block({ prescription: [set({ setType: "warmup", targetWeightKg: 40, weightRecommendation: recommendation() }), set({ weightRecommendation: recommendation() }), set()] }))
        expect(applied.prescription.map((item) => item.targetWeightKg)).toEqual([40, 62.5, 60])
        expect([generated(getKstToday()), generated("2026-12-01")].map((item) => draftRecommendations(item).size)).toEqual([1, 0])
        const stopped = block({ prescription: [set({ weightRecommendation: recommendation({ blocked: true }) })] })
        expect(withSuggestedLoads(stopped)).toBe(stopped)
        expect(draftRecommendations(block({ exerciseId: "row", prescription: [set({ weightRecommendation: recommendation() })] })).size).toBe(0)
    })
})

describe("the workout on this device", () => {
    it("restores answers and decisions, and drops what it cannot read", () => {
        const hint = { signature: "s", recommendation: recommendation(), decision: "ACCEPTED", beforeKg: 60 }
        const weights = { condition: { readiness: "LOW", doms: 9, sleepHours: 30 }, hints: { "0-1": hint, "0-2": { signature: "s", recommendation: { weightKg: 500 } } } }
        const raw = JSON.stringify({ routineId: "r", checkedSets: [], actuals: { "0-1": { weightKg: 60, reps: 8, rir: 1, formIssue: true, pain: true }, "0-2": { weightKg: 60, reps: 8, rir: 12 } }, startedAt: 1, weights })
        const saved = parsePlayerProgress(raw)!
        expect(saved.actuals).toEqual({ "0-1": { weightKg: 60, reps: 8, rir: 1, formIssue: true, pain: true }, "0-2": { weightKg: 60, reps: 8 } })
        expect(parseWeightProgress(saved.weights)).toEqual({ condition: { readiness: "LOW" }, hints: { "0-1": hint } })
        expect(parseWeightProgress(undefined)).toBe(EMPTY_WEIGHT_PROGRESS)
    })

    it("saves only the RIR the member gave, never the planned one, and no form or pain", () => {
        const sets = buildSetsPayload([block()], new Set(["0-1", "0-2"]), { "0-1": { weightKg: 60, reps: 8, rir: 0, formIssue: true, pain: true } }, 8)
        expect(sets.map((item) => item.rir)).toEqual([0, null])
        expect(JSON.stringify(sets)).not.toMatch(/pain|formIssue/)
    })
})
