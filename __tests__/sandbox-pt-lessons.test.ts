import { act, createElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { openPersonaSession, type PersonaSession } from "@/app/admin/sandbox/_lib/sandboxSession"
import type { SandboxRequest } from "@/app/admin/sandbox/_lib/sandboxTransport"
import PtExtension from "@/app/admin/sandbox/pt"
import * as dom from "./sandbox-pt-dom"
import { LINK_1, LINK_2, lost, NOW, SandboxServer, TODAY, uuid } from "./sandbox-pt-server"

/* The real screen, UI kit and persona session on React DOM. Only the server is a model, see sandbox-pt-server.ts. */

vi.mock("@/lib/axios/AxiosController", () => {
    throw new Error("the real account's HTTP client must not be loaded")
})
// What the integrator will do: ask `permits` for whatever the core list does not know.
vi.mock("@/app/admin/sandbox/_lib/sandboxContract", async (load) => {
    const actual = await load<typeof import("@/app/admin/sandbox/_lib/sandboxContract")>()
    const { permits } = await import("@/app/admin/sandbox/pt/allow")
    const isAllowed: typeof actual.isAllowed = (persona, method, path) =>
        actual.isAllowed(persona, method, path) || permits(method, path, persona)
    return { ...actual, isAllowed }
})

const { fetchSpy } = dom.installDom()
const { press, type, screen, dialog, has, button, focused } = dom

const MEMBER_1 = "회원 하나"
const MEMBER_2 = "회원 둘"
const SOON = "12월 29일 (화) 10:05~10:06"
const ENDED = "12월 29일 (화) 09:00~09:50"
const OUTCOME = /\/outcome$/

let server: SandboxServer
let session: PersonaSession
const onClosed = vi.fn()

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: NOW })
    server = new SandboxServer()
    onClosed.mockReset()
})
afterEach(async () => {
    await dom.unmount()
    vi.useRealTimers()
    // A refused role or path would have closed the persona or thrown.
    expect(onClosed).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
})

async function enter(persona: Persona) {
    session?.close()
    session = openPersonaSession({ owner: dom.OWNER, persona, onClosed, send: server.send })
    await dom.mount(createElement(PtExtension, { session, persona }))
}

async function enterTrainer(member = MEMBER_1) {
    await enter("TRAINER")
    await press(member)
}

async function pass(minutes: number) {
    await act(async () => {
        vi.advanceTimersByTime(minutes * 60_000)
    })
    await dom.settle()
}

async function register(quantity: number, extending = false) {
    await type(extending ? "연장할 횟수" : "등록할 횟수", String(quantity))
    await press(extending ? "횟수 연장" : "횟수 등록")
    await press(`${quantity}회 ${extending ? "연장" : "등록"}하기`)
}

/** Fails requests that match, before or after the server handled them. */
function breakOn(path: RegExp, answer: (handle: () => unknown, request: SandboxRequest) => unknown) {
    server.intercept = (request, handle) => (path.test(request.path) ? answer(handle, request) : handle())
}

describe("from a proposal to the remaining lessons", () => {
    it("runs through both roles", async () => {
        await enterTrainer()
        expect(screen()).toContain("잔여 미등록")

        await register(10)
        expect(focused()).toBe("횟수 10회 등록을 마쳤어요. 지금 잔여는 10회예요.")
        expect(screen()).toContain("잔여 10회")

        await press("5분 뒤 1분 수업 넣기")
        await press("제안 내용 확인")
        expect(dialog()).toContain(`이 시간으로 제안할까요? ${MEMBER_1} · ${SOON}`)
        expect(server.rows).toHaveLength(0)
        await press("제안 보내기")
        expect(focused()).toBe(`${SOON} · 제안을 보냈어요. 회원이 수락하면 확정돼요.`)
        expect(screen()).toContain(`${SOON} 수락 대기 회원의 답을 기다리고 있어요.`)
        expect(has(`${SOON} 수락`)).toBe(false)

        await enter("MEMBER_1")
        expect(screen()).toContain(`${SOON} 수락 대기 시작 시각 전에 수락해야 확정돼요.`)
        await press(`${SOON} 수락`)
        await press("일정 수락하기")
        expect(focused()).toBe(`${SOON} · 일정을 확정했어요.`)
        expect(screen()).toContain(`${SOON} 확정`)
        expect(server.rows[0].status).toBe("CONFIRMED")

        await enterTrainer()
        expect(has(`${SOON} 완료로 기록`)).toBe(false)
        const before = server.sent("GET").filter(({ path }) => path.endsWith("/summary")).length
        await pass(5)
        expect(server.sent("GET").filter(({ path }) => path.endsWith("/summary"))).toHaveLength(before)
        await pass(2)
        // Asked once when the lesson ended, and not again by itself.
        expect(server.sent("GET").filter(({ path }) => path.endsWith("/summary"))).toHaveLength(before + 1)
        expect(screen()).toContain("미처리 수업 1건")

        await press(`${SOON} 완료로 기록`)
        expect(dialog()).toContain("잔여 10회에서 1회 차감해요.")
        await press("완료로 기록하기")
        expect(focused()).toBe("수업 완료 기록을 마쳤어요. 지금 잔여는 9회예요.")
        expect(screen()).toContain("잔여 9회 등록 10회 완료 1회 차감 1회")
        expect(has(`${SOON} 완료로 기록`)).toBe(false)

        await enter("MEMBER_1")
        expect(screen()).toContain("잔여 9회 등록 10회 완료 1회 차감 1회")
    })

    it("checks who the server answers as before every request of the screen", async () => {
        await enter("MEMBER_1")
        server.requests = []
        await press("PT 횟수 새로고침")
        expect(server.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
            "GET /api/trainer/me",
            `GET /api/trainer/pt/links/${LINK_1}/sessions/summary`,
        ])
        for (const request of server.requests) {
            expect(request).toMatchObject({ persona: "MEMBER_1", token: dom.OWNER.token })
        }
    })
})

describe("lesson count", () => {
    it("promises no deduction it cannot know, and reports the server's number", async () => {
        server.addEnded(LINK_1)
        await enterTrainer()
        await register(10) // after the lesson ended
        await press(`${ENDED} 완료로 기록`)
        expect(dialog()).toContain("수업이 끝난 뒤에 처음 등록한 횟수라면 차감하지 않아요.")
        expect(dialog()).not.toContain("정정")
        await press("완료로 기록하기")
        expect(focused()).toBe("수업 완료 기록을 마쳤어요. 지금 잔여는 10회예요.")
        expect(screen()).toContain("완료 1회 차감 0회")
    })

    it("completes a lesson without any registered count", async () => {
        server.addEnded(LINK_1)
        await enterTrainer()
        await press(`${ENDED} 완료로 기록`)
        expect(dialog()).toContain("등록된 횟수가 없어 차감 없이 완료 기록만 남아요.")
        await press("완료로 기록하기")
        expect(focused()).toBe("수업 완료 기록을 마쳤어요. 등록된 횟수는 없어요.")
    })

    it("does not deduct a missed lesson", async () => {
        server.grant(LINK_1, 5)
        server.addEnded(LINK_1)
        await enterTrainer()
        await press(`${ENDED} 불참으로 기록`)
        await press("불참으로 기록하기")
        expect(screen()).toContain("잔여 5회 등록 5회 완료 0회 차감 0회")
    })

    it("explains a refused completion when nothing remains, and extends", async () => {
        server.grant(LINK_1, 1)
        server.addEnded(LINK_1, "08:00", "08:50")
        server.addEnded(LINK_1)
        await enterTrainer()
        await press("12월 29일 (화) 08:00~08:50 완료로 기록")
        await press("완료로 기록하기")
        await press(`${ENDED} 완료로 기록`)
        expect(dialog()).toContain("잔여 횟수가 없어 처리되지 않을 수 있어요.")
        await press("완료로 기록하기")
        expect(focused()).toContain("잔여 횟수가 부족해 처리하지 않았어요.")
        expect(screen()).toContain("잔여 횟수 소진")

        await register(3, true)
        await press(`${ENDED} 완료로 기록`)
        await press("완료로 기록하기")
        expect(screen()).toContain("잔여 2회 등록 4회 완료 2회 차감 2회")
    })

    it.each(["0", "1000", "1.5", "-1", "열"])("does not send %s as a quantity", async (value) => {
        await enterTrainer()
        await type("등록할 횟수", value)
        expect(button("횟수 등록").disabled).toBe(true)
        expect(screen()).toContain("1부터 999까지 숫자로 입력해 주세요.")
    })

    it("hides the number when it could not be read again", async () => {
        server.grant(LINK_1, 7)
        await enterTrainer()
        expect(screen()).toContain("잔여 7회")
        breakOn(/summary$/, () => {
            throw lost()
        })
        await press("PT 횟수 새로고침")
        expect(screen()).toContain("수업 횟수를 불러오지 못했어요")
        expect(screen()).not.toContain("잔여 7회")
        // Not while the next attempt is on its way either.
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        breakOn(/summary$/, async (handle) => {
            await held
            return handle()
        })
        await press("다시 불러오기")
        expect(screen()).not.toContain("수업 횟수를 불러오지 못했어요")
        expect(screen()).not.toContain("잔여 7회")
        release()
        await dom.settle()
        expect(screen()).toContain("잔여 7회")
    })
})

describe("a lesson write whose answer was lost", () => {
    beforeEach(async () => {
        server.grant(LINK_1, 10)
        server.addEnded(LINK_1)
        await enterTrainer()
        breakOn(OUTCOME, (handle) => {
            handle()
            throw lost()
        })
        await press(`${ENDED} 완료로 기록`)
        await press("완료로 기록하기")
    })
    const writes = () => server.sent("POST").map(({ body }) => body as { requestId: string })

    it("is settled by the very same request and counts once", async () => {
        expect(focused()).toContain("이미 처리됐을 수 있으니")
        expect(screen()).toContain("확인할 요청: 수업 완료 기록")
        await type("연장할 횟수", "5")
        expect(button("횟수 연장").disabled).toBe(true)

        server.intercept = null
        await press("같은 요청으로 결과 확인")
        expect(writes()).toHaveLength(2)
        expect(writes()[1]).toEqual(writes()[0])
        expect(focused()).toBe("수업 완료 기록을 마쳤어요. 지금 잔여는 9회예요.")
        expect(screen()).toContain("완료 1회 차감 1회")
        expect(screen()).not.toContain("확인할 요청")
    })

    it.each([429, 500])("stays open when the check itself gets %d", async (status) => {
        breakOn(OUTCOME, () => {
            throw Object.assign(new Error("http"), { response: { status, data: {} } })
        })
        await press("같은 요청으로 결과 확인")
        expect(screen()).toContain("확인할 요청: 수업 완료 기록")
        await type("연장할 횟수", "5")
        expect(button("횟수 연장").disabled).toBe(true)
        server.intercept = null
        await press("같은 요청으로 결과 확인")
        expect(new Set(writes().map(({ requestId }) => requestId)).size).toBe(1)
        expect(screen()).toContain("잔여 9회")
    })

    it("survives a failed reload of the links", async () => {
        breakOn(/links$/, () => {
            throw lost()
        })
        await press("연결된 회원 새로고침")
        expect(screen()).toContain("연결을 불러오지 못했어요")
        expect(screen()).toContain("확인할 요청: 수업 완료 기록")
    })
})

it("gives every new write its own request id", async () => {
    await enterTrainer()
    await register(1)
    await register(2, true)
    const ids = server.sent("POST").map(({ body }) => (body as { requestId: string }).requestId)
    expect(new Set(ids).size).toBe(2)
    expect(screen()).toContain("등록 3회")
})

describe("appointments", () => {
    const propose = (linkId: string, over: object = {}) => {
        const row = { date: TODAY, startTime: "15:00", endTime: "16:00", status: "PENDING" as const, version: 0 }
        const saved = { id: uuid(), linkId, ...row, ...over }
        server.rows.push(saved)
        return saved
    }
    const LATER = "12월 29일 (화) 15:00~16:00"

    it("lets the member decline", async () => {
        propose(LINK_1)
        await enter("MEMBER_1")
        await press(`${LATER} 거절`)
        await press("제안 거절하기")
        expect(focused()).toBe(`${LATER} · 제안을 거절했어요.`)
        expect(screen()).toContain(`${LATER} 거절됨`)
        expect(has(`${LATER} 수락`)).toBe(false)
    })

    it.each(["TRAINER", "MEMBER_1"] as const)("lets %s cancel a confirmed lesson", async (persona) => {
        propose(LINK_1, { status: "CONFIRMED", version: 1 })
        await enter(persona)
        if (persona === "TRAINER") await press(MEMBER_1)
        await press(`${LATER} 일정 취소`)
        await press("일정 취소하기")
        expect(server.rows[0].status).toBe("CANCELLED")
        expect(screen()).toContain(`${LATER} 취소됨`)
    })

    it("sends nothing when the question is closed", async () => {
        propose(LINK_1)
        await enter("MEMBER_1")
        await press(`${LATER} 수락`)
        await press("닫기", 0)
        expect(dialog()).toBeNull()
        expect(server.sent("POST")).toEqual([])
    })

    it("shows the current state when the proposal was cancelled meanwhile", async () => {
        const row = propose(LINK_1)
        await enter("MEMBER_1")
        Object.assign(row, { status: "CANCELLED", version: 1 })
        await press(`${LATER} 수락`)
        await press("일정 수락하기")
        expect(focused()).toBe("그 사이 일정이 바뀌었어요. 최신 내용을 확인한 뒤 다시 골라 주세요.")
        expect(screen()).toContain(`${LATER} 취소됨`)
    })

    it("takes accepting away once the lesson has started", async () => {
        propose(LINK_1, { startTime: "10:03" })
        await enter("MEMBER_1")
        expect(has("12월 29일 (화) 10:03~16:00 수락")).toBe(true)
        await pass(4)
        expect(has("12월 29일 (화) 10:03~16:00 수락")).toBe(false)
        expect(screen()).toContain("시작 시각이 지나 수락할 수 없어요.")
    })

    it("refuses an overlapping proposal without saying whose time it is", async () => {
        propose(LINK_2)
        await enterTrainer()
        await type("시작", "15:30")
        await press("제안 내용 확인") // the end was filled in, one hour later
        await press("제안 보내기")
        expect(focused()).toBe("이 시간에는 예약할 수 없어요. 다른 시간을 골라 주세요.")
        expect(server.rows).toHaveLength(1)
    })

    it("does not offer a proposal in the past or without an end", async () => {
        await enterTrainer()
        await type("시작", "09:00")
        expect(screen()).toContain("이미 지난 시간이에요.")
        expect(button("제안 내용 확인").disabled).toBe(true)
        await type("시작", "12:00")
        await type("종료", "11:00")
        expect(screen()).toContain("종료 시각은 같은 날의 시작 시각보다 늦어야 해요.")
        expect(button("제안 내용 확인").disabled).toBe(true)
    })

    it("points at the list when the answer to a proposal was lost", async () => {
        await enterTrainer()
        breakOn(/appointments$/, (handle) => {
            handle()
            throw lost()
        })
        await press("5분 뒤 1분 수업 넣기")
        await press("제안 내용 확인")
        await press("제안 보내기")
        expect(focused()).toContain("아래 일정에서 상태를 먼저 확인해 주세요.")
        expect(screen()).toContain(`${SOON} 수락 대기`)
    })

    it("sends one request however often it is pressed", async () => {
        await enterTrainer()
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        breakOn(/appointments$/, async (handle) => {
            await held
            return handle()
        })
        await press("5분 뒤 1분 수업 넣기")
        await press("제안 내용 확인")
        const confirm = button("제안 보내기")
        await act(async () => {
            dom.click(confirm)
            dom.click(confirm)
        })
        await dom.settle()
        expect(button("제안 보내기").disabled).toBe(true)
        release()
        await dom.settle()
        expect(server.sent("POST")).toHaveLength(1)
        expect(server.rows).toHaveLength(1)
    })
})

describe("partners", () => {
    it("asks nothing about a member before one is chosen, and only about that one", async () => {
        server.grant(LINK_1, 3)
        server.grant(LINK_2, 8)
        await enter("TRAINER")
        expect(screen()).toContain("상대를 골라 주세요.")
        expect(server.sent().map(({ path }) => path)).toEqual(["/api/trainer/links"])

        server.requests = []
        await press(MEMBER_2)
        expect(screen()).toContain("잔여 8회")
        expect(server.sent().every(({ path }) => path.includes(LINK_2))).toBe(true)

        await press(MEMBER_1)
        expect(screen()).toContain("잔여 3회")
        expect(screen()).not.toContain("잔여 8회")
    })

    it("does not carry an unsent quantity over to another member", async () => {
        await enterTrainer(MEMBER_1)
        await type("등록할 횟수", "42")
        await press(MEMBER_2)
        expect(dom.input("등록할 횟수").value).toBe("")
    })

    it("tells members of the same name apart", async () => {
        server.links.forEach((link) => (link.alias = "같은 이름"))
        await enter("TRAINER")
        expect(dom.names().filter((name) => name.startsWith("같은 이름 · "))).toHaveLength(2)
    })

    it("says how to connect when nobody is connected", async () => {
        server.links = []
        await enter("MEMBER_1")
        expect(screen()).toContain("회원으로 신청하고 트레이너로 승인한 뒤 새로고침해 주세요.")
        expect(has("PT 횟수 새로고침")).toBe(false)
    })

    it("sends nothing when the session belongs to another persona", async () => {
        session = openPersonaSession({ owner: dom.OWNER, persona: "TRAINER", onClosed, send: server.send })
        await dom.mount(createElement(PtExtension, { session, persona: "MEMBER_1" }))
        expect(screen()).toBe("")
        expect(server.requests).toEqual([])
    })

    it("starts from nothing for a new entry of the same persona", async () => {
        await enterTrainer()
        await type("등록할 횟수", "42")
        await enter("TRAINER")
        expect(screen()).toContain("상대를 골라 주세요.")
        expect(server.sent("GET").filter(({ path }) => path === "/api/trainer/links")).toHaveLength(2)
    })

    it("has no link that leaves the sandbox", async () => {
        server.addEnded(LINK_1)
        for (const persona of ["TRAINER", "MEMBER_1"] as const) {
            await enter(persona)
            if (persona === "TRAINER") await press(MEMBER_1)
            expect(dom.all("A")).toEqual([])
        }
    })
})
