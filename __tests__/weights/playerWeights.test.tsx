import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import WorkoutPlayer from "@/app/ai_routine/player/page"
import type { RoutineDraft } from "@/types/routine"
import { ACTIVE_ROUTINE_KEY, PLAYER_PROGRESS_KEY, ROUTINE_FINAL_ID_KEY } from "@/utils/activeWorkout"
import { bodiesOf, button, buttons, countOf, held, inTurn, installDom, local, mount, press, resetServer, sent, server, settle, status, text, timeout, TOKEN, typeInto, unmount } from "../flow-harness"

/* The running workout with load suggestions, on the real axios instance. All data is synthetic and nothing leaves the process. */

const nav = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: { email: "me@example.invalid" }, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{`${children} → ${href}`}</a> }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))
vi.mock("@/services/exerciseService", () => ({ getExerciseCatalog: async () => [], getRecentRecord: async () => null }))

const RECOMMEND = "post /api/weight/recommend"
const FEEDBACK = "post /api/weight/feedback"
const WORKOUT = "post /api/workouts"
const FIRST = { exerciseId: "bench", exerciseName: "벤치프레스", setIndex: 1, targetReps: 8, targetRir: 2 }

const answer = (patch: object = {}) => ({
    recommendationId: "rec-1",
    exerciseId: "bench",
    weightKg: 62.5,
    confidence: "MEDIUM",
    reasons: ["최근 세 번 모두 목표 횟수를 채웠어요.", "TREND_UP"],
    exploration: false,
    recent: [{ date: "2026-12-27", weightKg: 60, reps: 8, rir: 2 }],
    version: "1",
    blocked: false,
    ...patch,
})
const set = (patch: object = {}) => ({ setIndex: 1, setType: "working", targetReps: 8, targetWeightKg: 60, targetRir: 2, targetRestSec: 0, ...patch })
const routine = (patch: object = {}) =>
    ({
        routineDraftId: "draft-1",
        summaryTitle: "가슴 루틴",
        totalEstimatedTime: 40,
        routineBlocks: [{ order: 1, exerciseId: "bench", exerciseName: "벤치프레스", equipmentType: "BARBELL", primaryMuscles: ["chest"], exerciseRationale: "", prescription: [set(), set()], ...patch }],
    }) as unknown as RoutineDraft

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    resetServer()
    auth.token = TOKEN
    server["get /api/workouts/prs"] = () => []
    server[WORKOUT] = () => ({})
    server[RECOMMEND] = () => answer()
    server[FEEDBACK] = (config) => JSON.parse(config.data as string)
})
afterEach(async () => {
    await unmount()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

async function open(patch?: object) {
    local.set(ACTIVE_ROUTINE_KEY, JSON.stringify(routine(patch)))
    local.set(ROUTINE_FINAL_ID_KEY, "final-1")
    await mount(<WorkoutPlayer />)
}
const planned = (index: number, load = "60kg") => `세트 ${index} 완료 · ${load} × 8`
const finish = () => press("적당했어요지금 강도를 유지해요")
const weightCalls = () => sent.filter((config) => config.url?.startsWith("/api/weight"))
const savedSets = () => (bodiesOf(WORKOUT)[0] as { sets: Record<string, unknown>[] }).sets

describe("a suggested load", () => {
    it("is shown with its grounds and changes nothing by itself", async () => {
        local.set("fitcore_doms_data", JSON.stringify({ chest: 2 }))
        local.set("fitcore_pain_areas", JSON.stringify(["quadriceps"]))
        await open()
        // Neither the soreness nor the pain areas of the condition check are sent along.
        expect(bodiesOf(RECOMMEND)).toEqual([FIRST])
        for (const words of ["62.5kg", "신뢰도 보통", "최근 세 번 모두 목표 횟수를 채웠어요."]) expect(text()).toContain(words)
        expect(text()).not.toContain("TREND_UP")
        expect(button(planned(1)).disabled).toBe(false)
        await press("추천 근거")
        expect(text()).toContain("12월 27일60kg × 8회 · 여유 2회")
        expect(text()).toContain("내 장비와 중량 관리 → /my/equipment")
    })

    it("is applied and taken back on request", async () => {
        await open()
        await press("62.5kg 적용")
        expect(buttons(planned(1, "62.5kg"))).toHaveLength(1)
        expect(text()).toContain("62.5kg 추천을 적용했어요")
        await press("되돌리기")
        expect(buttons(planned(1))).toHaveLength(1)
        expect(countOf(RECOMMEND)).toBe(1)
    })

    it("follows the sets that were done, and reports them after the workout is saved", async () => {
        server[RECOMMEND] = inTurn(answer(), answer({ recommendationId: "rec-2", weightKg: 60 }))
        await open()
        await press("62.5kg 적용")
        await press("여유 1회")
        await press("자세가 흐트러졌어요")
        await press(planned(1, "62.5kg"))
        expect(bodiesOf(RECOMMEND)).toEqual([
            FIRST,
            { ...FIRST, setIndex: 2, previousSets: [{ weightKg: 62.5, reps: 8, rir: 1, formIssue: true, setType: "WORKING" }] },
        ])
        await press("쓰지 않기")
        await press("무거워 보여요")
        await press(planned(2, "62.5kg"))
        expect(countOf(FEEDBACK)).toBe(0)
        await finish()
        expect(text()).toContain("기록을 저장했어요")
        const done = { actualWeightKg: 62.5, actualReps: 8, setType: "WORKING" }
        expect(bodiesOf(FEEDBACK)).toEqual([
            { ...done, recommendationId: "rec-1", decision: "ACCEPTED", actualRir: 1, formIssue: true },
            { ...done, recommendationId: "rec-2", decision: "REJECTED", reason: "무거워 보여요" },
        ])
        // The RIR the member gave, then none: the plan is not what happened. Everything else is saved as before.
        expect(savedSets().map(({ weightKg, rir }) => [weightKg, rir])).toEqual([[62.5, 1], [62.5, null]])
    })

    it("is there during the rest, for the next set", async () => {
        await open({ prescription: [set({ targetRestSec: 90 }), set()] })
        await press(planned(1))
        expect(text()).toContain("휴식")
        await press("62.5kg 적용")
        expect(text()).toContain("62.5kg × 8회")
    })

    it("lets the member look for the load when there is little history", async () => {
        server[RECOMMEND] = () => answer({ exploration: true, confidence: "LOW", reasons: [] })
        await open()
        expect(text()).toContain("탐색")
        await press("62.5kg 시험해 보기")
        expect(buttons(planned(1, "62.5kg"))).toHaveLength(1)
    })

    it("names no number when the server has none", async () => {
        server[RECOMMEND] = () => answer({ weightKg: null, exploration: true, reasons: [], recent: [] })
        await open()
        expect(text()).toContain("아직 추천할 중량이 없어요")
        expect([...buttons("쓰지 않기"), ...buttons("지금 중량 그대로")]).toEqual([])
    })

    it("tells the shared demo account why there is no number, not that something failed", async () => {
        server[RECOMMEND] = () => answer({ recommendationId: null, weightKg: null, confidence: "LOW", reasons: ["NO_HISTORY"], exploration: true, recent: [] })
        await open({ prescription: [set({ targetWeightKg: null })] })
        expect(text()).toContain("아직 이 운동의 기록이 없어요.")
        expect(text()).not.toContain("NO_HISTORY")
        expect(buttons("다시 받기")).toEqual([])
    })

    it("survives a reload together with the member's answers", async () => {
        await open()
        await press("62.5kg 적용")
        await press("여유 0회")
        await unmount()
        await mount(<WorkoutPlayer />)
        expect(text()).toContain("62.5kg 추천을 적용했어요")
        expect(button("여유 0회").getAttribute("aria-pressed")).toBe("true")
        expect(countOf(RECOMMEND)).toBe(1)
    })

    it("is not asked for bodyweight sets or without a login", async () => {
        await open({ equipmentType: "BODYWEIGHT", prescription: [set({ targetWeightKg: null })] })
        expect([weightCalls().length, buttons("자세가 흐트러졌어요").length]).toEqual([0, 0])
        await unmount()
        auth.token = null
        await open()
        expect([weightCalls().length, buttons("추천 근거").length]).toEqual([0, 0])
    })
})

describe("the workout without suggestions", () => {
    it.each<[string, unknown]>([
        ["a server error", status(500)],
        ["no answer in time", timeout()],
        ["a refused login", {}],
        ["an answer that does not say whether it is blocked", answer({ blocked: undefined })],
        ["an answer for another exercise", answer({ exerciseId: "squat" })],
    ])("goes on and is saved after %s", async (_, broken) => {
        server[RECOMMEND] = inTurn(broken)
        await open()
        expect(text()).toContain("지금은 중량 추천을 받을 수 없어요")
        await press(planned(1))
        await press(planned(2))
        // One failure is enough: nothing is asked again by itself.
        expect(countOf(RECOMMEND)).toBe(1)
        await finish()
        expect(text()).toContain("기록을 저장했어요")
        expect(countOf(FEEDBACK)).toBe(0)
        expect(auth.logout).not.toHaveBeenCalled()
    })

    it("asks again only when the member wants to", async () => {
        server[RECOMMEND] = inTurn(status(503), answer())
        await open()
        await press("다시 받기")
        expect(countOf(RECOMMEND)).toBe(2)
        expect(text()).toContain("62.5kg")
    })

    it("treats a 401 as no suggestion, so it cannot end the login", async () => {
        await open()
        const { validateStatus, timeout: limit } = weightCalls()[0]
        expect([200, 401, 403, 500].map((code) => validateStatus!(code))).toEqual([true, true, false, false])
        expect(limit).toBe(10_000)
    })

    it("is saved even when the results cannot be reported, which are tried once", async () => {
        server[FEEDBACK] = inTurn(status(500))
        await open()
        await press("62.5kg 적용")
        await press(planned(1, "62.5kg"))
        await press("지금 중량 그대로")
        await press(planned(2, "62.5kg"))
        await finish()
        expect(text()).toContain("기록을 저장했어요")
        expect([countOf(WORKOUT), countOf(FEEDBACK)]).toEqual([1, 1])
    })

    it("reports nothing about a workout that is thrown away", async () => {
        await open()
        await press("62.5kg 적용")
        await press(planned(1, "62.5kg"))
        await press("운동 나가기")
        await press("저장하지 않고 나가기")
        expect(countOf(FEEDBACK)).toBe(0)
        expect(local.has(PLAYER_PROGRESS_KEY)).toBe(false)
    })

    it("ignores an answer for a set that is already done", async () => {
        const late = held()
        server[RECOMMEND] = inTurn(late.answer(), answer({ recommendationId: "rec-2", weightKg: 65 }))
        await open()
        await press(planned(1))
        late.resolve(answer())
        await settle()
        expect(text()).toContain("65kg")
        expect(text()).not.toContain("62.5kg")
    })

    it("ignores an answer that arrives after another account signed in", async () => {
        const late = held()
        server[RECOMMEND] = late.answer
        await open()
        const other = `${TOKEN.split(".")[0]}.${Buffer.from(JSON.stringify({ sub: "other@example.invalid" })).toString("base64url")}.sig`
        local.set("auth-storage", JSON.stringify({ state: { token: other } }))
        late.resolve(answer())
        await settle()
        expect(text()).not.toContain("62.5kg")
    })
})

describe("safety", () => {
    it("offers no load the server advised against, also for the next set", async () => {
        server[RECOMMEND] = () => answer({ blocked: true, reasons: ["최근 실패가 이어졌어요."] })
        await open()
        expect(text()).toContain("이 운동은 지금 중량을 추천하지 않아요최근 실패가 이어졌어요.")
        expect(text()).not.toContain("62.5kg")
        await press(planned(1))
        expect(text()).toContain("이 운동은 지금 중량을 추천하지 않아요")
        expect(countOf(RECOMMEND)).toBe(1)
        await press("여기서 운동 마치기")
        expect(text()).toContain("운동을 끝낼까요?")
    })

    it("stops at pain without sending it, and can be corrected", async () => {
        await open()
        await press("62.5kg 적용")
        await press("통증이 있어요")
        expect(text()).toContain("통증이 느껴지면 바로 멈추세요")
        await press("통증 표시 지우기")
        expect(text()).toContain("62.5kg 추천을 적용했어요")
        await press("통증이 있어요")
        await press(planned(1, "62.5kg"))
        expect(countOf(RECOMMEND)).toBe(1)
        await press(planned(2, "62.5kg"))
        await finish()
        expect(bodiesOf(FEEDBACK)).toHaveLength(1)
        expect(JSON.stringify([bodiesOf(RECOMMEND), bodiesOf(FEEDBACK), savedSets()])).not.toContain("pain")
    })

    it("does not suggest a load for a part the profile protects", async () => {
        local.set("fitcore_pain_areas", JSON.stringify(["chest"]))
        await open()
        expect(text()).toContain("통증 부위로 등록한 곳을 쓰는 운동이에요")
        expect(weightCalls()).toEqual([])
    })
})

describe("today's condition", () => {
    const SORE = "근육통 3, 0은 없음 5는 매우 심함"

    it("is sent only after the member agreed, and only what was answered", async () => {
        await open()
        await press("오늘 컨디션 반영하기")
        expect(button("동의하고 반영하기").disabled).toBe(true)
        await press("피곤함")
        await press(SORE)
        await press("반영하지 않기")
        expect(bodiesOf(RECOMMEND)).toEqual([FIRST])

        await press("오늘 컨디션 반영하기")
        // What was not agreed to is gone.
        expect(button("피곤함").getAttribute("aria-pressed")).toBe("false")
        await press("피곤함")
        await press(SORE)
        await press("통증 없음")
        await typeInto("어젯밤 수면", "6.5")
        expect(countOf(RECOMMEND)).toBe(1)
        await press("동의하고 반영하기")
        expect(bodiesOf(RECOMMEND)[1]).toEqual({ ...FIRST, readiness: "LOW", sleepHours: 6.5, doms: 3, pain: false })

        await press("컨디션 반영 중 · 바꾸기")
        expect(text()).toContain("이미 보낸 내용은 서버에서 지워지지 않아요.")
        await press("그만 보내고 이 기기에서 지우기")
        expect(bodiesOf(RECOMMEND)[2]).toEqual(FIRST)
        expect(local.get(PLAYER_PROGRESS_KEY)).not.toContain("readiness")
    })

    it("stops the suggestions for a part that hurts, and reports pain once agreed", async () => {
        await open()
        await press("62.5kg 적용")
        await press("되돌리기")
        await press("오늘 컨디션 반영하기")
        await press("가슴")
        await press("동의하고 반영하기")
        expect(text()).toContain("오늘 통증이 있다고 답했어요")
        expect(countOf(RECOMMEND)).toBe(1)
        await press("컨디션 답변 바꾸기")
        await press("가슴")
        await press("좋음")
        await press("동의하고 반영하기")
        await press("62.5kg 적용")
        await press("통증이 있어요")
        await press(planned(1, "62.5kg"))
        await press(planned(2, "62.5kg"))
        await finish()
        expect(bodiesOf(FEEDBACK)).toEqual([{ recommendationId: "rec-1", decision: "ACCEPTED", actualWeightKg: 62.5, actualReps: 8, setType: "WORKING", pain: true }])
    })

    it("does not accept impossible sleep", async () => {
        await open()
        await press("오늘 컨디션 반영하기")
        await press("보통")
        await typeInto("어젯밤 수면", "30")
        expect(button("동의하고 반영하기").disabled).toBe(true)
        expect(text()).toContain("0~24시간으로 적어 주세요.")
    })
})
