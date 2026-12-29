import { describe, expect, it } from "vitest"
import type { DietLogResponse } from "@/types/project"
import { resolveDietKcal } from "@/utils/dietKcal"
import { mealsOf, toRepeatedItems } from "@/utils/dietRepeat"
import { applyDraftEdit, draftItemToRequest } from "@/utils/quicklogDraft"
import { goAbroad } from "../abroad"

goAbroad()

const log = (extra: Partial<DietLogResponse>): DietLogResponse => ({
    id: "1",
    logDate: "2026-12-27",
    foodName: "현미밥",
    mealType: "lunch",
    loggedAt: "2026-12-27T12:10:00",
    kcal: 165,
    proteinG: 10,
    carbsG: 20,
    fatG: 5,
    source: "ai",
    ...extra,
})
const resend = (extra: Partial<DietLogResponse>) => draftItemToRequest(toRepeatedItems([log(extra)])[0], "2026-12-29")

describe("toRepeatedItems", () => {
    it.each<[string, Partial<DietLogResponse>, string]>([
        ["an analysed food whose macros add up", {}, "ai"],
        ["an analysed food whose kcal was corrected later", { kcal: 300 }, "manual"],
        ["a food table row", { source: "db", kcal: 152 }, "db"],
        ["a food table row with nothing to count", { source: "db", kcal: 0, proteinG: null, carbsG: null, fatG: null }, "manual"],
        ["a typed row", { source: "manual", kcal: 480, proteinG: null, carbsG: null, fatG: null }, "manual"],
        ["a source this app does not know", { source: "import", kcal: 99 }, "manual"],
    ])("keeps the recorded kcal of %s", (_, extra, source) => {
        const request = resend(extra)
        expect(request.source).toBe(source)
        expect(resolveDietKcal(request)).toBe(log(extra).kcal)
    })

    it.each<[string | null, number | null]>([
        ["1공기", 210],
        ["200g", 200],
        ["반 공기", null],
        [null, 150],
        [null, null],
    ])("sends the amount %s / %s as it was recorded", (amountRaw, amountG) => {
        expect(resend({ amountRaw, amountG })).toMatchObject({ amountRaw, amountG })
    })

    it("follows an edited amount, not the recorded one", () => {
        const [item] = toRepeatedItems([log({ amountRaw: "1공기", amountG: 210 })])
        expect(item).toMatchObject({ amount: 1, unit: "공기" })
        expect(draftItemToRequest(applyDraftEdit(item, { amount: 2 }), "2026-12-29")).toMatchObject({ amountRaw: "2공기", amountG: null })
        expect(draftItemToRequest(applyDraftEdit(item, { proteinG: 12, amount: 1, unit: "공기" }), "2026-12-29")).toMatchObject({ amountRaw: "1공기", amountG: 210 })
    })

    it("belongs to the new day and has no time of the old one", () => {
        expect(resend({})).toMatchObject({ logDate: "2026-12-29", loggedAt: null, mealType: "lunch" })
        // 12:00 in Korea: a record without a meal is taken for lunch.
        expect(toRepeatedItems([log({ mealType: null })], 0, new Date("2026-12-29T03:00:00Z"))[0].mealType).toBe("lunch")
    })

    it("gives every row its own key", () => {
        const keys = [...toRepeatedItems([log({}), log({ id: "2" })], 0), ...toRepeatedItems([log({})], 2)].map((item) => item.key)
        expect(new Set(keys).size).toBe(3)
    })
})

it("groups a day by meal in the order of the day", () => {
    const day = [log({ id: "a", mealType: "snack" }), log({ id: "b", mealType: null }), log({ id: "c", mealType: "breakfast" }), log({ id: "d", mealType: "snack" })]
    expect(mealsOf(day).map((group) => [group.mealType, group.logs.map((item) => item.id)])).toEqual([
        ["breakfast", ["c"]],
        ["snack", ["a", "d"]],
        [null, ["b"]],
    ])
})
