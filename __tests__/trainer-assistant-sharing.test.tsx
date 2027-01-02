import { act, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { AxiosAdapter } from "axios"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import TrainerPrivacyPage from "@/app/privacy/trainer/page"
import { ASSISTANT_SHARING_VERSION, parseAssistantSharing } from "@/app/trainer/shares/assistantSharingApi"
import SharesClient from "@/app/trainer/shares/SharesClient"
import AxiosController from "@/lib/axios/AxiosController"
import {
    bodiesOf,
    button,
    buttons,
    countOf,
    held,
    installDom,
    local,
    mount,
    press,
    resetServer,
    sent,
    server,
    settle,
    showTab,
    status,
    text,
    timeout,
    TOKEN,
    unmount,
} from "./flow-harness"

/* The member's two consents for the coach assistant on the real sharing page. Only the network is replaced. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: null, logout: vi.fn() }))
vi.mock("@/app/components/useViewMode", () => ({ useViewMode: () => ({ mode: "personal" }) }))
vi.mock("next/navigation", () => ({ notFound: vi.fn(), useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }) }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("@/app/trainer/shares/RecordPicker", () => ({ default: () => null }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const NOW = Date.UTC(2026, 11, 29, 1, 0) // 2026-12-29, 10:00 in Korea
const END = "2027-01-28T01:00:00Z"
const VERSION = "2026-12-29.1"
const LINKS = "get /api/trainer/links"
const get = (linkId = "link-a") => `get /api/trainer/help/sharing/${linkId}`
const put = (linkId = "link-a") => `put /api/trainer/help/sharing/${linkId}`

const BODY = "최근 90일 몸 변화 보여주기"
const NUTRITION = "하루 칼로리·단백질 목표 보여주기"
const SAVE = "코치 AI 비서 선택 저장하기"
const STOP = "코치 AI 비서 공유 모두 끄기"
const RETRY = "코치 AI 비서 상태 다시 확인"
const UNKNOWN = "켜져 있는지 확인하지 못했어요"

const link = (linkId: string, partnerAlias: string) => ({ linkId, partnerAlias, createdAt: "2026-12-01T03:00:00Z" })
const HANEUL = link("link-a", "하늘")
const BADA = link("link-b", "바다")
const sharing = (bodyTrend: boolean, nutritionTargets: boolean, expiresAt: string | null = bodyTrend || nutritionTargets ? END : null) => ({
    bodyTrend,
    nutritionTargets,
    version: VERSION,
    expiresAt,
})
const asked = (bodyTrend: boolean, nutritionTargets: boolean) => ({ version: VERSION, bodyTrend, nutritionTargets })
const fails = (error: Error) => () => {
    throw error
}
/** Saves like the server is meant to, so that the next read agrees with the last write. */
const working = (linkId = "link-a") => {
    server[put(linkId)] = (config) => {
        const body = JSON.parse(config.data as string) as { bodyTrend: boolean; nutritionTargets: boolean }
        const saved = sharing(body.bodyTrend, body.nutritionTargets)
        server[get(linkId)] = () => saved
        return saved
    }
}
const writes = () => sent.filter((config) => config.method !== "get").map((config) => `${config.method} ${config.url}`)
/** What a test may write besides the two choices. */
let otherWrites: string[] = []
const assistantRequests = () => sent.filter((config) => config.url?.includes("/help/"))

/* ---------- what the shared harness has no word for ---------- */

type FakeNode = {
    nodeName: string
    textContent: string
    childNodes: FakeNode[]
    parentNode: FakeNode | null
    listeners: { type: string; capture: boolean; run: (event: object) => void }[]
    checked?: boolean
    disabled?: boolean
    getAttribute?: (name: string) => string | null
}
const page = () => document as unknown as FakeNode & { visibilityState: string; hidden: boolean; body: FakeNode }
const all = (node: FakeNode): FakeNode[] => node.childNodes.flatMap((child) => [child, ...all(child)])
const box = (label: string) =>
    all(page().body)
        .filter((node) => node.nodeName === "LABEL" && node.textContent === label)
        .flatMap(all)
        .find((node) => node.nodeName === "INPUT")!
const hrefs = () => all(page().body).flatMap((node) => (node.nodeName === "A" ? (node.getAttribute?.("href") ?? []) : []))
const ticked = () => [box(BODY).checked, box(NUTRITION).checked]

async function tick(label: string) {
    const target = box(label)
    if (target.disabled) throw new Error(`cannot tick "${label}" on: ${text()}`)
    target.checked = !target.checked
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    const event = { type: "click", target, bubbles: true, button: 0, timeStamp: 0, defaultPrevented: false, preventDefault: () => {}, stopPropagation: () => {} }
    const run = (nodes: FakeNode[], capture: boolean) =>
        nodes.forEach((node) => [...node.listeners].forEach((item) => item.type === "click" && item.capture === capture && item.run(event)))
    await act(async () => {
        run([...path].reverse(), true)
        run(path, false)
    })
    await settle()
}
async function tab(state: "visible" | "hidden") {
    page().visibilityState = state
    page().hidden = state === "hidden"
    await showTab()
}
async function signInElsewhere() {
    const claims = Buffer.from(JSON.stringify({ sub: "other@example.invalid", auth: "ROLE_USER" })).toString("base64url")
    local.set("auth-storage", JSON.stringify({ state: { token: `${TOKEN.split(".")[0]}.${claims}.sig` } }))
    const browser = window as unknown as Pick<FakeNode, "listeners">
    await act(async () => browser.listeners.filter((item) => item.type === "storage").forEach((item) => item.run({ type: "storage", key: "auth-storage" })))
    await settle()
}
const open = async (name = "하늘") => {
    await mount(<SharesClient />)
    await press(name)
}

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW })
    resetServer()
    otherWrites = []
    auth.token = TOKEN
    page().visibilityState = "visible"
    page().hidden = false
    server[LINKS] = () => [HANEUL, BADA]
    for (const { linkId } of [HANEUL, BADA]) {
        server[`get /api/trainer/shares/links/${linkId}`] = () => []
        server[`get /api/trainer/shares/links/${linkId}/consent`] = () => ({
            linkId,
            granted: false,
            grantedAt: null,
            sensitiveAllowed: true,
            noticeVersion: "v1",
            notice: [],
        })
        server[get(linkId)] = () => sharing(false, false)
    }
})
afterEach(async () => {
    await unmount()
    // Neither choice ever changes the shared records or anything else, and nobody is named in a request.
    expect(writes().filter((write) => !write.startsWith("put /api/trainer/help/sharing/"))).toEqual(otherWrites)
    for (const config of sent) expect(`${config.url} ${JSON.stringify(config.data ?? null)}`).not.toMatch(/하늘|바다|example\.invalid/)
    expect([...local.keys()]).toEqual(["auth-storage"])
    expect(vi.mocked(console.error).mock.calls).toEqual([])
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

describe("the answer", () => {
    it("is read as it is documented", () => {
        expect(ASSISTANT_SHARING_VERSION).toBe(VERSION)
        expect(parseAssistantSharing({ ...sharing(true, false), trainerId: "account-1" })).toEqual({
            bodyTrend: true,
            nutritionTargets: false,
            expiresAt: "2027-01-28T01:00:00.000Z",
        })
        expect(parseAssistantSharing(sharing(false, false))).toEqual({ bodyTrend: false, nutritionTargets: false, expiresAt: null })
    })

    it.each<[string, unknown]>([
        ["nothing", ""],
        ["a list", [sharing(true, true)]],
        ["a missing choice", { ...sharing(true, true), nutritionTargets: undefined }],
        ["a choice that is no boolean", { ...sharing(true, true), bodyTrend: "true" }],
        ["another wording", { ...sharing(true, true), version: "2027-01-01.1" }],
        ["no wording", { ...sharing(true, true), version: undefined }],
        ["on without an end", sharing(true, false, null)],
        ["no word about the end", { ...sharing(false, false), expiresAt: undefined }],
        ["an end that is no time", sharing(true, true, "soon")],
    ])("is refused with %s", (_, data) => {
        expect(() => parseAssistantSharing(data)).toThrow("[Trainer Contract]")
    })
})

describe("choosing", () => {
    it("starts with both off, says what each one shows, and sends nothing by itself", async () => {
        await open()
        expect(ticked()).toEqual([false, false])
        expect(button(SAVE).disabled).toBe(true)
        expect(buttons(STOP)).toHaveLength(0)
        for (const named of ["하늘 트레이너", "코치 AI 비서", "(선택)", "측정일과 체중, 골격근, 체지방률", "사진 원본과 메모는 보이지 않아요", "지금 정해 둔 하루 목표만", "실제 칼로리 적자는 들어 있지 않아요", "따로 공유한 식단만", "30일 동안"]) {
            expect(text()).toContain(named)
        }
        await tick(BODY)
        expect(text()).toContain("아직 저장하지 않았어요")
        expect(writes()).toEqual([])
        expect(countOf(get())).toBe(1)
    })

    it.each([
        [BODY, true, false],
        [NUTRITION, false, true],
    ])("saves only %s, once, also on a double tap", async (label, bodyTrend, nutritionTargets) => {
        working()
        await open()
        await tick(label)
        await press(SAVE, 2)
        expect(bodiesOf(put())).toEqual([asked(bodyTrend, nutritionTargets)])
        expect(ticked()).toEqual([bodyTrend, nutritionTargets])
        expect(text()).toContain("저장했어요. 켠 항목은 1월 28일까지 볼 수 있어요")
        expect(button(SAVE).disabled).toBe(true)
    })

    it("turns one off and leaves the other on", async () => {
        server[get()] = () => sharing(true, true)
        working()
        await open()
        expect(ticked()).toEqual([true, true])
        await tick(BODY)
        await press(SAVE)
        expect(bodiesOf(put())).toEqual([asked(false, true)])
        expect(ticked()).toEqual([false, true])
    })

    it("asks for the trainer that is picked and for no other", async () => {
        server[get("link-b")] = () => sharing(true, true)
        await open()
        expect(ticked()).toEqual([false, false])
        expect(countOf(get("link-b"))).toBe(0)
        await press("바다")
        expect(ticked()).toEqual([true, true])
        await press("하늘")
        expect(ticked()).toEqual([false, false])
    })

    it("does not call it saved when the answer is something else", async () => {
        server[put()] = () => sharing(false, false)
        await open()
        await tick(BODY)
        await press(SAVE)
        expect(text()).toContain("선택한 대로 저장되지 않았어요")
        expect(ticked()).toEqual([false, false])
    })

    it("finds out by reading whether a save without an answer arrived, and never repeats it", async () => {
        server[put()] = () => {
            server[get()] = () => sharing(true, false)
            throw timeout()
        }
        await open()
        await tick(BODY)
        await press(SAVE)
        expect(text()).toContain("저장됐는지 확인하지 못했어요")
        expect(ticked()).toEqual([true, false])
        expect(countOf(put())).toBe(1)
    })

    it("stays off when the save is refused because the connection ended", async () => {
        server[put()] = fails(status(404))
        await open()
        await tick(NUTRITION)
        server[get()] = fails(status(404))
        await press(SAVE)
        expect(text()).toContain("저장하지 못했어요. 연결이 끝났거나")
        expect(ticked()).toEqual([false, false])
        expect(buttons(SAVE)).toHaveLength(0)
    })
})

describe("turning everything off", () => {
    it("takes one tap, sends no unsaved choice and says so only after the answer", async () => {
        server[get()] = () => sharing(true, false)
        const answer = held()
        server[put()] = answer.answer
        await open()
        await tick(NUTRITION)
        await press(STOP, 2)
        expect(bodiesOf(put())).toEqual([asked(false, false)])
        expect(text()).not.toContain("모두 껐어요")
        server[get()] = () => sharing(false, false)
        answer.resolve(sharing(false, false))
        await settle()
        expect(text()).toContain("모두 껐어요")
        expect(ticked()).toEqual([false, false])
        expect(buttons(STOP)).toHaveLength(0)
    })

    it("never says it is off without an answer", async () => {
        server[get()] = () => sharing(true, true)
        server[put()] = fails(timeout())
        await open()
        await press(STOP)
        expect(text()).toContain("아직 트레이너에게 보일 수 있어요")
        expect(text()).not.toContain("모두 껐어요")
        expect(ticked()).toEqual([true, true])
        expect(button(STOP).disabled).toBe(false)
    })

    it("does not believe an answer that is still on", async () => {
        server[get()] = () => sharing(true, true)
        server[put()] = () => sharing(true, true)
        await open()
        await tick(BODY)
        await press(STOP)
        expect(text()).toContain("아직 켜져 있는 항목이 있어요")
        expect(text()).not.toContain("모두 껐어요")
        expect(ticked()).toEqual([true, true])
    })

    it("works although the state could not be read", async () => {
        server[get()] = fails(status(500))
        await open()
        expect(text()).toContain(UNKNOWN)
        working()
        await press(STOP)
        expect(bodiesOf(put())).toEqual([asked(false, false)])
        expect(text()).toContain("모두 껐어요")
        expect(ticked()).toEqual([false, false])
        expect(text()).not.toContain(UNKNOWN)
    })
})

describe("when the state is not known", () => {
    it.each<[string, () => unknown]>([
        ["is not there yet", fails(status(404))],
        ["refuses", fails(status(403))],
        ["fails", fails(status(503))],
        ["does not answer", fails(timeout())],
        ["answers for another wording", () => ({ ...sharing(true, true), version: "2027-01-01.1" })],
        ["says on without an end", () => sharing(true, true, null)],
    ])("shows nothing as on and lets nothing be turned on when the server %s", async (_, answer) => {
        server[get()] = answer
        await open()
        expect(ticked()).toEqual([false, false])
        expect([box(BODY).disabled, box(NUTRITION).disabled]).toEqual([true, true])
        expect(text()).toContain(UNKNOWN)
        expect(text()).not.toContain("켜짐")
        expect(buttons(SAVE)).toHaveLength(0)
        // Asked once, and the rest of the page goes on working.
        expect(countOf(get())).toBe(1)
        expect(buttons("동의하고 기록 고르기")).toHaveLength(1)

        server[get()] = () => sharing(false, true)
        await press(RETRY)
        expect(ticked()).toEqual([false, true])
        expect(writes()).toEqual([])
    })

    it("does not sign the member out when an older server answers 401 for an address it does not have", async () => {
        const network = AxiosController.defaults.adapter as AxiosAdapter
        AxiosController.defaults.adapter = async (config) => {
            if (!config.url?.includes("/help/sharing/")) return network(config)
            sent.push(config)
            const response = { data: {}, status: 401, statusText: "", headers: {}, config }
            // What axios itself does with a status the request does not accept.
            if (!config.validateStatus?.(401)) throw Object.assign(status(401), { config, response })
            return response
        }
        await open()
        expect(auth.logout).not.toHaveBeenCalled()
        expect(countOf(get())).toBe(1)
        expect(text()).toContain(UNKNOWN)
        expect(ticked()).toEqual([false, false])
        expect(buttons("동의하고 기록 고르기")).toHaveLength(1)
    })

    it("can still be turned off when the shared records cannot be read", async () => {
        server["get /api/trainer/shares/links/link-a"] = fails(status(500))
        server[get()] = () => sharing(true, true)
        working()
        await open()
        expect(text()).toContain("공유 상태를 확인하지 못했어요")
        await press(STOP)
        expect(bodiesOf(put())).toEqual([asked(false, false)])
    })
})

describe("the end of the 30 days", () => {
    it("is never read as a yes, also not when the server still says on", async () => {
        server[get()] = () => sharing(true, true, new Date(NOW - 86_400_000).toISOString())
        await open()
        expect(ticked()).toEqual([false, false])
        expect(text()).toContain("30일이 지나 꺼졌어요")
        expect(button(SAVE).disabled).toBe(true)
        expect(writes()).toEqual([])

        // Turning one on again says nothing about the other.
        working()
        await tick(NUTRITION)
        await press(SAVE)
        expect(bodiesOf(put())).toEqual([asked(false, true)])
    })

    it("turns everything off on an open page and drops what was not saved", async () => {
        server[get()] = () => sharing(true, false, new Date(NOW + 200).toISOString())
        await open()
        expect(ticked()).toEqual([true, false])
        await tick(NUTRITION)
        expect(ticked()).toEqual([true, true])
        server[get()] = () => sharing(false, false)
        vi.setSystemTime(NOW + 201)
        await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 300))))
        await settle()
        expect(ticked()).toEqual([false, false])
        expect(countOf(get())).toBe(2)
        expect(writes()).toEqual([])
    })
})

describe("nothing carries over", () => {
    it("drops an answer and a choice about one trainer when the other is picked", async () => {
        await open()
        await tick(BODY)
        await press("바다")
        expect(ticked()).toEqual([false, false])

        const late = held()
        server[get()] = late.answer
        await press("하늘")
        await press("바다")
        late.resolve(sharing(true, true))
        await settle()
        expect(ticked()).toEqual([false, false])
    })

    it("does not report a save for one trainer under the other", async () => {
        const answer = held()
        server[put()] = answer.answer
        await open()
        await tick(BODY)
        await press(SAVE)
        await press("바다")
        answer.resolve(sharing(true, false))
        await settle()
        expect(text()).not.toContain("저장했어요")
        expect(ticked()).toEqual([false, false])
    })

    it("shows nothing in a hidden tab, ignores what arrives there and asks again on return", async () => {
        const late = held()
        server[get()] = late.answer
        await open()
        await tab("hidden")
        late.resolve(sharing(true, true))
        await settle()
        expect(text()).not.toMatch(/하늘|켜짐|보여주기/)
        expect(countOf(get())).toBe(1)

        server[get()] = () => sharing(false, false)
        await tab("visible")
        expect(ticked()).toEqual([false, false])
        expect(countOf(get())).toBe(2)
        await tick(BODY)
        await tab("hidden")
        await tab("visible")
        expect(ticked()).toEqual([false, false])
        expect(writes()).toEqual([])
    })

    it("is gone when the connection ended in the meantime", async () => {
        server[get()] = () => sharing(true, true)
        await open()
        server[LINKS] = () => [BADA]
        await tab("hidden")
        await tab("visible")
        expect(text()).not.toMatch(/하늘|켜짐|보여주기/)
        expect(countOf(get())).toBe(1)
    })

    it("disappears when another tab signs in as someone else, also with a late answer", async () => {
        const late = held()
        await open()
        server[get()] = late.answer
        await press("바다")
        await press("하늘")
        await signInElsewhere()
        expect(text()).not.toContain("보여주기")
        late.resolve(sharing(true, true))
        await settle()
        expect(text()).not.toMatch(/보여주기|켜짐/)
        expect(assistantRequests()).toHaveLength(3)
    })

    it("never sends a choice as someone else when no event told about the new account", async () => {
        await open()
        await tick(BODY)
        const claims = Buffer.from(JSON.stringify({ sub: "other@example.invalid", auth: "ROLE_USER" })).toString("base64url")
        local.set("auth-storage", JSON.stringify({ state: { token: `${TOKEN.split(".")[0]}.${claims}.sig` } }))
        // Either the button is already gone or pressing it sends nothing.
        if (buttons(SAVE).length > 0) await press(SAVE)
        expect(writes()).toEqual([])
        expect(text()).not.toContain("저장했어요")
    })
})

describe("withdrawing the whole consent for a trainer", () => {
    const SHARES = "get /api/trainer/shares/links/link-a"
    const CONSENT = `${SHARES}/consent`
    const DELETE = "delete /api/trainer/shares/links/link-a/consent"
    const WITHDRAW = "이 트레이너에 대한 동의 전체 철회"
    const CONFIRM = "모두 철회하기"
    const share = {
        shareId: "share-1",
        itemType: "WORKOUT",
        itemId: "item-1",
        approvedAt: "2026-12-29T00:00:00Z",
        expiresAt: END,
        content: { date: null, minutes: 30, exercises: null, food: null },
    }
    const consent = (granted: boolean) => ({ linkId: "link-a", granted, grantedAt: null, sensitiveAllowed: true, noticeVersion: "v1", notice: [] })
    /** What the server is meant to do: both kinds end with one request. */
    const withdraws = () => {
        server[DELETE] = () => {
            server[CONSENT] = () => consent(false)
            server[SHARES] = () => []
            server[get()] = () => sharing(false, false)
            return ""
        }
    }
    const requests = () => sent.map((config) => `${config.method} ${config.url}`)

    beforeEach(() => {
        server[CONSENT] = () => consent(true)
        server[SHARES] = () => [share]
        server[get()] = () => sharing(true, true)
    })

    it("says beforehand that both end, and shows both as ended afterwards", async () => {
        withdraws()
        await open()
        expect(text()).toContain("이 기록 공유에는 몸 측정값이 들어가지 않아요")
        expect(text()).toContain("동의를 전체 철회하면 여기서 켠 항목도 함께 꺼져요")
        await press(WITHDRAW)
        expect(text()).toContain("하늘 트레이너와 공유 중인 기록 1개가 모두 끝나요. 코치 AI 비서에 켜 둔 몸 변화나 영양 목표가 있으면 함께 꺼져요")
        expect(text()).toContain("코치 AI 비서 항목도 새로 켜야 해요")
        expect(writes()).toEqual([])

        await press(CONFIRM)
        otherWrites = [DELETE]
        expect(ticked()).toEqual([false, false])
        expect(buttons(STOP)).toHaveLength(0)
        expect(buttons("동의하고 기록 고르기")).toHaveLength(1)
        // Read again once, and only after the withdrawal was answered.
        expect(countOf(get())).toBe(2)
        expect(requests().lastIndexOf(get())).toBeGreaterThan(requests().indexOf(DELETE))
    })

    it("drops a choice that was ticked but not saved", async () => {
        withdraws()
        server[get()] = () => sharing(false, false)
        await open()
        await tick(BODY)
        expect(ticked()).toEqual([true, false])
        await press(WITHDRAW)
        await press(CONFIRM)
        otherWrites = [DELETE]
        expect(ticked()).toEqual([false, false])
        expect(writes()).toEqual([DELETE])
    })

    it("drops an answer from before it", async () => {
        withdraws()
        const early = held()
        server[get()] = early.answer
        await open()
        await press(WITHDRAW)
        await press(CONFIRM)
        otherWrites = [DELETE]
        expect(ticked()).toEqual([false, false])
        early.resolve(sharing(true, true))
        await settle()
        expect(ticked()).toEqual([false, false])
        expect(text()).not.toContain("켜짐")
    })

    it("shows nothing as on when the state cannot be read afterwards", async () => {
        withdraws()
        await open()
        const answer = server[DELETE]
        server[DELETE] = (config) => {
            answer(config)
            server[get()] = fails(status(503))
            return ""
        }
        await press(WITHDRAW)
        await press(CONFIRM)
        otherWrites = [DELETE]
        expect(ticked()).toEqual([false, false])
        expect(text()).toContain(UNKNOWN)
        expect(text()).not.toContain("켜짐")
    })

    it.each<[string, Error]>([
        ["fails", status(500)],
        ["is not answered", timeout()],
    ])("never says that anything ended when it %s, and asks what is still on", async (_, error) => {
        server[DELETE] = fails(error)
        await open()
        await press(WITHDRAW)
        await press(CONFIRM)
        otherWrites = [DELETE]
        expect(text()).toContain("공유 중인 기록과 코치 AI 비서 항목이 아직 보일 수 있어요")
        expect(ticked()).toEqual([true, true])
        expect(countOf(get())).toBe(2)
    })

    it("waits for a choice that is being saved, which could otherwise outlive it", async () => {
        const answer = held()
        server[put()] = answer.answer
        server[get()] = () => sharing(false, false)
        await open()
        await tick(BODY)
        await press(SAVE)
        expect(button(WITHDRAW).disabled).toBe(true)
        server[get()] = () => sharing(true, false)
        answer.resolve(sharing(true, false))
        await settle()
        expect(button(WITHDRAW).disabled).toBe(false)
        withdraws()
        await press(WITHDRAW)
        await press(CONFIRM)
        otherWrites = [DELETE]
        expect(writes()).toEqual([put(), DELETE])
        expect(ticked()).toEqual([false, false])
    })

    it("can be used again after a save that failed", async () => {
        server[put()] = fails(timeout())
        await open()
        await press(STOP)
        expect(button(WITHDRAW).disabled).toBe(false)
    })

    it("is not what turning off only the coach assistant does", async () => {
        working()
        await open()
        await press(STOP)
        expect(text()).toContain("모두 껐어요. 이제 코치 AI 비서로 새로 조회할 수 없어요. 기록 공유는 그대로예요")
        expect(ticked()).toEqual([false, false])
        expect(buttons("공유 멈추기")).toHaveLength(1)
        expect(button(WITHDRAW).disabled).toBe(false)
        expect(countOf(SHARES)).toBe(1)
    })

    it.each<[string, () => void]>([
        ["the consent was withdrawn", () => {
            server[CONSENT] = () => consent(false)
            server[SHARES] = () => []
            server[get()] = () => sharing(false, false)
        }],
        ["the connection ended", () => {
            for (const key of [CONSENT, SHARES, get()]) server[key] = fails(status(404))
        }],
    ])("is noticed on an open page when %s somewhere else", async (_, happens) => {
        const STOP_SHARE = "delete /api/trainer/shares/share-1"
        server[STOP_SHARE] = fails(status(404))
        await open()
        expect(ticked()).toEqual([true, true])
        happens()
        await press("공유 멈추기")
        otherWrites = [STOP_SHARE]
        expect(ticked()).toEqual([false, false])
        expect(text()).not.toContain("켜짐")
        expect(countOf(get())).toBe(2)
    })
})

describe("without the consent to sensitive data", () => {
    const GUIDE = "민감정보 처리 동의와 최신 안내를 확인해 주세요"

    it("leads to it when a choice is refused with 409, and turns nothing on", async () => {
        server[put()] = fails(status(409))
        await open()
        expect(text()).not.toContain(GUIDE)
        await tick(BODY)
        await press(SAVE)
        expect(text()).toContain("저장하지 못했어요. 아래 동의를 먼저 확인해 주세요")
        expect(text()).toContain(GUIDE)
        expect(hrefs()).toContain("/privacy/trainer")
        expect(ticked()).toEqual([false, false])
        expect(countOf(put())).toBe(1)

        // Agreed in the meantime: the guidance goes with the next answer.
        working()
        await tick(BODY)
        await press(SAVE)
        expect(text()).not.toContain(GUIDE)
        expect(ticked()).toEqual([true, false])
    })

    it("leads to it when the state itself is refused with 409, and can still be turned off", async () => {
        server[get()] = fails(status(409))
        await open()
        expect(text()).toContain(GUIDE)
        expect(hrefs()).toContain("/privacy/trainer")
        expect(ticked()).toEqual([false, false])
        expect([box(BODY).disabled, box(NUTRITION).disabled]).toEqual([true, true])
        working()
        await press(STOP)
        expect(bodiesOf(put())).toEqual([asked(false, false)])
        expect(text()).not.toContain(GUIDE)
    })

    it("never asks for a consent in order to turn something off", async () => {
        server[get()] = () => sharing(true, false)
        server[put()] = fails(status(409))
        await open()
        await tick(BODY)
        await press(SAVE)
        await press(STOP)
        expect(text()).not.toContain(GUIDE)
        expect(text()).not.toContain("모두 껐어요")
        expect(ticked()).toEqual([true, false])
    })
})

it("tells apart on the consent page what record sharing and the coach assistant show", () => {
    const html = renderToStaticMarkup(<TrainerPrivacyPage />)
    expect(html).toContain("루틴, 운동, 식단 기록 공유에는 몸 측정값이 들어가지 않아요")
    expect(html).toMatch(/최근 90일 몸 변화 요약과 하루 칼로리·단백질 목표는[\s\S]*따로 켜고 저장했을 때만[\s\S]*30일 동안/)
})

it("is not offered to a trainer, and nothing is asked for", async () => {
    server["get /api/trainer/me"] = () => ({ role: "TRAINER", applicationStatus: "APPROVED" })
    server["get /api/trainer/shares/received/link-a"] = () => []
    await open()
    expect(text()).toContain("하늘 회원이 공유한 기록")
    expect(text()).not.toContain("보여주기")
    expect(assistantRequests()).toEqual([])
})
