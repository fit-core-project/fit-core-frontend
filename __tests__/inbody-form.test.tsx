import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { BodyCompositionEditPage } from "@/app/my/body-composition/BodyCompositionEditPage"
import type { BodyComposition } from "@/types/project"
import { goAbroad } from "./abroad"
import { buttons, focusedField, fold, installDom, isUnfolded, mount, press, resetServer, submit, text, typeInto, unmount, valueOf } from "./flow-harness"

/* The three values everybody has come first, nothing folded away can block a save unseen, and leaving asks once. */

const EXTRA = "다른 측정값과 기기 적기"
const ASK = "입력한 내용을 버릴까요?"
const onCancel = vi.fn()
const onSave = vi.fn<(value: BodyComposition) => Promise<void>>(async () => {})

const open = (initialValue?: BodyComposition) =>
    mount(
        <BodyCompositionEditPage
            records={initialValue ? [initialValue] : []}
            editingIndex={initialValue ? 0 : undefined}
            initialValue={initialValue}
            onCancel={onCancel}
            onSave={onSave}
        />,
    )

goAbroad()
beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-28T14:00:00+09:00"))
    resetServer()
})
afterEach(async () => {
    await unmount()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    onCancel.mockClear()
    onSave.mockClear()
})

describe("the fields", () => {
    it("start with weight, muscle and body fat, and fold the rest away", async () => {
        await open()
        const order = ["측정일", "체중", "골격근량", "체지방률", EXTRA, "체지방량", "제지방량", "내장지방 레벨", "허리엉덩이비율", "측정 기기·출처"]
        const places = order.map((label) => text().indexOf(label))
        expect(places).not.toContain(-1)
        expect(places).toEqual([...places].sort((a, b) => a - b))
        expect(isUnfolded(EXTRA)).toBe(false)
    })

    it("are saved as before", async () => {
        await open()
        await typeInto("체중", "72.5")
        await submit()
        expect(onSave.mock.calls).toEqual([[{ measuredAt: "2026-12-28", bodyWeightKg: 72.5 }]])
    })

    it("are unfolded when the record has one of them", async () => {
        await open({ measuredAt: "2026-12-20", bodyWeightKg: 72, visceralFatLevel: 7 })
        expect(isUnfolded(EXTRA)).toBe(true)
        expect(valueOf("내장지방 레벨")).toBe("7")
    })

    it("say how many are filled in while folded, and are saved all the same", async () => {
        await open()
        await fold(EXTRA, true)
        await typeInto("체지방량", "14.2")
        expect(text()).not.toContain("1개 입력함")
        await fold(EXTRA, false)
        expect(text()).toContain("1개 입력함")
        await submit()
        expect(onSave.mock.calls).toEqual([[{ measuredAt: "2026-12-28", bodyFatMassKg: 14.2 }]])
    })

    it("unfold and take the focus when one of them stops the save", async () => {
        await open()
        await typeInto("체중", "72.5")
        await fold(EXTRA, true)
        await typeInto("체지방량", "500")
        await fold(EXTRA, false)
        await submit()
        expect(onSave).not.toHaveBeenCalled()
        expect(isUnfolded(EXTRA)).toBe(true)
        expect(focusedField()).toBe("bodyFatMassKg")
    })

    it("stay folded when the mistake is elsewhere", async () => {
        await open()
        await typeInto("체중", "7000")
        await submit()
        expect(onSave).not.toHaveBeenCalled()
        expect(isUnfolded(EXTRA)).toBe(false)
        expect(focusedField()).toBe("bodyWeightKg")
    })
})

describe("cancelling", () => {
    it("leaves at once when nothing was entered", async () => {
        await open()
        await press("취소")
        expect(onCancel).toHaveBeenCalledTimes(1)
    })

    it("leaves at once when the entry was taken back", async () => {
        await open()
        await typeInto("체중", "72")
        await typeInto("체중", "")
        await press("취소")
        expect(onCancel).toHaveBeenCalledTimes(1)
    })

    it("asks first when something would be lost, and keeps it on request", async () => {
        await open()
        await typeInto("체중", "72")
        await press("취소")
        expect(onCancel).not.toHaveBeenCalled()
        expect(text()).toContain(ASK)
        await press("계속 입력하기")
        expect(text()).not.toContain(ASK)
        expect(valueOf("체중")).toBe("72")

        await press("취소")
        await press("버리고 나가기")
        expect(onCancel).toHaveBeenCalledTimes(1)
        expect(onSave).not.toHaveBeenCalled()
    })

    it("says that the stored record stays when an edit is dropped", async () => {
        await open({ measuredAt: "2026-12-20", bodyWeightKg: 72 })
        await press("취소")
        expect(onCancel).toHaveBeenCalledTimes(1)
        await typeInto("체중", "71")
        await press("취소")
        expect(text()).toContain("원래 기록은 그대로 남아요")
        expect(buttons("버리고 나가기")).toHaveLength(1)
    })
})
