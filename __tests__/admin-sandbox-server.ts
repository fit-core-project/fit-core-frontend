import { vi } from "vitest"
import finalizeGolden from "@/docs/ops/golden-examples/finalize.response.golden.json"
import generateGolden from "@/docs/ops/golden-examples/generate.response.success.golden.json"
import { getKstToday } from "@/utils/date"
import { sandboxAnswer } from "./ai-budget-fixtures"

/** A backend that follows "Owner role sandbox: backend contract", behind a stubbed fetch. All data is synthetic. */

export const BASE = "https://api.example.invalid"
export const HEADER = "X-FitCore-Sandbox"

export interface Sent {
    /** "METHOD /path" */
    call: string
    persona: string | null
    body: unknown
    init: RequestInit
}

export interface Reply {
    status?: number
    body?: unknown
    /** What the response header says. The persona of the request unless given; null for none. */
    echo?: string | null
}

type Answer = Reply | ((sent: Sent) => Reply | Promise<Reply>)

/** The trainer and ten members. */
export const READY = {
    ready: true,
    personas: [
        { key: "TRAINER", role: "TRAINER", nickname: "샌드박스 트레이너" },
        ...Array.from({ length: 10 }, (_, index) => ({ key: `MEMBER_${index + 1}`, role: "MEMBER", nickname: `샌드박스 회원 ${index + 1}` })),
    ],
}
/** A server from before there were more than two members. */
export const READY_THREE = { ready: true, personas: READY.personas.slice(0, 3) }
/** The first three are there and wait for the others. */
export const HALF_READY = { ready: false, personas: READY.personas.slice(0, 3) }
export const NOT_READY = { ready: false, personas: [] }

export const SEED = "POST /api/v1/admin/sandbox/seed"
export const seeded = (patch: object = {}) => ({ status: "CREATED", members: 10, baseDate: "2026-12-29", version: "coach-1", ...patch })

export const membership = (applicationId: string, status: string, partnerAlias: string) => ({
    applicationId,
    status,
    partnerAlias,
    linkId: status === "ACTIVE" ? `link-${applicationId}` : null,
    createdAt: "2026-12-29T03:00:00Z",
})

/** What a persona is told about its own counts. */
export const budget = (patch: object = {}) => sandboxAnswer({ dayKst: getKstToday(), ...patch })

export const READINESS = "GET /api/v1/ai/readiness"
export const readiness = (...readyFeatures: string[]) => ({ paidReady: readyFeatures.length > 0, readyFeatures })

export const me = (persona: string | null) => ({
    role: persona === "TRAINER" ? "TRAINER" : persona ? "MEMBER" : "ADMIN",
    applicationStatus: "NONE",
    owner: persona === null,
})

/** PT ids are UUIDs, unlike the ids of the membership answers above. */
export const LINK_1 = "0a1b2c3d-0000-4000-8000-000000000001"
export const LINK_2 = "0a1b2c3d-0000-4000-8000-000000000002"
export const LESSON = "0a1b2c3d-0000-4000-8000-0000000000aa"
export const pt = (linkId: string) => `/api/trainer/pt/links/${linkId}`

const link = (linkId: string, partnerAlias: string) => ({ linkId, partnerAlias, createdAt: "2026-12-29T03:00:00Z" })
export const trainerLinks = [link(LINK_1, "PT 회원 1"), link(LINK_2, "PT 회원 2")]

const summary = {
    version: 0,
    registered: 10,
    completed: 0,
    deducted: 0,
    remaining: 10,
    futureConfirmed: 0,
    weekConfirmed: 0,
    weekPending: 0,
    nextAppointment: null,
    unprocessed: [],
    unprocessedCount: 0,
}

export const generated = generateGolden
export const FINAL_ID = finalizeGolden.routineFinalId
export const saved = { ...finalizeGolden, finalRoutinePayload: { ...finalizeGolden.finalRoutinePayload, summaryTitle: "서버에 저장된 제목" } }

export function sandboxServer() {
    const sent: Sent[] = []
    const answers = new Map<string, Answer>()
    /** Lessons per link: what one role writes, the other one reads. */
    const lessons = new Map<string, Record<string, unknown>>()

    const ptOf = (linkId: string): Record<string, Answer> => ({
        [`GET ${pt(linkId)}/appointments`]: () => ({ body: lessons.has(linkId) ? [lessons.get(linkId)] : [] }),
        [`POST ${pt(linkId)}/appointments`]: ({ body }) => {
            lessons.set(linkId, { ...(body as object), id: LESSON, linkId, status: "PENDING", version: 0 })
            return { body: lessons.get(linkId) }
        },
        [`POST ${pt(linkId)}/appointments/${LESSON}/accept`]: () => {
            lessons.set(linkId, { ...lessons.get(linkId), status: "CONFIRMED", version: 1 })
            return { body: lessons.get(linkId) }
        },
        [`GET ${pt(linkId)}/sessions/summary`]: { body: summary },
        [`GET /api/trainer/shares/received/${linkId}`]: { body: [] },
        [`GET /api/trainer/shares/links/${linkId}`]: { body: [] },
        [`GET /api/trainer/shares/links/${linkId}/consent`]: {
            body: { linkId, granted: false, grantedAt: null, sensitiveAllowed: false, noticeVersion: "share-v1", notice: [] },
        },
    })

    const defaults: Record<string, Answer> = {
        "GET /api/v1/admin/sandbox": { body: READY },
        "POST /api/v1/admin/sandbox": { body: READY },
        "POST /api/v1/admin/sandbox/reset": { body: READY },
        // The real one is not in the sandbox: with the header it is refused.
        [READINESS]: ({ persona }) =>
            persona === null ? { body: readiness("ROUTINE", "DIET", "WORKOUT", "SUPPLEMENT") } : { status: 403, body: { code: "SANDBOX_ROUTE_BLOCKED" } },
        "GET /api/trainer/me": ({ persona }) => ({ body: me(persona) }),
        "GET /api/trainer/ai-budget/me": () => ({ body: budget() }),
        "GET /api/trainer/members": { body: [membership("a1", "ACTIVE", "샌드박스 회원 1"), membership("a2", "PENDING", "샌드박스 회원 2")] },
        "GET /api/trainer/members/capacity": { body: { maxMembers: 10, activeCount: 1, remaining: 9 } },
        "POST /api/trainer/members/code": { body: { code: "SYNTHETIC-CODE", expiresAt: "2026-12-30T03:00:00Z" } },
        "GET /api/trainer/members/applications": ({ persona }) => ({ body: [membership("b1", "ACTIVE", `${persona}의 트레이너`)] }),
        "POST /api/ai/parse-diet": { body: { items: [{ food_name: "제육볶음", kcal: 520.4, protein_g: 31 }] } },
        "GET /api/trainer/links": ({ persona }) => ({
            body: persona === "TRAINER" ? trainerLinks : [link(persona === "MEMBER_1" ? LINK_1 : LINK_2, `${persona}의 PT 트레이너`)],
        }),
        "GET /api/trainer/privacy/consents": { body: { consents: [] } },
        "GET /api/routines/finals": { body: { content: [], last: true } },
        "POST /api/routines/generate": { body: generated },
        [`POST /api/routines/drafts/${generated.routineDraftId}/finalize`]: {
            body: { routineFinalId: FINAL_ID, routineDraftId: generated.routineDraftId },
        },
        [`GET /api/routines/finals/${FINAL_ID}`]: { body: saved },
        ...ptOf(LINK_1),
        ...ptOf(LINK_2),
    }

    const fetchStub = vi.fn(async (url: string, init: RequestInit) => {
        const persona = new Headers(init.headers).get(HEADER)
        const request: Sent = {
            call: `${init.method} ${url.startsWith(BASE) ? url.slice(BASE.length) : url}`,
            persona,
            body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
            init,
        }
        sent.push(request)
        const route = request.call.split("?")[0]
        const answer = answers.get(request.call) ?? answers.get(route) ?? defaults[route] ?? { status: 204 }
        const { status = 200, body, echo = persona } = typeof answer === "function" ? await answer(request) : answer
        if (init.signal?.aborted) throw new DOMException("aborted", "AbortError")
        const text = body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body)
        return new Response(text, { status, headers: echo === null ? {} : { [HEADER]: echo } })
    })

    return {
        fetch: fetchStub,
        sent,
        calls: () => sent.map(({ call }) => call),
        /** "PERSONA METHOD /path", or "owner …" for what went out without the header. */
        trail: () => sent.map(({ call, persona }) => `${persona ?? "owner"} ${call}`),
        on: (call: string, answer: Answer) => void answers.set(call, answer),
        /** What was sent as a persona. */
        asPersona: () => sent.filter(({ persona }) => persona !== null),
    }
}

export function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((done) => {
        resolve = done
    })
    return { promise, resolve }
}
