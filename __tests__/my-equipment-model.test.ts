import { describe, expect, it } from "vitest"
import { parseEquipment, parseEquipmentList } from "@/app/my/equipment/equipmentApi"
import {
    type Equipment,
    findLostCreate,
    formatWeight,
    groupByExercise,
    gymNamesOf,
    inUnit,
    knownWeight,
    MAX_WEIGHTS,
    searchExercises,
    toExercises,
    toOwnCopy,
    toUpdate,
    toWrite,
    typedWeight,
    weightRange,
    weightsSummary,
    withSaved,
} from "@/app/my/equipment/equipmentModel"

const row = (patch: Partial<Equipment> = {}): Equipment => ({
    id: "eq-1",
    gymName: "합성 헬스장",
    alias: "1번 머신",
    exerciseId: "30",
    unitKg: 5,
    weightsKg: [5, 10, 15],
    selected: true,
    sharedWithTrainer: true,
    ...patch,
})

const range = (from: string, to: string, step: string, unit: "kg" | "lbs" = "kg") => {
    const made = weightRange(from, to, step, unit)
    if (!made.ok) throw new Error(made.message)
    return made.weightsKg
}

describe("weights", () => {
    it("fills a range without floating point noise and always with the heaviest one", () => {
        expect(range("5", "20", "5")).toEqual([5, 10, 15, 20])
        expect(range("1.1", "1.7", "0.1")).toEqual([1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7])
        expect(range("5", "72", "20")).toEqual([5, 25, 45, 65, 72])
        expect(range("20", "20", "5")).toEqual([20])
    })

    it("steps in the unit on the equipment, so every lbs weight comes back as printed", () => {
        const printed = Array.from({ length: 40 }, (_, i) => (i + 1) * 5)
        const stored = range("5", "200", "5", "lbs")
        expect(stored.map((kg) => formatWeight(kg, "lbs"))).toEqual(printed.map((lbs) => `${lbs}lbs`))
        expect(stored[0]).toBe(2.27)
    })

    it.each([0.25, 1.25, 2.5, 7.5, 12.5, 44, 45, 97.5, 500])("shows %slbs again exactly as typed", (lbs) => {
        expect(formatWeight(typedWeight(String(lbs), "lbs").kg!, "lbs")).toBe(`${lbs}lbs`)
    })

    it("takes nothing below the app's own limit of 0.1kg, so no weight is stored as 0kg", () => {
        expect(typedWeight("0.1", "kg").kg).toBe(0.1)
        expect(typedWeight("0.09", "kg").kg).toBeNull()
        expect(typedWeight("0.01", "lbs").kg).toBeNull()
        expect(weightRange("5", "10", "0.01", "lbs").ok).toBe(false)
    })

    it("keeps the stored kg when only the shown unit changes", () => {
        let input = knownWeight(22.5, "kg")
        for (let i = 0; i < 20; i++) input = inUnit(inUnit(input, "lbs"), "kg")
        expect(input).toEqual({ text: "22.5", kg: 22.5 })
    })

    it.each([
        ["", "10", "5"],
        ["0", "10", "5"],
        ["5", "10", "0"],
        ["5", "501", "5"],
        ["-5", "10", "5"],
        ["20", "10", "5"],
        ["abc", "10", "5"],
        ["1", String(MAX_WEIGHTS + 1), "1"],
    ])("refuses %s to %s by %s", (from, to, step) => {
        expect(weightRange(from, to, step, "kg").ok).toBe(false)
    })

    it("sums up what is there and invents nothing for what is not", () => {
        expect(weightsSummary(row(), "kg")).toBe("5–15kg · 3개 · 5kg 단위")
        expect(weightsSummary(row({ weightsKg: [20], unitKg: null }), "kg")).toBe("20kg · 1개")
        expect(weightsSummary(row({ weightsKg: [], unitKg: null }), "kg")).toBe("중량 목록 없음")
    })
})

describe("writes", () => {
    it("copies only what describes the equipment", () => {
        const source = row()
        const copy = toOwnCopy(source)
        expect(copy).toEqual({
            gymName: "합성 헬스장",
            alias: "1번 머신",
            exerciseId: "30",
            unitKg: 5,
            weightsKg: [5, 10, 15],
            selected: false,
            sharedWithTrainer: false,
        })
        expect(copy.weightsKg).not.toBe(source.weightsKg)
    })

    it("sends no id and no field that is not in the contract", () => {
        const body = toWrite({ ...row(), ownerId: "someone", note: "x" } as Equipment)
        expect(Object.keys(body).sort()).toEqual(["alias", "exerciseId", "gymName", "selected", "sharedWithTrainer", "unitKg", "weightsKg"])
    })

    it("changes one thing at a time and leaves the selection to the server", () => {
        const rest = { gymName: "합성 헬스장", alias: "1번 머신", exerciseId: "30", unitKg: 5, weightsKg: [5, 10, 15], sharedWithTrainer: true }
        expect(toUpdate(row(), {})).toStrictEqual(rest)
        expect(toUpdate(row(), { sharedWithTrainer: false })).toStrictEqual({ ...rest, sharedWithTrainer: false })
        expect(toUpdate(row(), { gymName: "새 이름" })).toStrictEqual({ ...rest, gymName: "새 이름" })
    })

    it("recognizes a lost registration by its names among the new rows only", () => {
        const write = toOwnCopy(row())
        const known = new Set(["eq-1"])
        expect(findLostCreate(write, known, [row()])).toBeNull()
        expect(findLostCreate(write, known, [row(), row({ id: "eq-2", alias: "1번  머신 ", weightsKg: [5.01] })])?.id).toBe("eq-2")
        expect(findLostCreate(write, known, [row({ id: "eq-2", exerciseId: "98" })])).toBeNull()
        expect(findLostCreate(write, known, [row({ id: "eq-2", gymName: "다른 곳" })])).toBeNull()
    })
})

describe("the list", () => {
    it("moves the selection within one exercise only", () => {
        const items = [row(), row({ id: "eq-2", selected: false }), row({ id: "eq-3", exerciseId: "98" })]
        const next = withSaved(items, row({ id: "eq-2" }))
        expect(Object.fromEntries(next.map((item) => [item.id, item.selected]))).toEqual({ "eq-1": false, "eq-2": true, "eq-3": true })
    })

    it("groups by exercise with the one in use first, and leaves the given list alone", () => {
        const items = [row({ id: "b", selected: false, alias: "나" }), row({ id: "a", selected: true, alias: "하" }), row({ id: "c", exerciseId: "98" })]
        const before = structuredClone(items)
        const groups = groupByExercise(items, (id) => ({ "30": "벤치프레스", "98": "스쿼트" })[id] ?? "")
        expect(groups.map((group) => [group.exerciseId, group.items.map((item) => item.id)])).toEqual([
            ["30", ["a", "b"]],
            ["98", ["c"]],
        ])
        expect(items).toEqual(before)
    })

    it("lists every gym once and none without a name", () => {
        expect(gymNamesOf([row({ gymName: "나" }), row({ gymName: "가" }), row({ gymName: "나" }), row({ gymName: "" })])).toEqual(["가", "나"])
    })
})

describe("the exercise catalog", () => {
    const catalog = [
        { id: 30, nameKr: "벤치프레스", nameEn: "Bench Press", primaryMuscle: "chest", equipment: "BARBELL" },
        { id: "98", nameKr: "", nameEn: "Back Squat", primaryMuscle: "quadriceps", equipment: "BARBELL" },
        { id: null, nameKr: "아이디 없음" },
        { id: "1" },
        null,
    ]

    it("uses string ids and skips rows that cannot be picked", () => {
        expect(toExercises(catalog).map(({ id, name }) => [id, name])).toEqual([
            ["30", "벤치프레스"],
            ["98", "Back Squat"],
        ])
        expect(() => toExercises("<html></html>")).toThrow()
    })

    it.each([
        ["벤치", ["30"]],
        ["가슴", ["30"]],
        ["SQUAT", ["98"]],
        ["bench 가슴", ["30"]],
        ["", ["30", "98"]],
        ["없는 운동", []],
    ])("finds %s", (query, ids) => {
        expect(searchExercises(toExercises(catalog), query).map((item) => item.id)).toEqual(ids)
    })
})

describe("the server's answer", () => {
    it("keeps the contract's fields only, sorted and without duplicates", () => {
        expect(parseEquipment({ ...row({ weightsKg: [15, 5, 10, 5] }), userId: "someone", createdAt: "2026-12-29" })).toEqual(row())
    })

    it("accepts a row without a step", () => {
        expect(parseEquipment({ ...row(), unitKg: null }).unitKg).toBeNull()
        expect(parseEquipment({ ...row(), unitKg: undefined }).unitKg).toBeNull()
    })

    it.each<[string, unknown]>([
        ["a page", "<html></html>"],
        ["no share flag", { ...row(), sharedWithTrainer: undefined }],
        ["a share flag that is no boolean", { ...row(), sharedWithTrainer: "false" }],
        ["a numeric id", { ...row(), id: 1 }],
        ["no exercise", { ...row(), exerciseId: "" }],
        ["weights as text", { ...row(), weightsKg: ["5"] }],
        ["a negative weight", { ...row(), weightsKg: [-5] }],
        ["no weights field", { ...row(), weightsKg: null }],
        ["a step as text", { ...row(), unitKg: "5" }],
    ])("does not guess at %s", (_name, data) => {
        expect(() => parseEquipment(data)).toThrow("[Trainer Contract]")
        expect(() => parseEquipmentList([data])).toThrow("[Trainer Contract]")
    })

    it("does not read an envelope as an empty list", () => {
        expect(() => parseEquipmentList({ data: [] })).toThrow()
        expect(parseEquipmentList([])).toEqual([])
    })
})
