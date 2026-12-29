import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import WorkoutPlayer from "@/app/ai_routine/player/page"
import TodayWorkoutCard from "@/app/components/TodayWorkoutCard"
import ManualEntryModal from "@/app/my/nutrition/ManualEntryModal"
import RoutineReviewPage from "@/app/routine/draft/page"
import type { RoutineDraft } from "@/types/routine"
import { ACTIVE_ROUTINE_KEY, FAILED_SAVE_KEY, ROUTINE_FINAL_ID_KEY } from "@/utils/activeWorkout"
import {
    bodiesOf,
    button,
    buttons,
    countOf,
    inTurn,
    installDom,
    local,
    ME,
    mount,
    press,
    resetServer,
    server,
    status,
    text,
    timeout,
    TOKEN,
    typeInto,
    unmount,
} from "./flow-harness"

/* Records without an idempotency key: after a lost answer the server's list is read before anything is sent again. */

const nav = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }))
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: { email: "me@example.invalid" }, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))
vi.mock("@/services/exerciseService", () => ({ getExerciseCatalog: async () => [], getRecentRecord: async () => null }))
vi.mock("@dnd-kit/core", () => ({
    DndContext: ({ children }: { children: ReactNode }) => children,
    closestCenter: () => null,
    PointerSensor: class {},
    useSensor: () => null,
    useSensors: () => [],
}))
vi.mock("@dnd-kit/sortable", () => ({
    SortableContext: ({ children }: { children: ReactNode }) => children,
    useSortable: () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null, transition: undefined, isDragging: false }),
    verticalListSortingStrategy: null,
    arrayMove: (items: unknown[]) => items,
}))

const RECENT = "get /api/workouts/recent"
const WORKOUT = "post /api/workouts"
const lastPage = (content: unknown[]) => ({ content, last: true })

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    resetServer()
    auth.token = TOKEN
})
afterEach(async () => {
    await unmount()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

const block = {
    order: 1,
    exerciseId: "bench",
    exerciseName: "벤치프레스",
    exerciseRationale: "",
    prescription: [{ setIndex: 1, setType: "working", targetReps: 8, targetWeightKg: 60, targetRir: 2, targetRestSec: 0 }],
}
const draft: RoutineDraft = {
    routineDraftId: "draft-1",
    generationStatus: "success",
    statusReasonCode: "none",
    isFallback: false,
    totalEstimatedTime: 40,
    summaryTitle: "가슴 루틴",
    rationaleSummary: [],
    warnings: [],
    routineBlocks: [block],
}

describe("a meal typed by hand", () => {
    const SAVE = "post /api/diet-logs"
    const SUMMARY = "get /api/diet-logs/summary"
    const onSaved = vi.fn()
    const onClose = vi.fn()

    async function saveWithoutAnswer() {
        server[SAVE] = inTurn(timeout(), [])
        await mount(<ManualEntryModal defaultDate="2026-12-29" onSaved={onSaved} onClose={onClose} />)
        await typeInto("음식 이름", "김치찌개")
        await typeInto("칼로리", "300")
        await press("식단 저장", 2)
        expect(countOf(SAVE)).toBe(1)
        expect(text()).toContain("저장됐는지 확인이 필요해요")
        expect(buttons("식단 저장")).toHaveLength(0)
    }

    it("is not sent twice when it is already in the list", async () => {
        await saveWithoutAnswer()
        server[SUMMARY] = () => ({ items: [{ id: "1", foodName: "김치찌개", mealType: null, kcal: 300, source: "manual" }] })
        await press("기록 확인하기")
        await press("네, 저장됐어요")
        expect(countOf(SAVE)).toBe(1)
        expect([onSaved.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1])
    })

    it("can be sent again once the list was read, and refreshes the list when closed instead", async () => {
        await saveWithoutAnswer()
        server[SUMMARY] = () => ({ items: [] })
        await press("기록 확인하기")
        await press("다시 저장")
        expect(countOf(SAVE)).toBe(2)
        expect(toast.success).toHaveBeenCalledWith("식단을 저장했어요.")
        await unmount()
        vi.clearAllMocks()
        await saveWithoutAnswerAgain()
        await press("닫기")
        expect([onSaved.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1])
    })

    async function saveWithoutAnswerAgain() {
        const before = countOf(SAVE)
        server[SAVE] = inTurn(timeout())
        await mount(<ManualEntryModal defaultDate="2026-12-29" onSaved={onSaved} onClose={onClose} />)
        await typeInto("음식 이름", "김치찌개")
        await typeInto("칼로리", "300")
        await press("식단 저장")
        expect(countOf(SAVE)).toBe(before + 1)
    }

    it("stays editable after a refusal", async () => {
        server[SAVE] = inTurn(status(400))
        await mount(<ManualEntryModal defaultDate="2026-12-29" onSaved={onSaved} onClose={onClose} />)
        await typeInto("음식 이름", "김치찌개")
        await typeInto("칼로리", "300")
        await press("식단 저장")
        expect(buttons("식단 저장")).toHaveLength(1)
        expect(onClose).not.toHaveBeenCalled()
    })
})

describe("a finished workout", () => {
    const savedAs = (body: Record<string, unknown>) => ({ ...body, id: "session-1" })

    async function finishWithoutAnswer(answer: unknown = timeout()) {
        local.set(ACTIVE_ROUTINE_KEY, JSON.stringify(draft))
        local.set(ROUTINE_FINAL_ID_KEY, "final-1")
        server["get /api/workouts/prs"] = () => []
        server[WORKOUT] = inTurn(answer, {})
        await mount(<WorkoutPlayer />)
        await press("1세트 60kg 8회 완료")
        await press("적당했어요지금 강도를 유지해요", 2)
        expect(countOf(WORKOUT)).toBe(1)
    }

    it("is not sent again when the first request had arrived", async () => {
        await finishWithoutAnswer()
        expect(text()).toContain("저장됐는지 확인하지 못했어요")
        expect(text()).not.toContain("저장하지 못했어요")
        server[RECENT] = () => lastPage(bodiesOf(WORKOUT).map((body) => savedAs(body as Record<string, unknown>)))
        await press("다시 저장", 2)
        expect(countOf(RECENT)).toBe(1)
        expect(countOf(WORKOUT)).toBe(1)
        expect([local.has(FAILED_SAVE_KEY), local.has(ACTIVE_ROUTINE_KEY)]).toEqual([false, false])
        expect(toast.success).toHaveBeenCalledWith("이미 저장된 운동 기록이라 다시 보내지 않았어요.")
    })

    it("is sent again, unchanged, when the records do not have it", async () => {
        await finishWithoutAnswer(status(502))
        server[RECENT] = () => lastPage([])
        await press("다시 저장")
        expect(countOf(WORKOUT)).toBe(2)
        const [first, second] = bodiesOf(WORKOUT)
        expect(second).toEqual(first)
        expect(local.has(FAILED_SAVE_KEY)).toBe(false)
    })

    it("is kept and not sent when the records cannot be read", async () => {
        await finishWithoutAnswer()
        server[RECENT] = inTurn(status(500), {})
        for (let i = 0; i < 2; i++) {
            await press("다시 저장")
            expect(text()).toContain("운동 기록을 불러오지 못해 다시 보내지 않았어요")
        }
        expect(countOf(WORKOUT)).toBe(1)
        expect(local.has(FAILED_SAVE_KEY)).toBe(true)
    })

    it("is called refused only when the server refused it", async () => {
        await finishWithoutAnswer(status(422))
        expect(text()).toContain("서버가 이번 기록을 받지 않았어요")
    })
})

describe("a workout kept on the device", () => {
    const payload = {
        workoutDate: "2026-12-28",
        splitLabel: "가슴 루틴",
        sourceRoutineFinalId: "final-1",
        durationMin: 42,
        sets: [{ exerciseOrder: 1, exerciseId: "bench", setIndex: 1, reps: 8, weightKg: 60 }],
    }
    const session = { ...payload, id: "session-1" }

    async function openHome(recent: unknown) {
        local.set(FAILED_SAVE_KEY, JSON.stringify({ payload, reason: "auth", routineId: "final-1", programId: null, failedAt: 1, ownerSub: ME }))
        server["get /api/routines/finals"] = () => lastPage([])
        // The card itself reads the list once.
        server[RECENT] = inTurn(lastPage([]), recent)
        server[WORKOUT] = () => ({})
        await mount(<TodayWorkoutCard />)
    }

    it("is only removed when the server already has it", async () => {
        await openHome(lastPage([session]))
        await press("다시 저장", 2)
        expect(countOf(WORKOUT)).toBe(0)
        expect(local.has(FAILED_SAVE_KEY)).toBe(false)
    })

    it.each<[string, object]>([
        ["another length", { durationMin: 41 }],
        ["another day", { workoutDate: "2026-12-27" }],
        ["one other set", { sets: [{ ...payload.sets[0], reps: 9 }] }],
        ["more sets", { sets: [...payload.sets, { ...payload.sets[0], setIndex: 2 }] }],
        ["another routine", { sourceRoutineFinalId: "final-2" }],
    ])("is sent once when the server only has a workout with %s", async (_, patch) => {
        await openHome(lastPage([{ ...session, ...patch }]))
        await press("다시 저장", 2)
        expect(countOf(WORKOUT)).toBe(1)
        expect(local.has(FAILED_SAVE_KEY)).toBe(false)
    })

    it("stays when the records cannot be read", async () => {
        await openHome(status(500))
        await press("다시 저장")
        expect(countOf(WORKOUT)).toBe(0)
        expect(local.has(FAILED_SAVE_KEY)).toBe(true)
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("다시 보내지 않았어요"))
    })

    it("is found on a later page", async () => {
        await openHome(null)
        server[RECENT] = inTurn({ content: [{ ...session, workoutDate: "2026-12-29" }], last: false }, lastPage([session]))
        await press("다시 저장")
        expect(countOf(WORKOUT)).toBe(0)
        expect(local.has(FAILED_SAVE_KEY)).toBe(false)
    })
})

describe("a reviewed routine", () => {
    const FINALIZE = "post /api/routines/drafts/draft-1/finalize"
    const FINALS = "get /api/routines/finals"
    const saved = (patch: object = {}) => ({
        routineFinalId: "final-9",
        routineDraftId: "draft-1",
        targetSplitLabel: "push",
        finalRoutinePayload: { routineBlocks: [{ ...block, primaryMuscles: ["chest"] }] },
        ...patch,
    })

    async function saveWithoutAnswer() {
        local.set(ACTIVE_ROUTINE_KEY, JSON.stringify(draft))
        server[FINALIZE] = inTurn(timeout(), { routineFinalId: "final-10" })
        await mount(<RoutineReviewPage />)
        await press("루틴 저장", 2)
        expect(countOf(FINALIZE)).toBe(1)
        expect(text()).toContain("저장됐는지 확인하지 못했어요")
        expect(local.has(ROUTINE_FINAL_ID_KEY)).toBe(false)
    }

    it("uses the routine the lost request saved", async () => {
        await saveWithoutAnswer()
        server[FINALS] = () => lastPage([saved()])
        await press("루틴 저장")
        expect(countOf(FINALIZE)).toBe(1)
        expect(local.get(ROUTINE_FINAL_ID_KEY)).toBe("final-9")
        expect(text()).toContain("루틴을 저장했어요")
    })

    it("still checks first after a reload", async () => {
        await saveWithoutAnswer()
        await unmount()
        server[FINALS] = () => lastPage([saved()])
        await mount(<RoutineReviewPage />)
        await press("운동 시작")
        expect(countOf(FINALIZE)).toBe(1)
        expect(nav.push.mock.calls).toEqual([["/ai_routine/player"]])
    })

    it.each<[string, object]>([
        ["another draft", { routineDraftId: "draft-2" }],
        ["an older version of the draft", { finalRoutinePayload: { routineBlocks: [{ ...block, exerciseId: "squat" }] } }],
    ])("is sent again when only %s is saved", async (_, patch) => {
        await saveWithoutAnswer()
        server[FINALS] = () => lastPage([saved(patch)])
        await press("루틴 저장", 2)
        expect(countOf(FINALIZE)).toBe(2)
        expect(local.get(ROUTINE_FINAL_ID_KEY)).toBe("final-10")
    })

    it("is not sent while the saved routines cannot be read", async () => {
        await saveWithoutAnswer()
        server[FINALS] = inTurn(status(500))
        await press("루틴 저장")
        expect(countOf(FINALIZE)).toBe(1)
        expect(text()).toContain("저장한 루틴을 불러오지 못해 다시 보내지 않았어요")
    })

    it("does not check anything after a plain refusal", async () => {
        local.set(ACTIVE_ROUTINE_KEY, JSON.stringify(draft))
        server[FINALIZE] = inTurn(status(400), { routineFinalId: "final-10" })
        await mount(<RoutineReviewPage />)
        await press("루틴 저장")
        expect(text()).toContain("저장하지 못했어요. 다시 시도하세요.")
        await press("루틴 저장")
        expect([countOf(FINALS), countOf(FINALIZE)]).toEqual([0, 2])
        expect(button("바로 시작").disabled).toBe(false)
    })
})
