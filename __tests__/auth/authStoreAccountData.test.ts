import { beforeEach, describe, expect, it, vi } from "vitest"
import { parseFailedSave } from "@/utils/activeWorkout"

class MemoryStorage {
    private map = new Map<string, string>()
    get length() {
        return this.map.size
    }
    key(i: number) {
        return [...this.map.keys()][i] ?? null
    }
    getItem(key: string) {
        return this.map.has(key) ? (this.map.get(key) as string) : null
    }
    setItem(key: string, value: string) {
        this.map.set(key, String(value))
    }
    removeItem(key: string) {
        this.map.delete(key)
    }
    clear() {
        this.map.clear()
    }
}

const local = new MemoryStorage()
const session = new MemoryStorage()
vi.stubGlobal("localStorage", local)
vi.stubGlobal("sessionStorage", session)
vi.stubGlobal("window", { localStorage: local, sessionStorage: session })

const A = "0b6f1c1e-3a52-4c0e-9d0a-5b1f0f6c7a01"
const B = "7f2d9b34-11aa-4e6b-8c55-2f7f3f0d9b02"
const EMAIL = "a@x.com"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (uid: string | undefined, sub = EMAIL, extra: Record<string, unknown> = {}) =>
    [encode({ alg: "none" }), encode({ sub, uid, auth: "ROLE_USER", exp: Math.floor(Date.now() / 1000) + 3600, ...extra }), "sig"].join(".")

const { useAuthStore } = await import("@/store/authStore")
const { bindAccountLogin, confirmWorkoutOwnership, readFailedSaveOffer, workoutOwnershipFor, writeOwnedFailedSave } = await import(
    "@/utils/accountScopedStorage"
)

const FAILED = JSON.stringify({ payload: { workoutDate: "2026-11-17", sets: [{ setIndex: 1 }] }, reason: "auth", routineId: "final-1" })

function seedWorkout() {
    local.setItem("fitcore_active_routine", JSON.stringify({ routineDraftId: "d1", routineBlocks: [] }))
    local.setItem("fitcore_routine_final_id", "final-1")
    local.setItem("fitcore_split_label", "push")
    local.setItem("fitcore_player_progress", JSON.stringify({ routineId: "final-1", checkedSets: ["0-0"], startedAt: 1, rest: null }))
    local.setItem("fitcore_program_context", JSON.stringify({ programId: "p", programItemId: "i", routineFinalId: "final-1" }))
    local.setItem("fitcore_failed_workout_save", FAILED)
}
const store = (value: string) => local.setItem("auth-storage", JSON.stringify({ state: { token: value, user: null }, version: 0 }))

describe("auth store and account-scoped device data", () => {
    beforeEach(() => {
        useAuthStore.setState({ token: null, user: null })
        bindAccountLogin(null, null)
        local.clear()
        session.clear()
    })

    it("keeps the login as the shown email and the uid as the id", () => {
        useAuthStore.getState().setToken(token(A.toUpperCase(), "Me@X.com"))
        expect(useAuthStore.getState().user).toMatchObject({ id: A, email: "Me@X.com" })
    })

    it("logout + same-account login keeps the in-progress workout; the supplement chat is cleared on logout", () => {
        useAuthStore.getState().setToken(token(A))
        seedWorkout()
        session.setItem("fitcore_supplement_chat_v1", "[]")
        useAuthStore.getState().logout()
        expect(local.getItem("fitcore_active_routine")).not.toBeNull()
        expect(local.getItem("fitcore_player_progress")).not.toBeNull()
        expect(local.getItem("fitcore_failed_workout_save")).not.toBeNull()
        expect(session.getItem("fitcore_supplement_chat_v1")).toBeNull()

        // The same account also after its address changed.
        useAuthStore.getState().setToken(token(A, "new@x.com"))
        expect(local.getItem("fitcore_active_routine")).not.toBeNull()
        expect(local.getItem("fitcore_routine_final_id")).toBe("final-1")
        expect(local.getItem("fitcore_program_context")).not.toBeNull()
        expect(local.getItem("fitcore_failed_workout_save")).not.toBeNull()
    })

    it.each([["another address", "b@x.com"], ["the same address, after rejoining", EMAIL]])(
        "a different account's login clears the workout, the backup and the chat (%s)",
        (_name, sub) => {
            useAuthStore.getState().setToken(token(A))
            seedWorkout()
            session.setItem("fitcore_supplement_chat_v1", "[]")
            useAuthStore.getState().setToken(token(B, sub))
            expect(local.getItem("fitcore_active_routine")).toBeNull()
            expect(local.getItem("fitcore_failed_workout_save")).toBeNull()
            expect(session.getItem("fitcore_supplement_chat_v1")).toBeNull()
            expect(local.getItem("fitcore_account_owner")).toBe(B)
        },
    )

    it("does not give data owned by an email to a new account with that email", () => {
        local.setItem("fitcore_account_owner", EMAIL)
        seedWorkout()
        useAuthStore.getState().setToken(token(A))
        expect([local.getItem("fitcore_active_routine"), local.getItem("fitcore_account_owner")]).toEqual([null, A])
    })

    it("withdrawal clears the account's workout data and owner", () => {
        useAuthStore.getState().setToken(token(A))
        seedWorkout()
        useAuthStore.getState().logout({ withdrawn: true })
        expect(local.getItem("fitcore_active_routine")).toBeNull()
        expect(local.getItem("fitcore_failed_workout_save")).toBeNull()
        expect(local.getItem("fitcore_account_owner")).toBeNull()
    })

    it("the workout screens, which pass the email, read and write under the uid", () => {
        useAuthStore.getState().setToken(token(A))
        seedWorkout()
        expect([workoutOwnershipFor(EMAIL), workoutOwnershipFor(A), workoutOwnershipFor("b@x.com")]).toEqual(["own", "own", "other"])
        // A save refused with 401 is written after the logout.
        useAuthStore.getState().logout()
        writeOwnedFailedSave(parseFailedSave(FAILED)!, EMAIL)
        expect(JSON.parse(local.getItem("fitcore_failed_workout_save")!).ownerSub).toBe(A)
        expect(readFailedSaveOffer(EMAIL)?.needsConfirm).toBe(false)
    })

    it("never offers a backup stamped with an email", () => {
        useAuthStore.getState().setToken(token(A))
        local.setItem("fitcore_failed_workout_save", JSON.stringify({ ...JSON.parse(FAILED), ownerSub: EMAIL }))
        expect(readFailedSaveOffer(EMAIL)).toBeNull()
    })

    it("a login without a usable uid owns nothing and takes nothing", () => {
        useAuthStore.getState().setToken(token(A))
        seedWorkout()
        for (const uid of [undefined, "", EMAIL]) {
            useAuthStore.getState().setToken(token(uid))
            expect(useAuthStore.getState().user?.id).toBeNull()
            expect([local.getItem("fitcore_account_owner"), workoutOwnershipFor(EMAIL)]).toEqual([A, "other"])
        }
    })

    it("a stored session tags untagged data with its uid", async () => {
        seedWorkout()
        store(token(A))
        await useAuthStore.persist.rehydrate()
        expect([local.getItem("fitcore_account_owner"), workoutOwnershipFor(EMAIL)]).toEqual([A, "own"])
    })

    it("a stored session takes over data tagged with its email only after the member confirms", async () => {
        local.setItem("fitcore_account_owner", EMAIL)
        seedWorkout()
        store(token(A))
        await useAuthStore.persist.rehydrate()
        expect([local.getItem("fitcore_account_owner"), workoutOwnershipFor(EMAIL)]).toEqual([A, "unconfirmed"])
        confirmWorkoutOwnership(EMAIL)
        expect(workoutOwnershipFor(EMAIL)).toBe("own")
    })

    it("a stored session leaves data tagged with someone else alone", async () => {
        local.setItem("fitcore_account_owner", "b@x.com")
        seedWorkout()
        store(token(A))
        await useAuthStore.persist.rehydrate()
        expect([local.getItem("fitcore_account_owner"), workoutOwnershipFor(EMAIL)]).toEqual(["b@x.com", "other"])
    })
})

describe("what the removed demo login left behind", () => {
    const demo = token(undefined, "demo@fit-core.local", { demo: true, auth: "ROLE_ADMIN" })

    beforeEach(() => {
        useAuthStore.setState({ token: null, user: null })
        local.clear()
        session.clear()
    })

    it("is not accepted as a login and changes nothing", () => {
        useAuthStore.getState().setToken(token(A))
        seedWorkout()
        expect(() => useAuthStore.getState().setToken(demo)).toThrow()
        expect(useAuthStore.getState().user?.id).toBe(A)
        expect(local.getItem("fitcore_active_routine")).not.toBeNull()
    })

    it("is signed out when stored, with its sample workout, and says why on /login", async () => {
        seedWorkout()
        local.setItem("fitcore_demo_mode", "true")
        store(demo)
        await useAuthStore.persist.rehydrate()
        expect([useAuthStore.getState().token, JSON.parse(local.getItem("auth-storage")!).state.token]).toEqual([null, null])
        expect([local.getItem("fitcore_active_routine"), local.getItem("fitcore_demo_mode")]).toEqual([null, null])
        expect(session.getItem("fitcore_sign_in_notice")).toBe("demo")
    })

    it("does not take a real account's workout along", async () => {
        local.setItem("fitcore_demo_profile", "{}")
        seedWorkout()
        store(token(A))
        await useAuthStore.persist.rehydrate()
        expect([useAuthStore.getState().user?.id, local.getItem("fitcore_demo_profile")]).toEqual([A, null])
        expect(local.getItem("fitcore_active_routine")).not.toBeNull()
    })

    it("returns a workout the demo had set aside only to the uid that owns it", () => {
        const aside = (owner: string) =>
            local.setItem("fitcore_demo_set_aside", JSON.stringify({ owner, items: { fitcore_active_routine: '{"routineBlocks":[]}' } }))
        aside(A)
        useAuthStore.getState().setToken(token(A))
        expect(local.getItem("fitcore_active_routine")).not.toBeNull()
        local.clear()
        aside(EMAIL)
        useAuthStore.getState().setToken(token(A))
        expect([local.getItem("fitcore_active_routine"), local.getItem("fitcore_demo_set_aside")]).toEqual([null, null])
    })
})
