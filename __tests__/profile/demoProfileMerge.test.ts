import { describe, expect, it } from "vitest"
import { demoProfile, mergeProfileUpdate } from "../fixtures/demoProfile"

describe("mergeProfileUpdate (what the BE merge does with the fields the client sends)", () => {
    it("keeps stored values for undefined or null keys", () => {
        const merged = mergeProfileUpdate(
            { ...demoProfile, nickname: "헬린이", birthDate: "1995-03-02" },
            { goalType: "strength", birthDate: undefined }
        )
        expect(merged.goalType).toBe("strength")
        expect(merged.nickname).toBe("헬린이")
        expect(merged.birthDate).toBe("1995-03-02")
    })

    it("drops role, approval and consent fields from an ordinary profile update", () => {
        const extra = {
            nickname: "러너",
            roles: ["ROLE_ADMIN"],
            status: "BANNED",
            trainerStatus: "APPROVED",
            consents: { quality: true, sensitive: true },
        }
        expect(mergeProfileUpdate(demoProfile, extra)).toEqual({ ...demoProfile, nickname: "러너" })
    })

    it("clears a list when an empty array is sent", () => {
        const merged = mergeProfileUpdate({ ...demoProfile, painAreas: [{ area: "knee", note: "" }] }, { painAreas: [] })
        expect(merged.painAreas).toEqual([])
    })
})
