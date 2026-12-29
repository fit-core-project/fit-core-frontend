import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { OFFLINE_MESSAGE, readOnlineStatus, serverOnlineStatus, subscribeOnlineStatus } from "../../components/OfflineBanner"

describe("online status store (OfflineBanner)", () => {
    it("reads navigator.onLine and treats a missing navigator as online", () => {
        expect(readOnlineStatus({ onLine: true })).toBe(true)
        expect(readOnlineStatus({ onLine: false })).toBe(false)
        expect(readOnlineStatus(undefined)).toBe(true)
    })

    it("server snapshot is online so SSR never renders the banner", () => {
        expect(serverOnlineStatus()).toBe(true)
    })

    it("subscribes to online/offline events and unsubscribes both", () => {
        const target = new EventTarget()
        const onChange = vi.fn()
        const unsubscribe = subscribeOnlineStatus(onChange, target as unknown as Window)

        target.dispatchEvent(new Event("offline"))
        target.dispatchEvent(new Event("online"))
        expect(onChange).toHaveBeenCalledTimes(2)

        unsubscribe()
        target.dispatchEvent(new Event("offline"))
        target.dispatchEvent(new Event("online"))
        expect(onChange).toHaveBeenCalledTimes(2)
    })

    it("is a no-op without a window", () => {
        const unsubscribe = subscribeOnlineStatus(vi.fn(), undefined)
        expect(() => unsubscribe()).not.toThrow()
    })

    it("uses the agreed Korean copy, which warns about unsaved changes", () => {
        expect(OFFLINE_MESSAGE).toBe("인터넷 연결이 끊겼어요. 저장하지 않은 내용은 사라질 수 있으니 화면을 닫지 말고, 연결되면 다시 시도해 주세요.")
    })
})

describe("the page shown when the app is opened without a connection (fit-core-sw.js)", () => {
    const source = readFileSync("public/fit-core-sw.js", "utf8")
    const fetchOnline = vi.fn()

    /** Runs the real worker file. Undefined means the request was left to the browser. */
    async function handle(url: string, request: object = {}): Promise<Response | undefined> {
        let onFetch!: (event: object) => void
        const self = { location: { origin: "https://app.example.invalid" }, addEventListener: (_: string, run: typeof onFetch) => (onFetch = run) }
        new Function("self", "fetch", source)(self, fetchOnline)
        let answer: Promise<Response> | undefined
        onFetch({ request: { mode: "navigate", method: "GET", url: `https://app.example.invalid${url}`, ...request }, respondWith: (value: Promise<Response>) => (answer = value) })
        return answer
    }

    beforeEach(() => void fetchOnline.mockReset().mockRejectedValue(new TypeError("Failed to fetch")))

    it("warns about unsaved changes and never says that they are kept", async () => {
        const answer = await handle("/ai_routine/player")
        const page = await answer!.text()
        expect(page).toContain("저장하지 않은 내용은 남아 있지 않을 수 있으니")
        expect(page).not.toMatch(/남아 있어요|남아 있으니|보관|안전|지켜|그대로/)
    })

    it("still stores nothing and only answers for page loads", async () => {
        const answer = await handle("/")
        expect([answer!.status, answer!.headers.get("Cache-Control")]).toEqual([503, "no-store"])
        expect(source).not.toMatch(/\bcaches\b|indexedDB/)
        for (const [url, request] of [["/api/workouts", {}], ["/oauth2/redirect", {}], ["/", { mode: "cors" }], ["/", { method: "POST" }]] as const) {
            expect(await handle(url, request)).toBeUndefined()
        }
        const online = new Response("page")
        fetchOnline.mockResolvedValue(online)
        expect(await handle("/")).toBe(online)
    })
})
