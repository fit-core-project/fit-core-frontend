import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { movedBlock } from "@/app/routine/draft/draftEditing"
import RoutineReviewPage from "@/app/routine/draft/page"
import type { RoutineBlock } from "@/types/routine"
import { ACTIVE_ROUTINE_KEY } from "@/utils/activeWorkout"
import { bodiesOf, button, buttons, focusedName, installDom, local, mount, press, resetServer, server, text, TOKEN, unmount } from "../flow-harness"

/* Reordering the exercises of a routine draft with buttons, so it works without dragging: keyboard, switch, screen reader. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: { email: "me@example.invalid" }, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))
vi.mock("@/services/exerciseService", () => ({ getExerciseCatalog: async () => [], getRecentRecord: async () => null }))
vi.mock("@dnd-kit/core", () => ({ DndContext: ({ children }: { children: ReactNode }) => children, closestCenter: null, PointerSensor: null, useSensor: () => null, useSensors: () => [] }))
vi.mock("@dnd-kit/sortable", () => ({
    SortableContext: ({ children }: { children: ReactNode }) => children,
    useSortable: () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null, transition: undefined, isDragging: false }),
    verticalListSortingStrategy: null,
    arrayMove: (items: unknown[]) => items,
}))

const FINALIZE = "post /api/routines/drafts/draft-1/finalize"
const NAMES = ["벤치프레스", "스쿼트", "데드리프트"]
const blockOf = (exerciseName: string, index: number, weight = 60): RoutineBlock => ({
    order: index + 1,
    clientBlockId: `b${index + 1}`,
    exerciseId: `exercise-${index + 1}`,
    exerciseName,
    exerciseRationale: "",
    prescription: [{ setIndex: 1, setType: "working", targetReps: 8, targetWeightKg: weight + index * 10, targetRir: 2, targetRestSec: 90 }],
})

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
})

async function open(names = NAMES) {
    const routineBlocks = names.map((name, index) => blockOf(name, index))
    local.set(
        ACTIVE_ROUTINE_KEY,
        JSON.stringify({ routineDraftId: "draft-1", generationStatus: "success", statusReasonCode: "none", isFallback: false, totalEstimatedTime: 40, summaryTitle: "전신", rationaleSummary: [], warnings: [], routineBlocks }),
    )
    await mount(<RoutineReviewPage />)
}
/** The names in the order they stand on the page. */
const shown = () => [...NAMES].sort((a, b) => text().indexOf(`${a}1세트`) - text().indexOf(`${b}1세트`))
const saved = () => bodiesOf(FINALIZE)[0] as { acceptedWithoutEdits: boolean; userEditSummary: string[]; finalRoutinePayload: { routineBlocks: RoutineBlock[] } }
const isUnavailable = (name: string) => button(name).getAttribute("aria-disabled") === "true"

describe("moving an exercise with the arrow buttons", () => {
    it("changes the list and what is saved, sets and weights included", async () => {
        await open()
        expect(shown()).toEqual(["벤치프레스", "스쿼트", "데드리프트"])
        await press("데드리프트 위로 옮기기")
        expect(shown()).toEqual(["벤치프레스", "데드리프트", "스쿼트"])
        await press("벤치프레스 아래로 옮기기")
        expect(shown()).toEqual(["데드리프트", "벤치프레스", "스쿼트"])

        await press("루틴 저장")
        const { finalRoutinePayload, acceptedWithoutEdits, userEditSummary } = saved()
        expect(finalRoutinePayload.routineBlocks.map((block) => [block.order, block.exerciseId, block.prescription[0].targetWeightKg])).toEqual([
            [1, "exercise-3", 80],
            [2, "exercise-1", 60],
            [3, "exercise-2", 70],
        ])
        expect([acceptedWithoutEdits, userEditSummary]).toEqual([false, ["운동 순서 변경"]])
    })

    it("counts as no edit when the exercise is moved back", async () => {
        await open()
        await press("스쿼트 위로 옮기기")
        await press("스쿼트 아래로 옮기기")
        await press("루틴 저장")
        expect([saved().acceptedWithoutEdits, saved().userEditSummary]).toEqual([true, []])
    })

    it("keeps the focus on the pressed button, also at the end of the list", async () => {
        await open()
        await press("데드리프트 위로 옮기기")
        expect(focusedName()).toBe("데드리프트 위로 옮기기")
        expect(text()).toContain("데드리프트, 3개 중 2번째로 옮겼어요.")
        await press("데드리프트 위로 옮기기")
        expect(text()).toContain("데드리프트, 3개 중 1번째로 옮겼어요.")
        expect(focusedName()).toBe("데드리프트 위로 옮기기")
        // Unavailable, but not `disabled`: a disabled button cannot hold the focus.
        expect([isUnavailable("데드리프트 위로 옮기기"), button("데드리프트 위로 옮기기").disabled]).toEqual([true, false])
    })

    it("does nothing beyond the ends", async () => {
        await open()
        expect([isUnavailable("벤치프레스 위로 옮기기"), isUnavailable("벤치프레스 아래로 옮기기")]).toEqual([true, false])
        expect([isUnavailable("데드리프트 위로 옮기기"), isUnavailable("데드리프트 아래로 옮기기")]).toEqual([false, true])
        await press("벤치프레스 위로 옮기기")
        await press("데드리프트 아래로 옮기기")
        expect(shown()).toEqual(NAMES)
        expect(text()).not.toContain("옮겼어요")
    })

    it("offers real buttons in the tab order, and no handle that only works with a pointer", async () => {
        await open()
        for (const name of NAMES) {
            for (const way of ["위로", "아래로"]) {
                const arrow = button(`${name} ${way} 옮기기`)
                expect([arrow.getAttribute("type") ?? arrow.type, arrow.getAttribute("tabindex")]).toEqual(["button", null])
            }
            expect(buttons(`${name} 순서 바꾸기`)).toEqual([])
        }
    })

    it("is not offered for a single exercise", async () => {
        await open(["벤치프레스"])
        expect([...buttons("벤치프레스 위로 옮기기"), ...buttons("벤치프레스 아래로 옮기기")]).toEqual([])
        expect(text()).not.toContain("화살표")
    })
})

describe("movedBlock", () => {
    const blocks = NAMES.map((name, index) => blockOf(name, index))

    it("numbers the list again and leaves the old one alone", () => {
        const before = structuredClone(blocks)
        const moved = movedBlock(blocks, "b1", 1)
        expect(moved.map((block) => [block.clientBlockId, block.order])).toEqual([["b2", 1], ["b1", 2], ["b3", 3]])
        expect(blocks).toEqual(before)
    })

    it.each([
        ["the first one up", "b1", -1],
        ["the last one down", "b3", 1],
        ["one that is gone", "b9", 1],
    ] as const)("returns the same list for %s", (_, id, step) => {
        expect(movedBlock(blocks, id, step)).toBe(blocks)
    })
})
