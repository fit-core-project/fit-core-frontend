import { beforeEach, expect, it, vi } from "vitest"
import PersonaBoundary from "@/components/persona/PersonaBoundary"
import { has, installDom, mount, names, press, screen } from "./sandbox-pt-dom"

/* What a tab of an old test role shows instead of the app. */

const page = vi.hoisted(() => ({ mode: "owner", release: vi.fn(), watched: 0 }))
vi.mock("@/lib/persona/page", () => ({
    OWNER_PAGE: { mode: "owner" },
    getPersonaPage: () => (page.mode === "owner" ? OWNER : ENDED),
    returnToOwner: page.release,
    watchPersona: () => {
        page.watched++
        return () => void page.watched--
    },
}))
const OWNER = { mode: "owner" }
const ENDED = { mode: "ended" }

installDom()
beforeEach(() => {
    page.mode = "owner"
    page.release.mockClear()
})

const app = (
    <PersonaBoundary>
        <p>THE APP</p>
    </PersonaBoundary>
)

it("shows the app and nothing else in an ordinary tab", async () => {
    await mount(app)
    expect([screen(), names(), page.watched]).toEqual(["THE APP", [], 1])
})

it("shows nothing of the app in a quarantined tab, and goes on only when the button is pressed", async () => {
    page.mode = "ended"
    await mount(app)
    expect(screen()).not.toContain("THE APP")
    expect(screen()).toContain("더 이상 쓰지 않는 화면이에요")
    expect([has("내 계정으로 계속하기"), names().length, page.release.mock.calls.length]).toEqual([true, 1, 0])
    await press("내 계정으로 계속하기")
    expect(page.release).toHaveBeenCalledTimes(1)
})
