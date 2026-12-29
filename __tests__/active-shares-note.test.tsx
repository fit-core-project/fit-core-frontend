import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest"
import ActiveSharesNote from "@/app/components/ActiveSharesNote"
import { goAbroad } from "./abroad"
import { countOf, installDom, mount, resetServer, sent, server, status, text, TOKEN, unmount } from "./flow-harness"

/* The home page says what a trainer can see and until when, and never guesses. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: null, logout: vi.fn() }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const LINKS = "get /api/trainer/links"
const mineOf = (linkId: string) => `get /api/trainer/shares/links/${linkId}`
const link = (linkId: string, partnerAlias: string) => ({ linkId, partnerAlias, createdAt: "2026-12-01T00:00:00Z" })
const share = (id: string, expiresAt: string) => ({
    shareId: id,
    itemType: "DIET",
    itemId: id,
    approvedAt: "2026-12-28T05:00:00Z",
    expiresAt,
    content: { date: "2026-12-28", minutes: null, exercises: null, food: null },
})

goAbroad()
beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-28T14:00:00+09:00"))
    resetServer()
    auth.token = TOKEN
    server[LINKS] = () => [link("link-1", "김코치")]
})
afterEach(async () => {
    await unmount()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

it("names the trainer, the number and the last day in Korea", async () => {
    // 16:00 UTC is already the 27th in Korea, and still the 26th on this device.
    server[mineOf("link-1")] = () => [share("a", "2027-01-26T16:00:00Z"), share("b", "2027-01-27T05:00:00Z")]
    await mount(<ActiveSharesNote />)
    expect(text()).toBe("김코치 트레이너와 기록 2개 공유 중1월 27일까지 보여요.")
})

it("says when the first and the last one end, and leaves out what has ended", async () => {
    server[mineOf("link-1")] = () => [share("b", "2027-01-27T05:00:00Z"), share("a", "2027-01-05T05:00:00Z"), share("old", "2026-12-28T04:00:00Z")]
    await mount(<ActiveSharesNote />)
    expect(text()).toContain("기록 2개 공유 중")
    expect(text()).toContain("1월 5일부터 차례로 끝나고, 마지막은 1월 27일까지 보여요")
})

it("adds up several trainers", async () => {
    server[LINKS] = () => [link("link-1", "김코치"), link("link-2", "박코치"), link("link-3", "최코치")]
    server[mineOf("link-1")] = () => [share("a", "2027-01-27T05:00:00Z")]
    server[mineOf("link-2")] = () => [share("b", "2027-01-27T05:00:00Z"), share("c", "2027-01-27T05:00:00Z")]
    server[mineOf("link-3")] = () => []
    await mount(<ActiveSharesNote />)
    expect(text()).toContain("트레이너 2명과 기록 3개 공유 중")
})

it.each<[string, () => void]>([
    ["nothing is shared", () => (server[mineOf("link-1")] = () => [])],
    ["there is no trainer", () => (server[LINKS] = () => [])],
    ["one of the lists cannot be read", () => {
        server[LINKS] = () => [link("link-1", "김코치"), link("link-2", "박코치")]
        server[mineOf("link-1")] = () => [share("a", "2027-01-27T05:00:00Z")]
        server[mineOf("link-2")] = () => {
            throw status(500)
        }
    }],
])("says nothing when %s", async (_, given) => {
    given()
    await mount(<ActiveSharesNote />)
    expect(countOf(LINKS)).toBe(1)
    expect(text()).toBe("")
})

it.each(["TRAINER", "ADMIN"])("does not ask for the links of a %s, who shares nothing here", async (role) => {
    server["get /api/trainer/me"] = () => ({ role, applicationStatus: "NONE" })
    await mount(<ActiveSharesNote />)
    expect(countOf("get /api/trainer/me")).toBe(1)
    expect(countOf(LINKS)).toBe(0)
    expect(text()).toBe("")
})

it("asks nothing when signed out or while trainers are switched off", async () => {
    auth.token = null
    await mount(<ActiveSharesNote />)
    await unmount()
    auth.token = TOKEN
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "false")
    await mount(<ActiveSharesNote />)
    expect(sent).toHaveLength(0)
    expect(text()).toBe("")
})
