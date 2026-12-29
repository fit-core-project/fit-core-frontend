import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useCareRoster } from "@/app/trainer/members/useCareRoster"
import { held, installDom, mount, settle, showTab, text, unmount } from "./flow-harness"

const read = vi.hoisted(() => vi.fn())
vi.mock("@/app/trainer/members/careApi", () => ({ default: { getRoster: read } }))
const noop = () => {}
function TestRoster() {
    const state = useCareRoster("trainer", noop)
    return <p>{state.data?.members[0]?.name ?? "empty"}</p>
}
async function change(visibility: "visible" | "hidden") {
    Object.defineProperty(document, "visibilityState", { value: visibility, configurable: true })
    await showTab()
}
beforeEach(installDom)
afterEach(async () => {
    await unmount()
    vi.unstubAllGlobals()
    read.mockReset()
})

it("hides roster aggregates across tab switches until the trainer gets fresh permission", async () => {
    const next = held()
    read.mockResolvedValueOnce({ members: [{ name: "old" }] }).mockReturnValueOnce(next.answer())
    await mount(<TestRoster />)
    expect(text()).toContain("old")
    await change("hidden")
    expect(text()).not.toContain("old")
    expect(read).toHaveBeenCalledTimes(1)
    await change("visible")
    expect(text()).not.toContain("old")
    next.resolve({ members: [] })
    await settle()
    expect(text()).toBe("empty")
    expect(read).toHaveBeenCalledTimes(2)
})
