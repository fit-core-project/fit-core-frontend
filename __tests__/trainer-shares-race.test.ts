import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import ApprovalForm from "@/app/trainer/shares/ApprovalForm"
import ConsentForm from "@/app/trainer/shares/ConsentForm"
import MemberShares from "@/app/trainer/shares/MemberShares"
import ReceivedShares from "@/app/trainer/shares/ReceivedShares"
import ShareContentView from "@/app/trainer/shares/ShareContentView"
import type {
    MemberShare,
    ReceivedShare,
    ReceivedShareDetail,
    ShareConsent,
    ShareContent,
    ShareItemType,
    SharePreview,
} from "@/app/trainer/shares/sharesApi"

/**
 * Answers arriving in an unlucky order. The real components run on a small hook runtime, because the existing
 * tests use no DOM library: every request stays open until the test answers it, so each order is exact.
 */
const runtime = vi.hoisted(() => {
    type Deps = readonly unknown[] | undefined
    type Cell = { value?: unknown; set?: unknown; deps?: Deps; cleanup?: () => void }
    type Screen = { cells: Cell[]; cursor: number; effects: (() => void)[]; dirty: boolean; closed: boolean }
    let rendering: Screen | null = null

    const slot = () => {
        if (!rendering) throw new Error("A hook ran outside a render")
        const screen = rendering
        const index = screen.cursor++
        const isNew = index === screen.cells.length
        if (isNew) screen.cells.push({})
        return { screen, cell: screen.cells[index], isNew }
    }
    const changed = (before: Deps, after: Deps) =>
        !before || !after || before.length !== after.length || before.some((value, i) => !Object.is(value, after[i]))

    const useState = (initial?: unknown) => {
        const { screen, cell, isNew } = slot()
        if (isNew) {
            cell.value = typeof initial === "function" ? initial() : initial
            cell.set = (update: unknown) => {
                if (screen.closed) return
                const next = typeof update === "function" ? update(cell.value) : update
                if (Object.is(next, cell.value)) return
                cell.value = next
                screen.dirty = true
            }
        }
        return [cell.value, cell.set]
    }
    const useRef = (initial?: unknown) => {
        const { cell, isNew } = slot()
        if (isNew) cell.value = { current: initial }
        return cell.value
    }
    const remember = (create: () => unknown, deps?: Deps) => {
        const { cell, isNew } = slot()
        if (isNew || changed(cell.deps, deps)) {
            cell.value = create()
            cell.deps = deps
        }
        return cell.value
    }
    const useCallback = (callback: unknown, deps?: Deps) => remember(() => callback, deps)
    const useEffect = (effect: () => (() => void) | undefined, deps?: Deps) => {
        const { screen, cell, isNew } = slot()
        if (!isNew && !changed(cell.deps, deps)) return
        cell.deps = deps
        screen.effects.push(() => {
            cell.cleanup?.()
            cell.cleanup = effect()
        })
    }

    const mount = (component: () => unknown) => {
        const screen: Screen = { cells: [], cursor: 0, effects: [], dirty: true, closed: false }
        let tree: unknown = null
        const update = () => {
            for (let round = 0; screen.dirty; round++) {
                if (round > 25) throw new Error("The component keeps updating itself")
                screen.dirty = false
                screen.cursor = 0
                rendering = screen
                try {
                    tree = component()
                } finally {
                    rendering = null
                }
                screen.effects.splice(0).forEach((run) => run())
            }
        }
        update()
        return {
            update,
            tree: () => tree,
            unmount: () => {
                screen.closed = true
                screen.cells.forEach((cell) => cell.cleanup?.())
            },
        }
    }
    return { hooks: { useState, useRef, useMemo: remember, useCallback, useEffect }, mount }
})

vi.mock("react", async (importOriginal) => ({ ...(await importOriginal<object>()), ...runtime.hooks }))
vi.mock("@/lib/axios/AxiosController", () => ({
    default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))
vi.mock("@/components/ui", () => ({
    Button: "Button",
    ButtonLink: "ButtonLink",
    EmptyState: "EmptyState",
    Notice: "Notice",
    Section: "Section",
    Sheet: "Sheet",
    Skeleton: "Skeleton",
    Surface: "Surface",
}))
vi.mock("@/app/coaching/coachingLogic", () => ({ coachingThreadHref: () => "/coaching" }))
vi.mock("@/app/trainer/shares/RecordPicker", () => ({ default: "RecordPicker" }))

// ---- Requests the test answers by hand ----

type Method = "get" | "post" | "put" | "delete"
type Request = { method: Method; url: string; resolve: (value?: unknown) => void; reject: (reason: unknown) => void }

const http = AxiosController as unknown as Record<Method, ReturnType<typeof vi.fn>>
let waiting: Request[] = []

/** Takes the oldest unanswered request to this address. */
function take(method: Method, url: string): Request {
    const index = waiting.findIndex((request) => request.method === method && request.url === url)
    if (index < 0) {
        throw new Error(`No open ${method} ${url}. Open: ${waiting.map((r) => `${r.method} ${r.url}`).join(", ") || "none"}`)
    }
    return waiting.splice(index, 1)[0]
}

const httpError = (status: number, code?: string) => ({ response: { status, data: { code } } })
const networkError = () => new Error("socket closed")

// ---- The screen ----

type ElementNode = { type: unknown; props: Record<string, unknown> }
type Mounted = ReturnType<typeof runtime.mount>

const isElement = (node: unknown): node is ElementNode => typeof node === "object" && node !== null && "props" in node

/** Everything on screen. What is inside a closed sheet is not. */
function elements(node: unknown): ElementNode[] {
    if (Array.isArray(node)) return node.flatMap(elements)
    if (!isElement(node)) return []
    if (node.type === "Sheet" && !node.props.open) return []
    return [node, ...elements(node.props.action), ...elements(node.props.children), ...elements(node.props.footer)]
}

function text(node: unknown): string {
    if (Array.isArray(node)) return node.map(text).join("")
    if (typeof node === "string" || typeof node === "number") return String(node)
    return isElement(node) ? text(node.props.children) : ""
}

let mounted: Mounted | null = null
let visibility: "visible" | "hidden" = "visible"
let visibilityListeners = new Set<() => void>()

const screen = () => {
    if (!mounted) throw new Error("Nothing is mounted")
    return mounted
}
const all = (type: unknown) => elements(screen().tree()).filter((element) => element.type === type)
const labelOf = (button: ElementNode) => String(button.props["aria-label"] ?? text(button.props.children)).trim()
const buttons = (label: string) => all("Button").filter((button) => labelOf(button) === label)

/**
 * Lets every answered request reach the component, and the component react to it. setImmediate also runs after
 * all pending promises, but does not wait for a timer tick (about 15ms on Windows) and is not part of the fake clock.
 */
async function settle() {
    for (let round = 0; round < 3; round++) {
        await new Promise<void>((resolve) => setImmediate(resolve))
        screen().update()
    }
}

/** From here on time only passes in `pass`. Call it before the screen is shown. */
function startClock(now: string) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date(now) })
}

/**
 * The same clock, which also runs the 15 second check of an open detail. `startClock` leaves that interval standing,
 * so its tests see only the requests an expiry itself makes.
 */
function startClockWithChecks(now: string | number) {
    vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
        now: new Date(now),
    })
}

async function pass(ms: number) {
    vi.advanceTimersByTime(ms)
    await settle()
}

async function show(component: () => unknown) {
    mounted = runtime.mount(component)
    await settle()
}

async function press(label: string, index = 0) {
    const button = buttons(label)[index]
    if (!button) throw new Error(`No "${label}" button. On screen: ${all("Button").map(labelOf).join(", ") || "none"}`)
    if (button.props.disabled || button.props.loading) throw new Error(`"${label}" cannot be pressed now`)
    ;(button.props.onClick as () => void)()
    await settle()
}

async function answer(request: Request, value?: unknown) {
    request.resolve(value)
    await settle()
}

async function fail(request: Request, reason: unknown) {
    request.reject(reason)
    await settle()
}

async function setVisibility(next: "visible" | "hidden") {
    visibility = next
    visibilityListeners.forEach((listener) => listener())
    await settle()
}

async function leaveAndReturn() {
    await setVisibility("hidden")
    await setVisibility("visible")
}

beforeEach(() => {
    waiting = []
    visibility = "visible"
    visibilityListeners = new Set()
    for (const method of ["get", "post", "put", "delete"] as const) {
        http[method].mockImplementation(
            (url: string) =>
                new Promise((resolve, reject) => {
                    waiting.push({ method, url, resolve, reject })
                }),
        )
    }
    vi.stubGlobal("document", {
        get visibilityState() {
            return visibility
        },
        addEventListener: (type: string, listener: () => void) => {
            if (type === "visibilitychange") visibilityListeners.add(listener)
        },
        removeEventListener: (type: string, listener: () => void) => {
            if (type === "visibilitychange") visibilityListeners.delete(listener)
        },
    })
})

afterEach(() => {
    mounted?.unmount()
    mounted = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
})

// ---- Synthetic data ----

const link = { linkId: "link-1", partnerAlias: "튼튼", createdAt: "2026-12-01T00:00:00Z" }
const approvedAt = "2026-12-01T00:00:00Z"
const expiresAt = "2026-12-31T00:00:00Z"
const laterExpiresAt = "2027-01-05T00:00:00Z"
const SHARE_LIFE = Date.parse(expiresAt) - Date.parse(approvedAt)
const MINUTE = 60_000
const content =(minutes: number): ShareContent => ({ date: null, minutes, exercises: null, food: null })

describe("trainer: a detail never outlives its share", () => {
    const LIST = "/api/trainer/shares/received/link-1"
    const row = (shareId: string, itemType: ShareItemType): ReceivedShare => ({ shareId, itemType, date: null, approvedAt, expiresAt })
    const detail = (shareId: string, itemType: ShareItemType, minutes: number): ReceivedShareDetail => ({
        shareId,
        itemType,
        approvedAt,
        expiresAt,
        content: content(minutes),
    })
    const A = row("a", "ROUTINE")
    const B = row("b", "WORKOUT")
    const OPEN_A = "루틴 보기"
    const OPEN_B = "운동 기록 보기"
    const shownMinutes = () => all(ShareContentView).map((view) => (view.props.content as ShareContent).minutes)

    const start = async (rows: ReceivedShare[]) => {
        await show(() => ReceivedShares({ link }))
        await answer(take("get", LIST), rows)
    }

    it("shows a detail and keeps it while its share is still listed", async () => {
        await start([A])
        await leaveAndReturn()
        const list = take("get", LIST)
        await press(OPEN_A)
        await answer(take("get", `${LIST}/a`), detail("a", "ROUTINE", 11))
        expect(shownMinutes()).toEqual([11])
        await answer(list, [A, B])
        expect(shownMinutes()).toEqual([11])
    })

    it("ignores a detail requested before the window was left", async () => {
        await start([A])
        await press(OPEN_A)
        const early = take("get", `${LIST}/a`)
        await leaveAndReturn()
        await answer(early, detail("a", "ROUTINE", 11))
        expect(shownMinutes()).toEqual([])
        await answer(take("get", LIST), [])
        expect(shownMinutes()).toEqual([])
        expect(all("EmptyState")).toHaveLength(1)
    })

    it("closes an open detail when the refreshed list no longer has its share", async () => {
        await start([A, B])
        await leaveAndReturn()
        const list = take("get", LIST)
        await press(OPEN_A)
        await answer(take("get", `${LIST}/a`), detail("a", "ROUTINE", 11))
        await answer(list, [B])
        expect(shownMinutes()).toEqual([])
        expect(buttons(OPEN_A)).toHaveLength(0)
        expect(buttons(OPEN_B)).toHaveLength(1)
    })

    it("does not show a detail that arrives after the list dropped its share", async () => {
        await start([A, B])
        await leaveAndReturn()
        const list = take("get", LIST)
        await press(OPEN_A)
        await answer(list, [B])
        await answer(take("get", `${LIST}/a`), detail("a", "ROUTINE", 11))
        expect(shownMinutes()).toEqual([])
        // The screen stays usable for what is still shared.
        await press(OPEN_B)
        await answer(take("get", `${LIST}/b`), detail("b", "WORKOUT", 22))
        expect(shownMinutes()).toEqual([22])
    })

    it("lets neither the answer nor the failure of a dropped request touch the next one", async () => {
        await start([A, B])
        for (const finish of [
            (early: Request) => answer(early, detail("a", "ROUTINE", 11)),
            (early: Request) => fail(early, networkError()),
        ]) {
            await press(OPEN_A)
            const early = take("get", `${LIST}/a`)
            await leaveAndReturn()
            await answer(take("get", LIST), [A, B])
            await press(OPEN_B)
            await finish(early)
            expect(shownMinutes()).toEqual([])
            expect(all("Notice")).toHaveLength(0)
            expect(buttons(OPEN_B)[0].props.loading).toBe(true)
            await answer(take("get", `${LIST}/b`), detail("b", "WORKOUT", 22))
            expect(shownMinutes()).toEqual([22])
        }
    })

    it("does not bring an ended share back from an older list", async () => {
        await start([A, B])
        await leaveAndReturn()
        const older = take("get", LIST)
        await press(OPEN_A)
        await fail(take("get", `${LIST}/a`), httpError(404))
        expect(buttons(OPEN_A)).toHaveLength(0)
        await answer(older, [A, B])
        expect(buttons(OPEN_A)).toHaveLength(0)
        await answer(take("get", LIST), [B])
        expect(buttons(OPEN_A)).toHaveLength(0)
        expect(buttons(OPEN_B)).toHaveLength(1)
    })

    it("clears every row when opening one reveals that the connection ended", async () => {
        await start([A, B])
        await press(OPEN_A)
        await fail(take("get", `${LIST}/a`), httpError(404))
        await fail(take("get", LIST), httpError(404))
        expect(buttons(OPEN_B)).toHaveLength(0)
        expect(all("Notice")[0].props.title).toBe("공유받은 기록을 확인하지 못했어요")
    })

    it("does not pop a detail open after a failed refresh is retried", async () => {
        await start([A])
        await leaveAndReturn()
        const list = take("get", LIST)
        await press(OPEN_A)
        await fail(list, networkError())
        await answer(take("get", `${LIST}/a`), detail("a", "ROUTINE", 11))
        await press("다시 불러오기")
        await answer(take("get", LIST), [A])
        expect(shownMinutes()).toEqual([])
        expect(buttons(OPEN_A)).toHaveLength(1)
    })

    // The whole 30 days pass, because a single browser timer cannot hold them and would fire at once.
    it.each([
        ["with a zone", expiresAt],
        ["without a zone, which the contract reads as UTC", expiresAt.replace("Z", "")],
    ])("closes an open detail the moment its share expires (%s)", async (_, end) => {
        startClock(approvedAt)
        await start([{ ...A, expiresAt: end }, { ...B, expiresAt: laterExpiresAt }])
        await press(OPEN_A)
        await answer(take("get", `${LIST}/a`), { ...detail("a", "ROUTINE", 11), expiresAt: end })
        await pass(SHARE_LIFE - 1)
        expect(shownMinutes()).toEqual([11])
        expect(waiting).toEqual([])
        await pass(1)
        expect(shownMinutes()).toEqual([])
        await answer(take("get", LIST), [{ ...B, expiresAt: laterExpiresAt }])
        expect(buttons(OPEN_A)).toHaveLength(0)
        expect(buttons(OPEN_B)).toHaveLength(1)
    })

    it("does not show a detail that arrives after its share expired", async () => {
        startClock(approvedAt)
        await start([A])
        await press(OPEN_A)
        const late = take("get", `${LIST}/a`)
        await pass(SHARE_LIFE)
        await answer(late, detail("a", "ROUTINE", 11))
        expect(shownMinutes()).toEqual([])
        await answer(take("get", LIST), [])
        expect(shownMinutes()).toEqual([])
    })

    it("keeps an open detail when another share expires", async () => {
        startClock(approvedAt)
        const lasting = { ...B, expiresAt: laterExpiresAt }
        await start([A, lasting])
        await press(OPEN_B)
        await answer(take("get", `${LIST}/b`), { ...detail("b", "WORKOUT", 22), expiresAt: laterExpiresAt })
        await pass(SHARE_LIFE)
        expect(shownMinutes()).toEqual([22])
        await answer(take("get", LIST), [lasting])
        expect(shownMinutes()).toEqual([22])
    })

    it("does not pop an expired detail open again when the server still lists its share for a moment", async () => {
        startClock(approvedAt)
        await start([A])
        await press(OPEN_A)
        await answer(take("get", `${LIST}/a`), detail("a", "ROUTINE", 11))
        await pass(SHARE_LIFE)
        await answer(take("get", LIST), [A])
        expect(shownMinutes()).toEqual([])
        expect(buttons(OPEN_A)).toHaveLength(1)
        expect(waiting).toEqual([])
    })

    it("closes a reopened detail after its real end when the device clock runs 10 minutes ahead", async () => {
        startClock(approvedAt)
        await start([A])
        await pass(SHARE_LIFE)
        await answer(take("get", LIST), [A])
        await press(OPEN_A)
        await answer(take("get", `${LIST}/a`), detail("a", "ROUTINE", 11))
        const realEnd = Date.parse(expiresAt) + 10 * MINUTE
        let asked = 0
        while (shownMinutes().length > 0 && Date.now() < realEnd + 10 * MINUTE) {
            await pass(1000)
            const listed = Date.now() < realEnd
            if (waiting.length > 0) {
                asked++
                await answer(take("get", LIST), listed ? [A] : [])
            }
            // The server still allows it, so asking must not close it.
            if (listed) expect(shownMinutes()).toEqual([11])
        }
        expect(shownMinutes()).toEqual([])
        expect(asked).toBeLessThan(15)
    })

    it("believes the server, without asking over and over, when the device clock runs ahead", async () => {
        startClock(laterExpiresAt)
        await start([A])
        await press(OPEN_A)
        await answer(take("get", `${LIST}/a`), detail("a", "ROUTINE", 11))
        await pass(10 * MINUTE)
        expect(shownMinutes()).toEqual([11])
        expect(waiting).toEqual([])
    })

    describe("while an open detail is also checked every 15 seconds", () => {
        const CHECK = 15_000
        const END = Date.parse(expiresAt)
        const ENDED = "이 기록의 공유가 끝났어요."
        const lasting = { ...B, expiresAt: laterExpiresAt }

        const notices = () => all("Notice").map(text)
        const openRequests = () => waiting.map((request) => `${request.method} ${request.url}`)
        const openA = async (found = detail("a", "ROUTINE", 11)) => {
            await press(OPEN_A)
            await answer(take("get", `${LIST}/a`), found)
        }
        /** Gives the same answer to every list request, however many there are. */
        const answerLists = async (rows: ReceivedShare[]) => {
            expect(openRequests()).toContain(`get ${LIST}`)
            while (openRequests().includes(`get ${LIST}`)) await answer(take("get", LIST), rows)
        }

        it("asks for the list only, never the record again, and only while a detail is open", async () => {
            startClockWithChecks(approvedAt)
            await start([A])
            await pass(4 * CHECK)
            expect(waiting).toEqual([])
            await openA()
            http.get.mockClear()
            for (let round = 0; round < 3; round++) {
                await pass(CHECK - 1)
                expect(waiting).toEqual([])
                await pass(1)
                expect(openRequests()).toEqual([`get ${LIST}`])
                await answer(take("get", LIST), [A])
                expect(shownMinutes()).toEqual([11])
            }
            expect(http.get.mock.calls.map(([url]) => url)).toEqual([LIST, LIST, LIST])
            ;(all("Sheet")[0].props.onClose as () => void)()
            await settle()
            await pass(4 * CHECK)
            expect(waiting).toEqual([])
        })

        it("waits for a slow check instead of replacing it, and stops with the screen", async () => {
            startClockWithChecks(approvedAt)
            await start([A, B])
            await openA()
            for (let round = 0; round < 4; round++) await pass(CHECK)
            expect(openRequests()).toEqual([`get ${LIST}`])
            await answer(take("get", LIST), [A])
            expect(buttons(OPEN_B)).toHaveLength(0)
            await pass(CHECK)
            await answer(take("get", LIST), [A])
            expect(shownMinutes()).toEqual([11])
            screen().unmount()
            await pass(4 * CHECK)
            expect(waiting).toEqual([])
        })

        it("closes a detail whose share was stopped, and a later list does not pop it open again", async () => {
            startClockWithChecks(END - 10 * MINUTE)
            const stopped = { ...A, expiresAt: laterExpiresAt }
            await start([stopped, B])
            await openA({ ...detail("a", "ROUTINE", 11), expiresAt: laterExpiresAt })
            await pass(CHECK)
            await answer(take("get", LIST), [B])
            expect(shownMinutes()).toEqual([])
            expect(buttons(OPEN_A)).toHaveLength(0)
            expect(notices()).toEqual([ENDED])
            // The end of the other share asks again, and this answer names the first one once more.
            await pass(10 * MINUTE)
            await answerLists([stopped])
            expect(buttons(OPEN_A)).toHaveLength(1)
            expect(shownMinutes()).toEqual([])
        })

        it.each([
            ["the network drops", networkError()],
            ["the server fails", httpError(502)],
            ["the connection ended", httpError(404)],
        ])("shows nothing it could not check when %s", async (_, error) => {
            startClockWithChecks(approvedAt)
            await start([A])
            await openA()
            await pass(CHECK)
            await fail(take("get", LIST), error)
            expect(shownMinutes()).toEqual([])
            expect(all("Notice")[0].props.title).toBe("공유받은 기록을 확인하지 못했어요")
            await pass(4 * CHECK)
            expect(waiting).toEqual([])
            await press("다시 불러오기")
            await answer(take("get", LIST), [A])
            expect(buttons(OPEN_A)).toHaveLength(1)
            expect(shownMinutes()).toEqual([])
        })

        it.each([
            ["is answered before the newer list", true, (early: Request) => answer(early, [A, lasting])],
            ["is answered after the newer list", false, (early: Request) => answer(early, [A, lasting])],
            ["fails before the newer list", true, (early: Request) => fail(early, networkError())],
            ["fails after the newer list", false, (early: Request) => fail(early, networkError())],
        ])("keeps an expired share away when a check asked before its end %s", async (_, earlyFirst, finish) => {
            startClockWithChecks(END - 20_000)
            await start([A, lasting])
            await openA()
            await pass(CHECK)
            const early = take("get", LIST)
            await pass(4_999)
            expect(shownMinutes()).toEqual([11])
            await pass(1)
            const endedNow = () => {
                expect(shownMinutes()).toEqual([])
                expect(buttons(OPEN_A)).toHaveLength(0)
                expect(buttons(OPEN_B)).toHaveLength(1)
                expect(notices()).toEqual([ENDED])
            }
            endedNow()
            expect(openRequests()).toEqual([`get ${LIST}`])
            if (earlyFirst) await finish(early)
            endedNow()
            await answer(take("get", LIST), [lasting])
            endedNow()
            if (!earlyFirst) await finish(early)
            endedNow()
            await pass(4 * CHECK)
            expect(waiting).toEqual([])
        })

        it("asks once when the check and the expiry fall on the same moment", async () => {
            startClockWithChecks(END - CHECK)
            await start([A])
            await openA()
            await pass(CHECK)
            expect(shownMinutes()).toEqual([])
            expect(openRequests()).toEqual([`get ${LIST}`])
            await answer(take("get", LIST), [])
            expect(all("EmptyState")).toHaveLength(1)
        })

        it("does not trust a check asked before the end and answered after it while the timers stood still", async () => {
            startClockWithChecks(END - 20_000)
            await start([A])
            await openA()
            await pass(CHECK)
            const early = take("get", LIST)
            vi.setSystemTime(END + MINUTE)
            await answer(early, [A])
            expect(shownMinutes()).toEqual([])
            expect(buttons(OPEN_A)).toHaveLength(0)
            await answerLists([])
            expect(all("EmptyState")).toHaveLength(1)
        })

        it("does not pop open a detail that arrived after the end although the server still lists its share", async () => {
            startClockWithChecks(END - 1000)
            await start([A])
            await press(OPEN_A)
            const late = take("get", `${LIST}/a`)
            await pass(1000)
            await answer(late, detail("a", "ROUTINE", 11))
            expect(shownMinutes()).toEqual([])
            expect(notices()).toEqual([ENDED])
            await answerLists([A])
            expect(shownMinutes()).toEqual([])
            // Asked after the end by this clock and still answered: then the server is right, not the clock.
            await openA()
            expect(shownMinutes()).toEqual([11])
        })

        it("survives a return to the tab between a check and the end", async () => {
            startClockWithChecks(END - 20_000)
            await start([A])
            await openA()
            await pass(CHECK)
            const early = take("get", LIST)
            await leaveAndReturn()
            expect(shownMinutes()).toEqual([])
            const returned = take("get", LIST)
            await answer(early, [A])
            await press(OPEN_A)
            const late = take("get", `${LIST}/a`)
            await pass(5000)
            await answer(returned, [A])
            expect(buttons(OPEN_A)).toHaveLength(0)
            await answer(late, detail("a", "ROUTINE", 11))
            expect(shownMinutes()).toEqual([])
            await answerLists([])
            expect(shownMinutes()).toEqual([])
            expect(all("EmptyState")).toHaveLength(1)
        })

        it("does not show the record of another share", async () => {
            startClockWithChecks(approvedAt)
            await start([A, B])
            await openA(detail("b", "WORKOUT", 22))
            expect(shownMinutes()).toEqual([])
            expect(notices()).toEqual([ENDED])
            await answerLists([A, B])
            expect(shownMinutes()).toEqual([])
        })

        it("closes at the end the detail itself names when the list names a later one", async () => {
            startClockWithChecks(END - 10_000)
            await start([{ ...A, expiresAt: laterExpiresAt }])
            await openA()
            await pass(9_999)
            expect(shownMinutes()).toEqual([11])
            await pass(1)
            expect(shownMinutes()).toEqual([])
            await answerLists([{ ...A, expiresAt: laterExpiresAt }])
            expect(shownMinutes()).toEqual([])
        })

        it("reads an end without a zone as UTC in every check", async () => {
            const end = expiresAt.replace("Z", "")
            startClockWithChecks(END - MINUTE)
            await start([{ ...A, expiresAt: end }])
            await openA({ ...detail("a", "ROUTINE", 11), expiresAt: end })
            for (let left = MINUTE - CHECK; left > 0; left -= CHECK) {
                await pass(CHECK)
                await answer(take("get", LIST), [{ ...A, expiresAt: end }])
                expect(shownMinutes()).toEqual([11])
            }
            await pass(CHECK)
            expect(shownMinutes()).toEqual([])
        })

        it("believes the server when the clock runs 10 minutes ahead, and closes within one check of the real end", async () => {
            startClockWithChecks(END + MINUTE)
            const realEnd = END + 10 * MINUTE
            await start([A])
            await openA()
            expect(shownMinutes()).toEqual([11])
            let asked = 0
            while (shownMinutes().length > 0 && Date.now() < realEnd + 10 * MINUTE) {
                await pass(1000)
                const listed = Date.now() < realEnd
                while (waiting.length > 0) {
                    asked++
                    await answer(take("get", LIST), listed ? [A] : [])
                }
                if (listed) expect(shownMinutes()).toEqual([11])
            }
            expect(shownMinutes()).toEqual([])
            expect(Date.now()).toBeLessThanOrEqual(realEnd + CHECK)
            // One each 15 seconds, and a few more for the end that this clock already passed.
            expect(asked).toBeLessThanOrEqual((9 * MINUTE) / CHECK + 5)
        })
    })
})

describe("member: the list says what the trainer can see", () => {
    const MINE = "/api/trainer/shares/links/link-1"
    const CONSENT = `${MINE}/consent`
    const SHARES = "/api/trainer/shares"
    const STOP = "공유 멈추기"

    const consent = (granted: boolean): ShareConsent => ({
        linkId: link.linkId,
        granted,
        grantedAt: granted ? approvedAt : null,
        sensitiveAllowed: true,
        noticeVersion: "v1",
        notice: [],
    })
    const share = (id: string): MemberShare => ({
        shareId: `share-${id}`,
        itemType: "WORKOUT",
        itemId: `item-${id}`,
        approvedAt,
        expiresAt,
        content: content(30),
    })
    const preview = (id: string): SharePreview => ({
        linkId: link.linkId,
        itemType: "WORKOUT",
        itemId: `item-${id}`,
        previewHash: `hash-${id}`,
        noticeVersion: "v1",
        shareDays: 30,
        content: content(30),
    })
    const A = share("a")
    const B = share("b")

    const picker = () => all("RecordPicker")[0].props as { shared: ReadonlySet<string>; pendingId: string | null; onPick: (type: ShareItemType, id: string) => void }
    const listed = () => Array.from(picker().shared).sort()

    const takeLoad = () => ({ consent: take("get", CONSENT), mine: take("get", MINE) })
    const answerLoad = async (load: ReturnType<typeof takeLoad>, granted: boolean, shares: MemberShare[]) => {
        load.consent.resolve(consent(granted))
        await answer(load.mine, shares)
    }
    const start = async (shares: MemberShare[]) => {
        await show(() => MemberShares({ link }))
        await answerLoad(takeLoad(), true, shares)
    }
    const pick = async (id: string) => {
        picker().onPick("WORKOUT", `item-${id}`)
        await settle()
        return take("post", `${SHARES}/preview`)
    }
    const closeSheet = async () => {
        ;(all("Sheet")[0].props.onClose as () => void)()
        await settle()
    }
    const approve = async () => {
        ;(all(ApprovalForm)[0].props.onApprove as () => void)()
        await settle()
        return take("post", SHARES)
    }
    /** Stopping a share that had already ended makes the screen load again. */
    const stopEnded = async (id: string) => {
        await press(STOP)
        await fail(take("delete", `${SHARES}/share-${id}`), httpError(404))
        return takeLoad()
    }

    it("lists an approved item without asking again when nothing else is loading", async () => {
        await start([])
        await answer(await pick("b"), preview("b"))
        await answer(await approve(), B)
        expect(all(ApprovalForm)).toHaveLength(0)
        expect(listed()).toEqual(["WORKOUT:item-b"])
        expect(waiting).toEqual([])
    })

    it("does not ask for approval when the preview arrives after the consent was withdrawn", async () => {
        await start([A])
        const late = await pick("b")
        await press("이 트레이너에 대한 동의 전체 철회")
        await press("모두 철회하기")
        await answer(take("delete", CONSENT))
        await answer(late, preview("b"))
        expect(all(ApprovalForm)).toHaveLength(0)
        await answerLoad(takeLoad(), false, [])
        expect(all(ApprovalForm)).toHaveLength(0)
        expect(all(ConsentForm)).toHaveLength(1)
    })

    it("closes the approval when a load says the consent already ended elsewhere", async () => {
        await start([A])
        const load = await stopEnded("a")
        await answer(await pick("b"), preview("b"))
        expect(all(ApprovalForm)).toHaveLength(1)
        await answerLoad(load, false, [])
        expect(all(ApprovalForm)).toHaveLength(0)
        expect(all(ConsentForm)).toHaveLength(1)
    })

    it("keeps an item approved while an older load was on its way", async () => {
        await start([A])
        const older = await stopEnded("a")
        await answer(await pick("b"), preview("b"))
        await answer(await approve(), B)
        await answerLoad(older, true, [])
        expect(listed()).toContain("WORKOUT:item-b")
        await answerLoad(takeLoad(), true, [B])
        expect(listed()).toEqual(["WORKOUT:item-b"])
    })

    it("does not bring a stopped item back from an older load", async () => {
        await start([A, B])
        const older = await stopEnded("a")
        await press(STOP, 1)
        await answer(take("delete", `${SHARES}/share-b`))
        await answerLoad(older, true, [B])
        expect(listed()).not.toContain("WORKOUT:item-b")
        await answerLoad(takeLoad(), true, [])
        expect(listed()).toEqual([])
    })

    it.each([
        ["the network drops", networkError()],
        ["the server fails", httpError(502)],
    ])("lists an item that was shared although %s before the answer", async (_, error) => {
        await start([])
        await answer(await pick("b"), preview("b"))
        await fail(await approve(), error)
        // Nothing may take the sheet away while the member can still try again.
        expect(waiting).toEqual([])
        expect(all(ApprovalForm)[0].props).toMatchObject({ busy: false, error: expect.any(String) })
        await closeSheet()
        expect(all(ApprovalForm)).toHaveLength(0)
        await answerLoad(takeLoad(), true, [B])
        expect(listed()).toEqual(["WORKOUT:item-b"])
    })

    it("reads the list again after an unanswered approval even if an older load finished meanwhile", async () => {
        await start([A])
        const older = await stopEnded("a")
        await answer(await pick("b"), preview("b"))
        await fail(await approve(), networkError())
        await answerLoad(older, true, [])
        expect(all(ApprovalForm)).toHaveLength(1)
        await closeSheet()
        await answerLoad(takeLoad(), true, [B])
        expect(listed()).toEqual(["WORKOUT:item-b"])
    })

    it("can approve again after an unanswered approval, then reads the list once", async () => {
        await start([])
        await answer(await pick("b"), preview("b"))
        await fail(await approve(), networkError())
        await answer(await approve(), B)
        expect(all(ApprovalForm)).toHaveLength(0)
        await answerLoad(takeLoad(), true, [B])
        expect(listed()).toEqual(["WORKOUT:item-b"])
        expect(waiting).toEqual([])
    })

    it("asks for consent again when a preview is refused because the consent ended", async () => {
        await start([A])
        await fail(await pick("b"), httpError(409, "SHARE_CONSENT_REQUIRED"))
        await answerLoad(takeLoad(), false, [])
        expect(all(ConsentForm)).toHaveLength(1)
        expect(all("RecordPicker")).toHaveLength(0)
    })

    it("lists what another device shared once this one agrees on an older consent form", async () => {
        await show(() => MemberShares({ link }))
        await answerLoad(takeLoad(), false, [])
        ;(all(ConsentForm)[0].props.onAgree as (version: string) => void)("v1")
        await settle()
        await answer(take("put", CONSENT), consent(true))
        await answerLoad(takeLoad(), true, [A])
        expect(listed()).toEqual(["WORKOUT:item-a"])
    })

    it("leaves nothing to approve when the connection ended during the approval", async () => {
        await start([A])
        await answer(await pick("b"), preview("b"))
        await fail(await approve(), httpError(404))
        const load = takeLoad()
        load.mine.reject(httpError(404))
        await fail(load.consent, httpError(404))
        expect(all(ApprovalForm)).toHaveLength(0)
        expect(all("RecordPicker")).toHaveLength(0)
        expect(all("Notice")[0].props.title).toBe("공유 상태를 확인하지 못했어요")
    })

    it("only explains a refusal that changed nothing, and keeps the preview open", async () => {
        await start([A])
        await answer(await pick("b"), preview("b"))
        await fail(await approve(), httpError(409, "SHARE_PREVIEW_CHANGED"))
        expect(waiting).toEqual([])
        expect(all(ApprovalForm)[0].props.error).toContain("미리보기")
        expect(listed()).toEqual(["WORKOUT:item-a"])
    })

    it("stops listing an item once its share expires", async () => {
        startClock(approvedAt)
        const lasting = { ...B, expiresAt: laterExpiresAt }
        await start([A, lasting])
        await pass(SHARE_LIFE - 1)
        expect(waiting).toEqual([])
        await pass(1)
        await answerLoad(takeLoad(), true, [lasting])
        expect(listed()).toEqual(["WORKOUT:item-b"])
        expect(waiting).toEqual([])
    })

    it("asks again when the server still lists an expired item for a moment", async () => {
        startClock(approvedAt)
        await start([A])
        await pass(SHARE_LIFE)
        await answerLoad(takeLoad(), true, [A])
        expect(listed()).toEqual(["WORKOUT:item-a"])
        expect(waiting).toEqual([])
        await pass(1000)
        await answerLoad(takeLoad(), true, [])
        expect(listed()).toEqual([])
    })

    it("still notices an expiry the device slept through when another item is stopped first", async () => {
        startClock(approvedAt)
        await start([A, { ...B, expiresAt: laterExpiresAt }])
        // The clock moves on, but the timer stood still with the device.
        vi.setSystemTime(Date.parse(expiresAt) + 60 * MINUTE)
        await press(STOP, 1)
        await answer(take("delete", `${SHARES}/share-b`))
        await answerLoad(takeLoad(), true, [])
        expect(listed()).toEqual([])
    })

    it("lets an expiry wait for an open approval, so an unanswered one is still read again on closing", async () => {
        startClock(approvedAt)
        const lasting = { ...B, expiresAt: laterExpiresAt }
        await start([A])
        await answer(await pick("b"), preview("b"))
        await fail(await approve(), networkError())
        await pass(SHARE_LIFE + MINUTE)
        // A load now could be read before the approval is stored, and its failure would take the sheet away.
        expect(waiting).toEqual([])
        expect(all(ApprovalForm)).toHaveLength(1)
        await closeSheet()
        await answerLoad(takeLoad(), true, [lasting])
        expect(listed()).toEqual(["WORKOUT:item-b"])
        expect(waiting).toEqual([])
    })
})
