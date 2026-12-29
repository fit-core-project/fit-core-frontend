import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { generateAndCommitRoutine } from "@/app/ai_routine/generator/generateAndCommit"
import RoutineReviewPage from "@/app/routine/draft/page"
import { generateRoutine } from "@/services/aiRoutineService"
import type { RoutineBlock } from "@/types/routine"
import { ACTIVE_ROUTINE_KEY } from "@/utils/activeWorkout"
import { getKstToday } from "@/utils/date"
import { bodiesOf, buttons, installDom, local, mount, press, resetServer, sent, server, text, TOKEN, unmount } from "../flow-harness"

/* Suggested loads in the routine editor: shown, applied on request, and never saved with the routine. */

const nav = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }))
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: { email: "me@example.invalid" }, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{`${children} → ${href}`}</a> }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))
vi.mock("@/services/exerciseService", () => ({
    getExerciseCatalog: async () => [{ id: "row", nameKr: "케이블 로우", nameEn: "row", primaryMuscle: "upper-back", secondaryMuscles: [], equipment: "CABLE", tier: "A" }],
    getRecentRecord: async () => null,
}))
vi.mock("@dnd-kit/core", () => ({ DndContext: ({ children }: { children: ReactNode }) => children, closestCenter: null, PointerSensor: null, useSensor: () => null, useSensors: () => [] }))
vi.mock("@dnd-kit/sortable", () => ({
    SortableContext: ({ children }: { children: ReactNode }) => children,
    useSortable: () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null, transition: undefined, isDragging: false }),
    verticalListSortingStrategy: null,
    arrayMove: (items: unknown[]) => items,
}))

const FINALIZE = "post /api/routines/drafts/draft-1/finalize"
const recommendation = (patch: object = {}) => ({
    recommendationId: "rec-1",
    exerciseId: "bench",
    weightKg: 62.5,
    confidence: "HIGH",
    reasons: ["최근 기록이 안정적이에요."],
    exploration: false,
    recent: [{ date: "2026-12-27", weightKg: 60, reps: 8, rir: 2 }],
    blocked: false,
    receivedOn: getKstToday(),
    ...patch,
})
const set = (patch: object = {}) => ({ setIndex: 1, setType: "working", targetReps: 8, targetWeightKg: 60, targetRir: 2, targetRestSec: 90, ...patch })

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    resetServer()
    auth.token = TOKEN
    server[FINALIZE] = () => ({ routineFinalId: "final-1" })
})
afterEach(async () => {
    await unmount()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

async function open(prescription: object[]) {
    const block = { order: 1, clientBlockId: "b1", exerciseId: "bench", exerciseName: "벤치프레스", equipmentType: "BARBELL", primaryMuscles: ["chest"], exerciseRationale: "", prescription }
    const draft = { routineDraftId: "draft-1", generationStatus: "success", statusReasonCode: "none", isFallback: false, totalEstimatedTime: 40, summaryTitle: "가슴", rationaleSummary: [], warnings: [], routineBlocks: [block] }
    local.set(ACTIVE_ROUTINE_KEY, JSON.stringify(draft))
    await mount(<RoutineReviewPage />)
}
const savedBlock = () => (bodiesOf(FINALIZE)[0] as { finalRoutinePayload: { routineBlocks: RoutineBlock[] } }).finalRoutinePayload.routineBlocks[0]
const keptSets = () => (JSON.parse(local.get(ACTIVE_ROUTINE_KEY)!) as { routineBlocks: RoutineBlock[] }).routineBlocks[0].prescription
const loads = () => savedBlock().prescription.map((item) => item.targetWeightKg)

describe("suggested loads in the editor", () => {
    it("are only applied on request, and stay on this device when the routine is saved", async () => {
        await open([set({ weightRecommendation: recommendation() }), set()])
        expect(text()).toContain("추천 중량 62.5kg신뢰도 높음")
        await press("추천 중량 적용")
        expect(text()).toContain("세트에 적용돼 있어요.")
        await press("루틴 저장")
        expect(loads()).toEqual([62.5, 60])
        expect(JSON.stringify(bodiesOf(FINALIZE))).not.toMatch(/weightRecommendation|recommendationId|최근 기록이/)
        expect(keptSets()[0].weightRecommendation?.recommendationId).toBe("rec-1")
        expect(sent.filter((config) => config.url?.startsWith("/api/weight"))).toEqual([])
    })

    it("leave the planned loads alone when they are ignored", async () => {
        await open([set({ weightRecommendation: recommendation() })])
        await press("루틴 저장")
        expect(loads()).toEqual([60])
        expect(bodiesOf(FINALIZE)[0]).toMatchObject({ acceptedWithoutEdits: true, userEditSummary: [] })
    })

    it("are not copied to an added set or to another exercise", async () => {
        await open([set({ weightRecommendation: recommendation() })])
        await press("벤치프레스")
        expect(text()).toContain("최근 기록이 안정적이에요.")
        await press("세트 추가")
        await press("루틴 저장")
        expect(keptSets().map((item) => item.weightRecommendation?.recommendationId)).toEqual(["rec-1", undefined])
        await press("닫기")
        await unmount()

        await open([set({ weightRecommendation: recommendation() })])
        await press("벤치프레스")
        await press("운동 교체")
        await press("케이블 로우등 · 케이블")
        expect(text()).not.toContain("추천 중량 62.5kg")
        expect(buttons("추천 중량 적용")).toEqual([])
    })

    it("offer nothing the server advised against", async () => {
        await open([set({ weightRecommendation: recommendation({ blocked: true, reasons: ["통증 기록이 있어요."] }) })])
        expect(text()).toContain("중량을 추천하지 않는 운동이에요통증 기록이 있어요.")
        expect(text()).not.toContain("62.5kg")
        expect(buttons("추천 중량 적용")).toEqual([])
    })

    it("replace the loads the AI wrote about, on screen and in the saved routine", async () => {
        const generated = {
            routineDraftId: "draft-1",
            generationStatus: "success",
            totalEstimatedTime: 40,
            summaryTitle: "가슴",
            rationaleSummary: ["지난번 80kg에서 이어 가요.", "가슴을 먼저 해요."],
            warnings: [],
            routineBlocks: [
                {
                    order: 1,
                    exerciseId: "bench",
                    exerciseName: "벤치프레스",
                    equipmentType: "BARBELL",
                    primaryMuscles: ["chest"],
                    exerciseRationale: "80kg으로 시작해요.",
                    prescription: [set({ targetWeightKg: 62.5, weightRecommendation: recommendation({ reasons: ["TWO_SESSIONS_AT_CEILING"] }) })],
                },
            ],
        }
        // Through the real client: nothing on the way may drop the suggestions.
        server["post /api/routines/generate"] = () => generated
        const outcome = await generateAndCommitRoutine({ unavailableEquipment: [] } as never, generateRoutine, () => false)
        expect(outcome.kind).toBe("ready")
        await mount(<RoutineReviewPage />)
        expect(text()).toContain("가슴을 먼저 해요.")
        expect(text()).toContain("추천 중량 62.5kg")
        expect(text()).not.toContain("80kg")
        await press("벤치프레스")
        expect(text()).toContain("두 번 연속 목표 횟수를 여유 있게 채웠어요.")
        await press("루틴 저장")
        expect(JSON.stringify(bodiesOf(FINALIZE))).not.toContain("80kg")
        expect(loads()).toEqual([62.5])
    })

    it("say why there is none", async () => {
        await open([set({ targetWeightKg: null, weightRecommendation: recommendation({ weightKg: null, reasons: ["GAP_OVER_90_DAYS", "NO_LOAD"] }) })])
        expect(text()).toContain("추천할 중량이 없어요. 90일 넘게 쉬어 알맞은 중량을 다시 찾아야 해요.")
        expect(buttons("추천 중량 적용")).toEqual([])
    })

    it("show the way to the member's gear", async () => {
        await open([set()])
        expect(text()).toContain("내 장비와 중량 관리 → /my/equipment")
    })
})
