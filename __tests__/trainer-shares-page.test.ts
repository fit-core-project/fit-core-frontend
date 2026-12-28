import { afterEach, describe, expect, it, vi } from "vitest"
import TrainerSharesPage from "@/app/trainer/shares/page"

vi.mock("next/navigation", () => ({
    notFound: vi.fn(() => {
        throw new Error("NOT_FOUND")
    }),
}))
vi.mock("@/app/trainer/shares/SharesClient", () => ({ default: () => null }))

describe("/trainer/shares", () => {
    afterEach(() => vi.unstubAllEnvs())

    it("is a 404 by default", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        expect(() => TrainerSharesPage()).toThrow("NOT_FOUND")
    })

    it("renders when the feature is on", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect(() => TrainerSharesPage()).not.toThrow()
    })
})
