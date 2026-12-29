import { describe, expect, it } from "vitest"
import { findExercises } from "@/app/trainer/weight/ExercisePicker"
import {
    type Feedback,
    parseAnalytics,
    parseConsent,
    parseExercises,
    parseFeedback,
    parsePrescription,
    parseSharedEquipment,
    parseSharing,
    type PrescriptionBody,
} from "@/app/trainer/weight/weightApi"
import {
    checkForm,
    classifyWeightError,
    describeFeedback,
    describePrescription,
    exerciseNames,
    type FormValues,
    isDenied,
    isUnanswered,
    linkIdOfHash,
    memberWeightHref,
    newestFirst,
    progressChange,
    progressOf,
    samePrescription,
    startErrorText,
    toForm,
    writeErrorText,
} from "@/app/trainer/weight/weightModel"

const TODAY = "2026-12-29"
const http = (status: number) => ({ response: { status } })

const EMPTY: PrescriptionBody = {
    weightKg: null,
    fixed: false,
    maxWeightKg: null,
    unitKg: null,
    minReps: null,
    maxReps: null,
    targetRir: null,
    deloadUntil: null,
    deloadPercent: null,
    note: null,
}
const form = (values: Partial<FormValues>): FormValues => ({ ...toForm(null), ...values })
const feedback = (over: Partial<Feedback> = {}): Feedback => ({
    recommendationId: "r-1",
    exerciseId: "bench",
    decision: "ACCEPTED",
    recommendedWeightKg: 60,
    actualWeightKg: 60,
    actualReps: 8,
    actualRir: 2,
    failed: false,
    formIssue: false,
    pain: false,
    reason: null,
    setType: "WORKING",
    restSeconds: null,
    stopReason: null,
    recordedAt: "2026-12-28T03:00:00.000Z",
    ...over,
})

describe("reading answers", () => {
    it("knows whom sharing is on for by the link id only, never by the account id next to it", () => {
        expect(parseSharing({ enabled: true, trainerId: "account-1", linkId: "link-a" })).toEqual({ enabled: true, linkId: "link-a" })
        expect(parseSharing({ enabled: true, trainerId: "account-1" })).toEqual({ enabled: true, linkId: null })
        expect(parseSharing({ enabled: false, trainerId: null, linkId: "link-a" })).toEqual({ enabled: false, linkId: null })
    })

    it("copies only documented fields and reads a missing one as not set, never as zero", () => {
        expect(parsePrescription({ exerciseId: "bench", maxWeightKg: 80, memberEmail: "x" })).toEqual({ ...EMPTY, exerciseId: "bench", maxWeightKg: 80 })
    })

    it.each([
        ["a limit that is no number", () => parsePrescription({ exerciseId: "bench", maxWeightKg: "80" })],
        ["a negative weight", () => parsePrescription({ exerciseId: "bench", weightKg: -1 })],
        ["a prescription without an exercise", () => parsePrescription({ weightKg: 60 })],
        ["sharing without a clear yes or no", () => parseSharing({ enabled: "false" })],
        ["consent without a clear yes or no", () => parseConsent({})],
        ["an unknown decision", () => parseFeedback([{ recommendationId: "r", decision: "MAYBE" }])],
        ["an unknown set type", () => parseFeedback([{ recommendationId: "r", decision: "ACCEPTED", setType: "MYSTERY" }])],
        ["an error page", () => parsePrescription("<html>")],
    ])("refuses %s", (_name, read) => {
        expect(read).toThrow("[Trainer Contract]")
    })

    it("drops equipment the member did not share, also when the server sends it", () => {
        const machine = { id: "e-1", gymName: "강남점", alias: "체스트 프레스", exerciseId: "bench", unitKg: 5, weightsKg: [20, 5, 10], selected: true }
        const rows = parseSharedEquipment([{ ...machine, sharedWithTrainer: true }, { ...machine, id: "e-2", sharedWithTrainer: false }, { ...machine, id: "e-3" }])
        expect(rows).toEqual([{ id: "e-1", gymName: "강남점", alias: "체스트 프레스", exerciseId: "bench", unitKg: 5, weightsKg: [5, 10, 20] }])
    })

    it("keeps an average nobody could work out apart from an average of zero", () => {
        expect(parseAnalytics({ count: 2 })).toMatchObject({ count: 2, adopted: 0, meanAbsoluteErrorKg: null })
        expect(parseAnalytics({ count: 2, meanAbsoluteErrorKg: 0 }).meanAbsoluteErrorKg).toBe(0)
    })

    it("finds an exercise by either name, however it is spaced", () => {
        const exercises = parseExercises([{ id: 7, nameKr: "벤치 프레스", nameEn: "Bench Press" }, { id: "row", nameEn: "Row" }, { nameKr: "번호 없음" }])
        expect(exercises).toEqual([
            { id: "7", name: "벤치 프레스", nameEn: "Bench Press" },
            { id: "row", name: "Row", nameEn: null },
        ])
        expect(findExercises(exercises, "벤치프레스").map(({ id }) => id)).toEqual(["7"])
        expect(findExercises(exercises, "benchp").map(({ id }) => id)).toEqual(["7"])
        expect(findExercises(exercises, " ")).toEqual([])
    })
})

describe("the prescription form", () => {
    it("starts empty and proposes no number", () => {
        expect(Object.values(toForm(null)).filter((value) => value !== "" && value !== false)).toEqual([])
        expect(checkForm(toForm(null), null, TODAY).errors).toEqual({ form: "한 가지는 정해야 저장할 수 있어요." })
    })

    it("sends every field, so nothing set before is dropped without being seen", () => {
        const base: PrescriptionBody = { ...EMPTY, weightKg: 62.5, fixed: true, maxWeightKg: 70, unitKg: 2.5, minReps: 6, maxReps: 8, targetRir: 1.5, note: "천천히" }
        expect(checkForm(toForm(base), base, TODAY)).toEqual({ body: base, errors: null })
        expect(checkForm({ ...toForm(base), maxWeightKg: "" }, base, TODAY).body).toEqual({ ...base, maxWeightKg: null })
    })

    it.each<[string, Partial<FormValues>, string]>([
        ["a fixed weight without a weight", { fixed: true, minReps: "5" }, "weightKg"],
        ["a weight above the limit", { weightKg: "80", maxWeightKg: "70" }, "maxWeightKg"],
        ["reps the wrong way round", { minReps: "10", maxReps: "8" }, "maxReps"],
        ["a weight of zero", { weightKg: "0" }, "weightKg"],
        ["a weight nobody lifts", { weightKg: "5000" }, "weightKg"],
        ["a weight with a comma", { weightKg: "62,5" }, "weightKg"],
        ["half a repetition", { minReps: "7.5" }, "minReps"],
        ["an RIR out of range", { targetRir: "11" }, "targetRir"],
        ["a deload of everything", { deloadUntil: "2027-01-05", deloadPercent: "100" }, "deloadPercent"],
        ["a deload without its percentage", { deloadUntil: "2027-01-05" }, "deloadPercent"],
        // The server would go on reducing for good.
        ["a deload without its end", { deloadPercent: "10" }, "deloadUntil"],
        ["a deload that is already over", { deloadUntil: "2026-12-28", deloadPercent: "10" }, "deloadUntil"],
    ])("refuses %s", (_name, values, field) => {
        const { body, errors } = checkForm(form(values), null, TODAY)
        expect(body).toBeNull()
        expect(Object.keys(errors ?? {})).toEqual([field])
    })

    it("keeps a past deload that was there before, but does not take a new one", () => {
        const base = { ...EMPTY, weightKg: 60, deloadUntil: "2026-12-20", deloadPercent: 10 }
        expect(checkForm({ ...toForm(base), weightKg: "65" }, base, TODAY).body).toEqual({ ...base, weightKg: 65 })
        expect(checkForm({ ...toForm(base), deloadUntil: "2026-12-21" }, base, TODAY).errors).toHaveProperty("deloadUntil")
    })
})

describe("what a prescription says", () => {
    const main = (over: Partial<PrescriptionBody>) => describePrescription({ ...EMPTY, ...over }, TODAY)

    it("tells fixed, target, limit and nothing apart", () => {
        expect(main({ weightKg: 60, fixed: true }).main).toBe("60kg 고정")
        expect(main({ weightKg: 60, maxWeightKg: 70 })).toMatchObject({ main: "60kg 목표", details: ["최대 70kg"] })
        expect(main({ maxWeightKg: 70 })).toMatchObject({ main: "최대 70kg", details: [] })
        expect(main({ minReps: 8, maxReps: 10, targetRir: 0 })).toMatchObject({ main: "무게는 정하지 않음", details: ["8~10회", "RIR 0"] })
    })

    it("shows when a deload ends, and that one without an end goes on, without working out a weight", () => {
        expect(main({ weightKg: 60, deloadUntil: TODAY, deloadPercent: 10 }).deload).toEqual({ text: "디로드 12월 29일까지 · 10% 줄이기", active: true })
        expect(main({ weightKg: 60, deloadUntil: "2026-12-28", deloadPercent: 10 }).deload).toEqual({ text: "디로드 12월 28일에 끝남 · 10% 줄이기", active: false })
        expect(main({ weightKg: 60, deloadPercent: 10 }).deload).toEqual({ text: "디로드 끝나는 날 없음 · 10% 줄이기", active: true })
        expect(JSON.stringify(main({ weightKg: 60, deloadUntil: TODAY, deloadPercent: 10 }))).not.toContain("54")
    })

    it("notices any difference between two copies", () => {
        expect(samePrescription({ ...EMPTY, weightKg: 60 }, { ...EMPTY, weightKg: 60 })).toBe(true)
        expect(samePrescription({ ...EMPTY, weightKg: 60 }, { ...EMPTY, weightKg: 60, note: "x" })).toBe(false)
        expect(samePrescription(null, EMPTY)).toBe(false)
    })
})

describe("results", () => {
    it("takes the heaviest ordinary set of a Korean day and says how many sets it left out", () => {
        const progress = progressOf([
            feedback({ actualWeightKg: 60, actualReps: 8 }),
            feedback({ actualWeightKg: 62.5, actualReps: 5 }),
            feedback({ actualWeightKg: 62.5, actualReps: 6 }),
            feedback({ actualWeightKg: 100, setType: "WARMUP" }),
            feedback({ actualWeightKg: 100, setType: "ASSISTED" }),
            feedback({ actualWeightKg: null, decision: "REJECTED" }),
            // 00:30 on the 29th in Korea, still the 28th in UTC.
            feedback({ actualWeightKg: 65, actualReps: null, recordedAt: "2026-12-28T15:30:00.000Z", decision: "MODIFIED", failed: true, pain: true }),
            feedback({ actualWeightKg: 90, recordedAt: null }),
        ])
        expect(progress.points).toEqual([
            { date: "2026-12-28", weightKg: 62.5, reps: 6 },
            { date: "2026-12-29", weightKg: 65, reps: null },
        ])
        expect(progress).toMatchObject({ total: 8, decisions: { ACCEPTED: 6, MODIFIED: 1, REJECTED: 1 }, failed: 1, formIssue: 0, pain: 1, leftOut: 2 })
        expect(progressChange(progress.points)).toBe("+2.5kg")
    })

    it("does not call one day a change", () => {
        expect(progressChange(progressOf([feedback()]).points)).toBeNull()
    })

    it("compares only when both weights exist, and never shows a machine code", () => {
        expect(describeFeedback(feedback({ actualWeightKg: 57.5 }))).toMatchObject({ weights: "추천 60kg → 실제 57.5kg", difference: "-2.5kg" })
        expect(describeFeedback(feedback({ recommendedWeightKg: null }))).toMatchObject({ weights: "추천 없음 → 실제 60kg", difference: null })
        expect(describeFeedback(feedback({ actualWeightKg: null }))).toMatchObject({ weights: "추천 60kg → 실제 기록 없음", difference: null })
        expect(describeFeedback(feedback({ reason: "TOO_HEAVY", stopReason: "기구가 없었어요" })).notes).toEqual(["멈춘 이유: 기구가 없었어요"])
    })

    it("sorts by time, with undated rows last", () => {
        const rows = [feedback({ recommendationId: "none", recordedAt: null }), feedback({ recommendationId: "old" }), feedback({ recommendationId: "new", recordedAt: "2026-12-29T01:00:00.000Z" })]
        expect(newestFirst(rows).map((row) => row.recommendationId)).toEqual(["new", "old", "none"])
    })

    it("numbers exercises the catalog does not know and keeps their ids to itself", () => {
        const names = exerciseNames(["bench", "x-1", null], new Map([["bench", "벤치프레스"]]))
        expect([...names.values()]).toEqual(["벤치프레스", "이름을 확인하지 못한 운동 1", "이름을 확인하지 못한 운동 2"])
    })
})

describe("errors and addresses", () => {
    it("tells a refusal, a lost answer and a conflict apart", () => {
        expect([403, 404].map((status) => isDenied(classifyWeightError(http(status))))).toEqual([true, true])
        expect([401, 409, 429, 500].map((status) => isDenied(classifyWeightError(http(status))))).toEqual([false, false, false, false])
        expect(classifyWeightError(http(409))).toBe("conflict")
        expect(isUnanswered(classifyWeightError({ code: "ECONNABORTED" }))).toBe(true)
        expect(isUnanswered(classifyWeightError(http(403)))).toBe(false)
    })

    it("tells a member what to do before sharing can start", () => {
        expect(startErrorText("conflict")).toContain("운동 기록을 먼저 공유해야")
        expect(startErrorText("notFound")).toContain("연결이 바뀌었을 수 있어요")
        expect(startErrorText("unauthorized")).toContain("로그인이 만료됐어요")
    })

    it("does not call a write without an answer a failure", () => {
        expect(writeErrorText("unavailable", "save")).toContain("이미 반영됐을 수 있으니")
        expect(writeErrorText("forbidden", "save")).toContain("저장하지 못했어요")
    })

    it("keeps the link id out of what the web server sees", () => {
        const href = memberWeightHref("link/ä")
        expect(new URL(href, "https://example.invalid").pathname).toBe("/trainer/weight")
        expect(linkIdOfHash(new URL(href, "https://example.invalid").hash)).toBe("link/ä")
        expect(linkIdOfHash("#member=link-a#member=link-b")).toBe("link-b")
        expect(["", "#member=", "#other=1", "#member=%E0%A4%A"].map(linkIdOfHash)).toEqual([null, null, null, null])
    })
})
