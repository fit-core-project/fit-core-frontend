import type { SandboxRequest } from "@/app/admin/sandbox/_lib/sandboxTransport"
import { SandboxRequestError } from "@/app/admin/sandbox/_lib/sandboxTransport"
import finalizeGolden from "@/docs/ops/golden-examples/finalize.response.golden.json"
import generateGolden from "@/docs/ops/golden-examples/generate.response.success.golden.json"
import { sandboxAnswer } from "./ai-budget-fixtures"

/** 2026-12-29 12:00 in Korea: the day sandboxAnswer() counts for. */
export const NOON = Date.parse("2026-12-29T03:00:00Z")
export const TODAY = "2026-12-29"

export const OWNER_ID = "owner-1"
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
export const OWNER = { accountId: OWNER_ID, token: `${encode({ alg: "none" })}.${encode({ sub: OWNER_ID })}.sig` }

/** The owner's storage. The session check may read the login; nothing may be written, and nothing else may be read. */
export function ownerStorage() {
    const log = { reads: [] as string[], writes: [] as string[] }
    const stored = JSON.stringify({ state: { token: OWNER.token } })
    return {
        log,
        storage: {
            getItem: (key: string) => (log.reads.push(key), key === "auth-storage" ? stored : null),
            setItem: (key: string) => void log.writes.push(key),
            removeItem: (key: string) => void log.writes.push(key),
        },
    }
}

export const DRAFT_ID = generateGolden.routineDraftId
export const generated = (patch: object = {}) => ({ ...structuredClone(generateGolden), ...patch })

export const FINAL_ID = finalizeGolden.routineFinalId
/** A saved routine as the server lists it. */
export const final = (finalId: string, patch: object = {}, payload: object = {}) => ({
    ...structuredClone(finalizeGolden),
    routineFinalId: finalId,
    routineDraftId: `draft-of-${finalId}`,
    targetWorkoutDate: "2026-12-20",
    finalRoutinePayload: { ...structuredClone(finalizeGolden.finalRoutinePayload), summaryTitle: `저장된 ${finalId}`, ...payload },
    ...patch,
})
export const page = (content: object[], last = true) => ({ content, last })

export const refused = (status: number, code?: string) => new SandboxRequestError("ERR_BAD_RESPONSE", { status, data: { code } })
export const lost = () => new SandboxRequestError("ERR_NETWORK")

type Endpoint = "me" | "budget" | "generate" | "finalize" | "finals" | "final"
const endpointOf = ({ method, path }: SandboxRequest): Endpoint => {
    if (method === "GET" && path === "/api/trainer/me") return "me"
    if (method === "GET" && path === "/api/trainer/ai-budget/me") return "budget"
    if (method === "POST" && path === "/api/routines/generate") return "generate"
    if (method === "POST" && /^\/api\/routines\/drafts\/[^/]+\/finalize$/.test(path)) return "finalize"
    if (method === "GET" && path.startsWith("/api/routines/finals?")) return "finals"
    if (method === "GET" && path.startsWith("/api/routines/finals/")) return "final"
    throw new Error(`unexpected ${method} ${path}`)
}

/** Answers the real session in place of the network and keeps every request it was sent. */
export function fakeServer() {
    const requests: (SandboxRequest & { endpoint: Endpoint })[] = []
    const answers: Record<Endpoint, (request: SandboxRequest) => unknown> = {
        me: ({ persona }) => ({ role: persona === "TRAINER" ? "TRAINER" : "MEMBER", owner: false }),
        budget: () => sandboxAnswer(),
        generate: () => generated(),
        finalize: () => ({ routineFinalId: FINAL_ID, routineDraftId: DRAFT_ID }),
        finals: () => page([final("old-1"), final("old-2")]),
        final: ({ path }) => final(path.split("/").pop()!),
    }
    return {
        requests,
        answers,
        /** How often an endpoint was reached. */
        count: (endpoint: Endpoint) => requests.filter((request) => request.endpoint === endpoint).length,
        of: (endpoint: Endpoint) => requests.filter((request) => request.endpoint === endpoint),
        send: async (request: SandboxRequest): Promise<unknown> => {
            const endpoint = endpointOf(request)
            requests.push({ ...request, endpoint })
            const answer = await answers[endpoint](request)
            if (answer instanceof Error) throw answer
            return answer
        },
    }
}
export type FakeServer = ReturnType<typeof fakeServer>
