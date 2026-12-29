import { act, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AdminToday from "@/app/admin/_components/AdminToday"
import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import AdminNav from "@/app/admin/accounts/_components/AdminNav"
import OperationsPanel, { OperationsView, TodoList } from "@/app/admin/accounts/_components/OperationsPanel"
import TrainersPanel from "@/app/admin/accounts/_components/TrainersPanel"
import { AccessContext } from "@/app/admin/accounts/_lib/accessSession"
import { parseOperations } from "@/app/admin/accounts/_lib/operationsApi"
import * as dom from "./sandbox-pt-dom"

/*
 * The trainer, credit and operations screens from the role check to the request. Gate, screens, UI kit, adapters, session
 * check and React DOM are the real ones. Only the HTTP client, the login store and the <select> are replaced. Synthetic data.
 */
const auth = vi.hoisted(() => {
    process.env.NEXT_PUBLIC_TRAINER_ENABLED = "true"
    return { token: null as string | null, isLoading: false }
})
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: http }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (state: typeof auth) => unknown) => select(auth) }))
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/accounts/trainers" }))
vi.mock("next/link", () => ({
    default: function MockLink({ href, children, ...rest }: { href: string; children: ReactNode }) {
        return (
            <a href={href} {...rest}>
                {children}
            </a>
        )
    },
}))
// React DOM needs a real <select>, so this one is a button that picks the first option.
vi.mock("@/app/admin/accounts/_components/parts", async (original) => ({
    ...(await original<typeof import("@/app/admin/accounts/_components/parts")>()),
    SelectField: ({ label, options, onChange }: { label: string; options: { value: string }[]; onChange: (value: string) => void }) => (
        <button type="button" aria-label={label} onClick={() => onChange(options[0].value)} />
    ),
}))

const { storage } = dom.installDom()
const { screen, dialog, has, input, names } = dom

const TRAINER = "3f0c1f6e-8f7e-4a52-9d6f-1f2f9a0b1c2d"
const CREDITS = `/api/trainer/admin/credits/${TRAINER}`
const OPERATIONS = "/api/trainer/admin/operations"
const SUSPEND = `/api/admin/accounts/${TRAINER}/suspend`
const OPEN = "김코치 정원과 크레딧 관리"
const AMOUNT = "지급할 크레딧"
const REVIEW = "지급 내용 확인"
const GRANT = "15,000크레딧 지급"
const AGAIN = "같은 요청 다시 보내기"
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

type Body = { requestId: string; amount: number; reason: string }
const refused = (status: number, code?: string) => Object.assign(new Error("http"), { response: { status, data: code ? { code } : "" } })
const lost = () => Object.assign(new Error("timeout"), { code: "ECONNABORTED" })

/** Applies each request id once, as contract 03 says. */
class CreditServer {
    active = true
    available = 0
    spent = 0
    entries: (Body & { kind: string; availableAfter: number })[] = []
    account = () => ({ trainerId: TRAINER, nickname: "김코치", active: this.active, available: this.available, held: 0, spent: this.spent })
    adjust(kind: "GRANT" | "REVOKE", body: Body) {
        const known = this.entries.find((entry) => entry.requestId === body.requestId)
        if (!known) {
            this.available += kind === "GRANT" ? body.amount : -body.amount
            this.entries.unshift({ ...body, kind, availableAfter: this.available })
        }
        const entry = known ?? this.entries[0]
        return { changed: !known, adjustment: this.view(entry), account: this.account() }
    }
    view = (entry: CreditServer["entries"][number]) => ({
        ...entry,
        adjustmentId: String(this.entries.length - this.entries.indexOf(entry)),
        actorId: "owner-1",
        createdAt: "2026-12-29T03:00:00Z",
    })
}

let credits: CreditServer
let me: Record<string, unknown>
let links: object[]
/** Replaces the answer to the next credit requests, before or after the server handled them. */
let intercept: ((handle: () => unknown) => unknown) | null
const history = { entries: [{}] as unknown[], state: {} as unknown, pushState: vi.fn(), back: vi.fn() }

const popState = () =>
    act(async () => {
        history.entries.pop()
        history.state = history.entries.at(-1)
        const { listeners } = window as unknown as { listeners: { type: string; run: (event: object) => void }[] }
        for (const item of [...listeners]) if (item.type === "popstate") item.run({ type: "popstate" })
    })

beforeAll(() => {
    // useRemote waits one tick with a timer. An immediate keeps the order without waiting for the clock.
    Object.assign(window, {
        setTimeout: (run: () => void) => setImmediate(run),
        clearTimeout: (id: NodeJS.Immediate) => clearImmediate(id),
        history,
    })
})

beforeEach(() => {
    vi.clearAllMocks()
    dom.signIn()
    auth.token = dom.OWNER.token
    credits = new CreditServer()
    me = { role: "ADMIN", owner: true }
    links = []
    intercept = null
    history.entries = [{ next: "kept" }]
    history.state = history.entries[0]
    history.pushState.mockImplementation((state: unknown) => {
        history.entries.push(state)
        history.state = state
    })
    history.back.mockImplementation(() => {
        history.entries.pop()
        history.state = history.entries.at(-1)
    })
    const account = () => ({
        accountId: TRAINER, nickname: "김코치", maskedEmail: "ki***@example.invalid", status: "ACTIVE", role: "TRAINER",
        trainerStatus: "APPROVED", owner: false, createdAt: "2026-12-29T00:00:00Z",
    })
    http.get.mockImplementation(async (url: string) => {
        if (url === "/api/trainer/me") return me
        if (url === `/api/admin/accounts/${TRAINER}`) return { ...account(), links }
        if (url === `/api/admin/trainers/${TRAINER}/capacity`) return { maxMembers: 10, activeCount: 3, remaining: 7 }
        if (url === CREDITS) return credits.account()
        if (url === `${CREDITS}/history`) {
            return { content: credits.entries.map(credits.view), number: 0, totalPages: 1, totalElements: credits.entries.length }
        }
        if (url === OPERATIONS) return operations()
        throw new Error(`unexpected GET ${url}`)
    })
    http.post.mockImplementation(async (url: string, body: Body) => {
        if (url === "/api/admin/accounts/search") return { content: [account()], number: 0, totalPages: 1, totalElements: 1 }
        if (url === SUSPEND) return { accountId: TRAINER, changed: true, status: "BANNED", role: "TRAINER", trainerStatus: "SUSPENDED" }
        const kind = url === `${CREDITS}/grant` ? "GRANT" : url === `${CREDITS}/revoke` ? "REVOKE" : null
        if (!kind) throw new Error(`unexpected POST ${url}`)
        const handle = () => credits.adjust(kind, body)
        return intercept ? intercept(handle) : handle()
    })
})

/** Each screen loads after the one around it, and React runs the next load only when a step is over. */
async function settle() {
    for (let i = 0; i < 5; i++) await dom.settle()
}
async function open(element: ReactElement) {
    await dom.mount(<AccessGate requireAdmin>{element}</AccessGate>)
    await settle()
}
async function press(name: string) {
    await dom.press(name)
    await settle()
}
async function openTrainer() {
    await open(<TrainersPanel />)
    await press(OPEN)
}
async function fill(amount = "15000", reason = "1월 운영분") {
    await dom.type(AMOUNT, amount)
    await dom.type("사유", reason)
}
const sent = () => http.post.mock.calls.filter(([url]) => String(url).startsWith(CREDITS)) as [string, Body][]
const asked = (path: string) => http.get.mock.calls.filter(([url]) => url === path).length

describe("the trainer list", () => {
    it("shows the owner the capacity and the credits of each trainer, and no email", async () => {
        credits.available = 14979
        await open(<TrainersPanel />)
        expect(screen()).toContain("김코치")
        expect(screen()).toContain("정원 3/10명, 7자리 남음")
        expect(screen()).toContain("크레딧 14,979")
        expect(screen()).not.toContain("example.invalid")
        expect(http.post).toHaveBeenCalledWith("/api/admin/accounts/search", { role: "TRAINER", page: 0, size: 20 }, expect.anything())
    })

    it.each([false, undefined, "true"])("asks for no credits for an admin with owner %j", async (owner) => {
        me = { role: "ADMIN", owner }
        await open(<TrainersPanel />)
        expect(screen()).toContain("정원 3/10명")
        expect(screen()).not.toContain("크레딧")
        await press("김코치 정원 관리")
        expect(screen()).toContain("크레딧은 소유자만 보고 지급할 수 있어요.")
        expect(names("INPUT")).toEqual(["바꿀 최대 회원 수"])
        expect(asked(CREDITS)).toBe(0)
    })

    it.each(["MEMBER", "TRAINER"])("shows a %s nothing", async (role) => {
        me = { role, owner: false }
        await open(<TrainersPanel />)
        expect(screen()).toContain("이 계정으로는 볼 수 없어요")
        expect(http.post).not.toHaveBeenCalled()
    })
})

describe("giving credits", () => {
    it("starts at 0, suggests nothing and cannot be sent like that", async () => {
        await openTrainer()
        expect(input(AMOUNT).value).toBe("0")
        expect(dom.button(REVIEW).disabled).toBe(true)
        expect(screen()).toContain("아직 지급한 크레딧이 없어 이 트레이너와 회원은 AI를 쓸 수 없어요.")
        expect(has("회수")).toBe(false)
        expect(sent()).toEqual([])
    })

    it("sends once, only after the confirmation, and is back at 0", async () => {
        await openTrainer()
        await fill()
        await press(REVIEW)
        for (const words of ["크레딧을 지급할까요?", "대상: 김코치", "0 → 15,000", "1월 운영분"]) expect(dialog()).toContain(words)
        expect(sent()).toEqual([])

        await press(GRANT)
        expect(sent()).toEqual([[`${CREDITS}/grant`, { requestId: expect.stringMatching(UUID), amount: 15000, reason: "1월 운영분" }]])
        expect(dialog()).toBeNull()
        expect(dom.focused()).toContain("15,000크레딧을 지급했어요")
        expect(input(AMOUNT).value).toBe("0")
        expect(input("사유").value).toBe("")
        expect(credits.available).toBe(15000)
    })

    it("asks for a reason without contact data", async () => {
        await openTrainer()
        await fill("100", "")
        await press(REVIEW)
        expect(dialog()).toBeNull()
        expect(screen()).toContain("사유를 입력하세요.")
        await dom.type("사유", "010-1234-5678")
        await press(REVIEW)
        expect(dialog()).toBeNull()
        expect(screen()).toContain("사유에 이메일, 전화번호, 링크를 넣지 마세요.")
        expect(sent()).toEqual([])
    })

    it("sends nothing when the confirmation is closed", async () => {
        await openTrainer()
        await fill()
        await press(REVIEW)
        // The first one is the icon in the corner of the sheet.
        await dom.press("닫기", 1)
        expect(dialog()).toBeNull()
        expect(sent()).toEqual([])
        expect(input(AMOUNT).value).toBe("15000")
    })

    it("does not give twice when the first answer was lost", async () => {
        intercept = (handle) => {
            handle()
            throw lost()
        }
        await openTrainer()
        await fill()
        await press(REVIEW)
        await press(GRANT)
        expect(sent()).toHaveLength(1)
        expect(screen()).toContain("15,000크레딧이 지급됐는지 확인하지 못했어요")
        // No other amount can be sent before this one is settled.
        expect(names("INPUT")).not.toContain(AMOUNT)

        intercept = null
        await press(AGAIN)
        expect(sent()).toHaveLength(2)
        expect(sent()[1]).toEqual(sent()[0])
        expect(credits.available).toBe(15000)
        expect(screen()).toContain("15,000크레딧은 이미 지급됐어요")
        expect(input(AMOUNT).value).toBe("0")
    })

    it("applies the same request when the first one never arrived", async () => {
        intercept = () => {
            throw refused(409, "CREDIT_BUSY")
        }
        await openTrainer()
        await fill()
        await press(REVIEW)
        await press(GRANT)
        expect(screen()).toContain("아직 15,000크레딧을 지급하지 못했어요")
        intercept = null
        await press(AGAIN)
        expect(sent()[1]).toEqual(sent()[0])
        expect(screen()).toContain("15,000크레딧을 지급했어요")
        expect(credits.available).toBe(15000)
    })

    it("shows the record after giving the request up, and starts over with another id", async () => {
        intercept = (handle) => {
            handle()
            throw refused(502)
        }
        await openTrainer()
        await fill()
        await press(REVIEW)
        await press(GRANT)
        await press("그만두기")
        expect(sent()).toHaveLength(1)
        for (const words of ["요청을 다시 보내지 않기로 했어요", "지급 15,000", "1월 운영분"]) expect(screen()).toContain(words)

        intercept = null
        await fill("5", "보정")
        await press(REVIEW)
        await press("5크레딧 지급")
        expect(sent()).toHaveLength(2)
        expect(sent()[1][1].requestId).not.toBe(sent()[0][1].requestId)
    })

    it("explains a refusal, keeps the reason and goes back to 0", async () => {
        intercept = () => {
            throw refused(409, "CREDIT_TRAINER_INACTIVE")
        }
        await openTrainer()
        await fill()
        await press(REVIEW)
        await press(GRANT)
        expect(screen()).toContain("크레딧을 지급하지 못했어요")
        expect(screen()).toContain("지금 이용 중인 트레이너가 아니라서")
        expect(has(AGAIN)).toBe(false)
        expect([input(AMOUNT).value, input("사유").value]).toEqual(["0", "1월 운영분"])
    })

    it("closes the screens when the server says that this is not the owner", async () => {
        intercept = () => {
            throw refused(403)
        }
        await openTrainer()
        await fill()
        await press(REVIEW)
        await press(GRANT)
        expect(screen()).toContain("이 계정으로는 볼 수 없어요")
        expect(screen()).not.toContain("김코치")
    })

    it("sends nothing after another tab signed in as someone else", async () => {
        await openTrainer()
        await fill()
        await press(REVIEW)
        const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
        const token = `${encode({ alg: "none" })}.${encode({ sub: "other@example.invalid" })}.sig`
        storage.set("auth-storage", JSON.stringify({ state: { token } }))
        await press(GRANT)
        expect(sent()).toEqual([])
        expect(screen()).toContain("이 계정으로는 볼 수 없어요")
    })
})

describe("taking credits back", () => {
    it("takes no more than what is left", async () => {
        credits.available = 100
        await openTrainer()
        await press("회수")
        expect(input("회수할 크레딧").value).toBe("0")
        await dom.type("회수할 크레딧", "101")
        expect(screen()).toContain("지금은 100크레딧까지 회수할 수 있어요.")
        expect(dom.button("회수 내용 확인").disabled).toBe(true)
        await dom.type("회수할 크레딧", "40")
        await dom.type("사유", "잘못 지급")
        await press("회수 내용 확인")
        expect(dialog()).toContain("100 → 60")
        await press("40크레딧 회수")
        expect(sent()).toEqual([[`${CREDITS}/revoke`, { requestId: expect.stringMatching(UUID), amount: 40, reason: "잘못 지급" }]])
        expect(credits.available).toBe(60)
    })

    it("does not carry a typed amount from one direction to the other", async () => {
        credits.available = 100
        await openTrainer()
        await fill("50")
        await press("회수")
        expect(input("회수할 크레딧").value).toBe("0")
    })

    it("is all there is for a trainer who is not active", async () => {
        Object.assign(credits, { active: false, available: 100 })
        await openTrainer()
        expect(screen()).toContain("지급할 수 없어요. 남은 크레딧은 회수할 수 있어요.")
        expect(names("INPUT")).toContain("회수할 크레딧")
        expect(names("INPUT")).not.toContain(AMOUNT)
    })
})

it("keeps the credits closed while the server does not have them", async () => {
    const others = http.get.getMockImplementation()!
    http.get.mockImplementation(async (url: string) => {
        if (url === CREDITS) throw refused(404)
        return others(url)
    })
    await openTrainer()
    expect(screen()).toContain("아직 크레딧을 지급할 수 없어요")
    expect(names("INPUT")).toEqual(["바꿀 최대 회원 수"])
})

describe("the browser's back button", () => {
    it("goes from a trainer back to the list, not off the page", async () => {
        await openTrainer()
        expect(history.entries).toHaveLength(2)
        // No account id and nothing typed gets into the history, and Next.js keeps its own state.
        expect(history.pushState.mock.calls[0]).toEqual([{ next: "kept", fitcoreAdminLayer: true }, ""])
        await popState()
        await settle()
        expect(has(OPEN)).toBe(true)
        expect(history.back).not.toHaveBeenCalled()
    })

    it("leaves no extra entry behind when the screen's own button was used", async () => {
        await openTrainer()
        await press("트레이너 목록")
        expect(has(OPEN)).toBe(true)
        expect(history.entries).toHaveLength(1)
    })
})

describe("suspending", () => {
    it("names how many connections end and needs a tick", async () => {
        const link = (linkId: string, status: string) => ({ linkId, accountIsTrainer: true, counterpartNickname: "회원", status, activeShareCount: 0 })
        links = [link("l1", "ACTIVE"), link("l2", "PAUSED")]
        await openTrainer()
        expect(screen()).toContain("일시 중지")
        await press("계정 정지")
        expect(dialog()).toContain("지금 연결된 2건이 바로 끝나요.")
        await press("사유")
        await press("정지")
        expect(http.post.mock.calls.filter(([url]) => url === SUSPEND)).toEqual([])
        expect(dialog()).toContain("확인한 뒤 선택해야 계정을 정지할 수 있어요.")
        await dom.check("대상 계정과 끝나는 연결을 확인했어요")
        await press("정지")
        expect(http.post.mock.calls.filter(([url]) => url === SUSPEND)).toHaveLength(1)
    })
})

/* ---------- operations ---------- */

function operations(patch: object = {}) {
    return {
        generatedAt: "2026-12-29T03:00:00Z",
        level: "OK",
        aiUsage: { level: "OK", usedCalls: 120, limitCalls: 1000, usedPercent: 12, warningPercent: 70, criticalPercent: 90 },
        aiSettlement: { level: "OK", overdueCount: 0, oldestOverdueMinutes: null, overdueAfterMinutes: 10, unknownCount: 0 },
        memory: { level: "OK", availableMiB: 949, lowSeconds: 0, lowBelowMiB: 400, criticalAfterSeconds: 300 },
        backup: { level: "OK", lastSucceededAt: "2026-12-28T18:05:00Z", ageHours: 8, maxAgeHours: 26, lastRunFailed: false },
        restoreDrill: { level: "OK", lastPassedAt: "2026-12-20T02:21:00Z", ageDays: 9, maxAgeDays: 30, durationSeconds: 1260, maxDurationSeconds: 3600, lastRunFailed: false },
        membership: { level: "OK", activeTrainers: 3, activeMemberships: 21, trainersAtCapacity: 0, trainersWithoutCapacity: 2, membersWithMultipleLinks: 0 },
        consentRevision: { level: "OK", noticeVersion: "2026-12-29.2", affectedMemberships: 21, outdatedConsents: 0 },
        audit: { level: "OK", windowDays: 30, counts: [{ action: "SOMETHING_NEW", count: 2 }, { action: "ADMIN_GRANTED", count: 0 }] },
        ...patch,
    }
}
const markupOf = (patch: object, adminLinks = true) =>
    renderToStaticMarkup(<OperationsView operations={parseOperations(operations(patch))} adminLinks={adminLinks} onRefresh={() => {}} />)

describe("operations", () => {
    it("asks once on the admin home, only after the role was confirmed", async () => {
        await dom.mount(<AdminToday />)
        expect(asked(OPERATIONS)).toBeLessThanOrEqual(asked("/api/trainer/me"))
        await settle()
        expect(asked(OPERATIONS)).toBe(1)
        expect(screen()).toContain("정원을 정하지 않은 트레이너 2명")
    })

    it.each(["MEMBER", "TRAINER", "ADMIN"])("asks nothing for a %s who is not the owner on the admin home", async (role) => {
        me = { role, owner: false }
        await dom.mount(<AdminToday />)
        await settle()
        expect(asked(OPERATIONS)).toBe(0)
        expect(screen()).toContain(role === "ADMIN" ? "확인할 일은 소유자에게만 나와요." : "이 계정으로는 볼 수 없어요")
    })

    it("shows the owner the metrics in the admin screens, and again on request", async () => {
        await open(<OperationsPanel />)
        expect(screen()).toContain("모든 지표가 정상이에요")
        expect(asked(OPERATIONS)).toBe(1)
        await press("새로고침")
        expect(asked(OPERATIONS)).toBe(2)
    })

    it.each([false, undefined, "true"])("asks for none for an admin with owner %j, and closes no other screen", async (owner) => {
        me = { role: "ADMIN", owner }
        await open(<OperationsPanel />)
        expect(screen()).toContain("운영 지표는 소유자만 볼 수 있어요")
        expect(asked(OPERATIONS)).toBe(0)
        expect(dom.all("A").map((el) => el.getAttribute("href"))).toEqual(["/operations"])
    })

    it("never calls something fine that could not be checked", () => {
        const markup = markupOf({ backup: { level: "UNKNOWN" }, membership: null, audit: undefined, level: "OK" })
        expect(markup).not.toContain("모든 지표가 정상이에요")
        expect(markup.match(/문제가 없다는 뜻은 아니에요/g)).toHaveLength(3)
        expect(markupOf({})).toContain("모든 지표가 정상이에요")
    })

    it("writes the level next to its colour", () => {
        const markup = markupOf({ backup: { ...operations().backup, level: "CRITICAL" } })
        expect(markup).toContain("위험")
        expect(markup).toContain("확인할 지표가 1개 있어요")
    })

    it("lists counted actions, unknown ones by their own name, and leaves zeros out", () => {
        const markup = markupOf({})
        expect(markup).toContain("SOMETHING_NEW")
        expect(markup).not.toContain("관리자 역할 부여")
    })

    it("has the ways to the money and the trainers only in the owner's admin screens", () => {
        expect(markupOf({}, true)).toContain("/admin/ai-budget")
        expect(markupOf({}, true)).toContain("/admin/accounts/trainers")
        expect(markupOf({}, false)).not.toContain("href=")
    })

    it("does not say 'nothing to do' while the server has no metrics", () => {
        const markup = renderToStaticMarkup(<TodoList operations={null} />)
        expect(markup).toContain("서버에 운영 지표가 열리면")
        expect(markup).not.toContain("지금 확인할 일이 없어요")
    })
})

describe("the admin menu", () => {
    const hrefs = (owner: boolean) => {
        const session = { access: { role: "ADMIN" as const, owner }, lock: () => {}, recheck: () => {} }
        const markup = renderToStaticMarkup(
            <AccessContext.Provider value={session}>
                <AdminNav />
            </AccessContext.Provider>,
        )
        expect(markup.match(/aria-current="page"/g)).toHaveLength(1)
        return [...markup.matchAll(/href="([^"]*)"/g)].map((match) => match[1])
    }
    const SHARED = ["/admin/accounts", "/admin/accounts/trainers", "/admin/accounts/audit"]

    it("leads only the owner to the metrics, the delegation and the money", () => {
        expect(hrefs(true)).toEqual([...SHARED, "/admin/accounts/operations", "/admin/delegation", "/admin/ai-budget"])
        expect(hrefs(false)).toEqual(SHARED)
    })
})
