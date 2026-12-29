import type { MemberBudget } from "@/app/ai-budget/contract"
import { ContractError } from "@/app/trainer/contract"
import type { Capacity, Membership, ParticipationCode } from "@/app/trainer/members/membersApi"
import { runForAccount, SessionChangedError } from "@/app/trainer/session"
import { httpStatusOf } from "@/utils/activeWorkout"
import { sendPersonaRequest } from "./paidRequest"
import {
    CONTROL,
    isAllowed,
    isPersonaAnswer,
    parseCapacity,
    parseCode,
    parseDecided,
    parseDietAnswer,
    parseMembership,
    parseMemberships,
    parsePersonaBudget,
    parseSeed,
    parseState,
    PATHS,
    SEED,
    type DietAnswer,
    type Method,
    type Persona,
    type SandboxState,
    type SeedAnswer,
} from "./sandboxContract"
import { SandboxNotAppliedError, SandboxRequestError, sendSandboxRequest, type SandboxSend } from "./sandboxTransport"

/** The signed-in owner, as confirmed by the gate. Kept in memory for as long as the screen is open. */
export interface OwnerLogin {
    accountId: string
    /** Or where to get the token that is valid now: the screen stays open longer than one lasts. Asked before every request. */
    token: string | (() => Promise<string>)
}

/** Runs `send` as the owner, only while the app is still signed in as that account. Without a token nothing is sent. */
const sendAs = <T>({ accountId, token }: OwnerLogin, send: (token: string) => Promise<T>): Promise<T> =>
    runForAccount(accountId, async () => send(typeof token === "string" ? token : await token()))

/** Why a persona was closed. None of these can be repaired by sending the request again. */
export type CloseReason = "account" | "unauthorized" | "forbidden" | "notReady" | "notSandboxed"

/** The server's error code, or undefined when there was no such answer. */
export const sandboxCode = (cause: unknown): string | undefined =>
    cause instanceof SandboxRequestError ? cause.response?.data.code : undefined

function closeReason(cause: unknown): CloseReason | null {
    if (cause instanceof SessionChangedError) return "account"
    if (cause instanceof SandboxNotAppliedError) return "notSandboxed"
    const code = sandboxCode(cause)
    if (code === "SANDBOX_NOT_READY") return "notReady"
    if (code === "SANDBOX_HEADER_INVALID") return "notSandboxed"
    switch (httpStatusOf(cause)) {
        case 401:
            return "unauthorized"
        case 403:
            return "forbidden"
        default:
            return null
    }
}

export class SandboxClosedError extends Error {
    constructor() {
        super("[Sandbox] closed")
        this.name = "SandboxClosedError"
    }
}

export interface CallOptions {
    body?: unknown
    /** Only for what a button press started. A read with one is the check right before a write, so it counts as part of it. */
    signal?: AbortSignal
    /** A real AI request that the owner pays for. Only from a button press. */
    ai?: boolean
}

export interface PersonaSession {
    /** Unique per entry, so entering the same persona again starts from nothing. */
    readonly id: string
    readonly persona: Persona
    /** Cancels what is on its way. Later answers are dropped and later calls refused. */
    close: () => void
    /** Resolves only when the server answered as this persona. */
    confirm: () => Promise<true>
    /**
     * One request of a screen with its own endpoints. It has to be on the persona's list (`isAllowed`), goes out only after
     * the server answered as this persona, reads included, and is never sent twice.
     */
    call: <T>(method: Method, path: string, parse: (data: unknown) => T, options?: CallOptions) => Promise<T>
    /** The daily counts of this persona alone. */
    getBudget: () => Promise<MemberBudget>
    parseDiet: (text: string, signal: AbortSignal) => Promise<DietAnswer>
    revokeLink: (linkId: string) => Promise<void>
    // Trainer
    listMembers: () => Promise<Membership[]>
    getCapacity: () => Promise<Capacity>
    issueCode: () => Promise<ParticipationCode>
    revokeCode: () => Promise<void>
    decide: (applicationId: string, decision: "approve" | "reject") => Promise<Membership>
    // Member
    listApplications: () => Promise<Membership[]>
    apply: (code: string) => Promise<Membership>
    cancelApplication: (applicationId: string) => Promise<void>
}

interface PersonaOptions {
    owner: OwnerLogin
    persona: Persona
    onClosed: (reason: CloseReason) => void
    /** +1 at once when a write starts, before its checks, and -1 when it settled. */
    onWrite?: (change: 1 | -1) => void
    send?: SandboxSend
}

const nothing = () => undefined
let opened = 0

/**
 * One persona, from entering it to leaving it. Everything here is sent with the header, nothing is sent twice, and an
 * answer without the echo closes the persona. A write first asks the server who it is with the same header and is sent
 * only when the answer is this persona: a server that ignores the header would otherwise write to the owner's real account.
 * Before anything paid, the default `send` also asks for the allowance and, as the owner, for readiness (paidRequest.ts).
 */
export function openPersonaSession({ owner, persona, onClosed, onWrite, send = sendPersonaRequest }: PersonaOptions): PersonaSession {
    const ended = new AbortController()
    let confirming: Promise<true> | null = null

    const assertOpen = () => {
        if (ended.signal.aborted) throw new SandboxClosedError()
    }

    const shut = (reason: CloseReason): never => {
        assertOpen()
        ended.abort()
        onClosed(reason)
        throw new SandboxClosedError()
    }

    const assertAllowed = (method: Method, path: string) => {
        assertOpen()
        if (!isAllowed(persona, method, path)) throw new Error("[Sandbox] request not allowed")
    }

    const request = async (method: Method, path: string, options: CallOptions = {}) => {
        assertAllowed(method, path)
        const cancel = new AbortController()
        const stop = () => cancel.abort()
        for (const signal of [ended.signal, options.signal]) {
            if (signal?.aborted) stop()
            signal?.addEventListener("abort", stop)
        }
        try {
            const { body, ai } = options
            const answer = await sendAs(owner, (token) => {
                assertOpen()
                return send({ method, path, token, persona, body, ai, signal: cancel.signal })
            })
            assertOpen()
            return answer
        } catch (cause) {
            assertOpen()
            const reason = closeReason(cause)
            if (reason) return shut(reason)
            throw cause
        } finally {
            for (const signal of [ended.signal, options.signal]) signal?.removeEventListener("abort", stop)
        }
    }

    const askWhoIAm = async (): Promise<true> => {
        try {
            return isPersonaAnswer(await request("GET", PATHS.me), persona) ? true : shut("notSandboxed")
        } catch (cause) {
            if (cause instanceof ContractError) return shut("notSandboxed")
            throw cause
        }
    }

    /** Calls that start together share one check. The next call asks again. */
    const confirm = (): Promise<true> => {
        confirming ??= askWhoIAm().finally(() => {
            confirming = null
        })
        return confirming
    }

    const read = async <T>(path: string, parse: (data: unknown) => T): Promise<T> => parse(await request("GET", path))

    const call = async <T>(method: Method, path: string, parse: (data: unknown) => T, options?: CallOptions): Promise<T> => {
        assertAllowed(method, path)
        const write = method !== "GET" || options?.signal !== undefined
        if (write) onWrite?.(1)
        try {
            await confirm()
            return parse(await request(method, path, options))
        } finally {
            if (write) onWrite?.(-1)
        }
    }

    return {
        id: `${persona}:${++opened}`,
        persona,
        close: () => ended.abort(),
        confirm,
        call,
        getBudget: () => read(PATHS.budget, (data) => parsePersonaBudget(data, persona)),
        /** Call only from a button press: it reaches the real AI, counts for this persona and costs real money. */
        parseDiet: (text, signal) => call("POST", PATHS.parseDiet, parseDietAnswer, { body: { text }, signal, ai: true }),
        revokeLink: (linkId) => call("DELETE", PATHS.link(linkId), nothing),
        listMembers: () => read(PATHS.members, parseMemberships),
        getCapacity: () => read(PATHS.capacity, parseCapacity),
        issueCode: () => call("POST", PATHS.code, parseCode),
        revokeCode: () => call("DELETE", PATHS.code, nothing),
        decide: (applicationId, decision) => call("POST", PATHS.decision(applicationId, decision), parseDecided(applicationId)),
        listApplications: () => read(PATHS.applications, parseMemberships),
        apply: (code) => call("POST", PATHS.applications, parseMembership, { body: { code } }),
        cancelApplication: (applicationId) => call("DELETE", PATHS.application(applicationId), nothing),
    }
}

export type SandboxControl = Record<keyof typeof CONTROL, () => Promise<SandboxState>> & { seed: () => Promise<SeedAnswer> }

/** The calls about the sandbox itself. They run as the owner, so they carry no persona. */
export function createSandboxControl(owner: OwnerLogin, send: SandboxSend = sendSandboxRequest): SandboxControl {
    const call = (action: keyof typeof CONTROL) => (): Promise<SandboxState> =>
        sendAs(owner, async (token) => parseState(await send({ ...CONTROL[action], token, persona: null })))
    /** One request per call. A refusal or a lost answer is reported and never sent again from here. */
    const seed = () => sendAs(owner, async (token) => parseSeed(await send({ ...SEED, token, persona: null })))
    return { status: call("status"), prepare: call("prepare"), reset: call("reset"), seed }
}
