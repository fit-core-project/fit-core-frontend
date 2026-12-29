import { describe, expect, it, vi } from "vitest"
import { hasAdminRole } from "@/utils/roleHint"
import { demoProfile } from "../fixtures/demoProfile"
import profileApiClient from "@/lib/api/profile/profileApiClient"
import AxiosController from "@/lib/axios/AxiosController"

vi.mock("@/lib/axios/AxiosController", () => ({ default: { put: vi.fn() } }))

describe("account management boundaries", () => {
    it.each([null, "", "ROLE_USER", "ROLE_TRAINER", "ROLE_ADMIN_PENDING", "NOT_ROLE_ADMIN", "ROLE_USER,ROLE_ADMINISTRATOR"])(
        "hides admin navigation for %s",
        (value) => expect(hasAdminRole(value)).toBe(false),
    )

    it("accepts the existing comma-separated authorities from the server", () => {
        expect(hasAdminRole("ROLE_ADMIN")).toBe(true)
        expect(hasAdminRole("ROLE_USER,ROLE_ADMIN")).toBe(true)
    })

    it("never submits approval, status, role or consent through the profile API", async () => {
        vi.mocked(AxiosController.put).mockResolvedValue(demoProfile)
        const editable = { nickname: "러너", trainingDaysPerWeek: 3, painAreas: [], bodyCompositionSnapshot: [] }
        const request = {
            ...editable,
            roles: ["ROLE_TRAINER", "ROLE_ADMIN"],
            trainerStatus: "APPROVED",
            status: "ACTIVE",
            consentVersion: "example",
            consents: { service: true, sensitive: true, sharing: true, quality: true },
        }
        await profileApiClient.updateMe(request)
        expect(AxiosController.put).toHaveBeenCalledTimes(1)
        expect(AxiosController.put).toHaveBeenCalledWith("/api/profile/me", editable)
    })
})
