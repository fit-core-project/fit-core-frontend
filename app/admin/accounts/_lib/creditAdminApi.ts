import {
    PAGE_SIZE,
    TrainerAdminError,
    createCall,
    isIdentifier,
    isOutcomeUnknown,
    malformed,
    parsePage,
    readCount,
    readInstant,
    readRecord,
    readText,
    toTrainerAdminError,
    type ApiOptions,
    type PageResult,
    type TrainerAdminHttp,
    type Unknown,
} from "./trainerAdminApi"

/**
 * Trainer credit adapter: contract 03, sections C1 and C2. The only file that knows these paths and fields.
 *
 * - Owner only. A delegated admin gets 403, so the screens do not even ask for one.
 * - A trainer starts at 0. Only a grant or a revoke changes that: there is no payment, automatic grant or expiry.
 * - The request id is made once per confirmed form and is sent again unchanged after an unclear answer. The server applies
 *   it once and answers `changed: false` from then on.
 */
export const CREDITS_PATH = "/api/trainer/admin/credits"

/** For one request. The total has no limit in the contract. */
export const CREDIT_MAX = 1_000_000
export const REASON_MAX = 200

export const CREDIT_KINDS = ["GRANT", "REVOKE"] as const
export type CreditKind = (typeof CREDIT_KINDS)[number]

export interface CreditBalance {
    /** False when this is no active trainer now. Then the server takes credits back but gives none. */
    active: boolean
    /** Can be used now. */
    available: number
    /** Reserved by AI calls that are running or were never confirmed. */
    held: number
    spent: number
}

export interface CreditRequest {
    kind: CreditKind
    requestId: string
    amount: number
    reason: string
}

export interface CreditEntry {
    adjustmentId: string
    kind: CreditKind | Unknown
    amount: number
    availableAfter: number
    reason: string | null
    /** Null once that account was erased. */
    actorId: string | null
    createdAt: string | null
}

export interface CreditResult {
    /** False when the server had applied this request before. It was not applied twice. */
    changed: boolean
    balance: CreditBalance
}

const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const count = (value: unknown): number => readCount(value) ?? malformed()

/** The id must be the one that was asked for, so one trainer's balance is never shown or judged as another's. */
const parseBalance =
    (trainerId: string) =>
    (value: unknown): CreditBalance => {
        const raw = readRecord(value)
        if (raw.trainerId !== trainerId || typeof raw.active !== "boolean") malformed()
        return { active: raw.active, available: count(raw.available), held: count(raw.held), spent: count(raw.spent) }
    }

function parseEntry(value: unknown): CreditEntry {
    const raw = readRecord(value)
    return {
        adjustmentId: isIdentifier(raw.adjustmentId) ? raw.adjustmentId : malformed(),
        kind: CREDIT_KINDS.find((kind) => kind === raw.kind) ?? "UNKNOWN",
        amount: count(raw.amount),
        availableAfter: count(raw.availableAfter),
        reason: readText(raw.reason),
        actorId: isIdentifier(raw.actorId) ? raw.actorId : null,
        createdAt: readInstant(raw.createdAt),
    }
}

/** Only an answer about exactly this request says that it was applied. */
const parseResult =
    (trainerId: string, request: CreditRequest) =>
    (value: unknown): CreditResult => {
        const raw = readRecord(value)
        const adjustment = readRecord(raw.adjustment)
        const same = adjustment.requestId === request.requestId && adjustment.kind === request.kind && adjustment.amount === request.amount
        if (!same || typeof raw.changed !== "boolean") malformed()
        return { changed: raw.changed, balance: parseBalance(trainerId)(raw.account) }
    }

const creditUrl = (trainerId: string, action = ""): string =>
    `${CREDITS_PATH}/${isIdentifier(trainerId) ? trainerId : malformed()}${action}`

const ACTION: Record<CreditKind, string> = { GRANT: "/grant", REVOKE: "/revoke" }

/** The last check before a request leaves the browser. Zero, the value the form starts with, is never sent. */
function requireBody({ kind, requestId, amount, reason }: CreditRequest): { requestId: string; amount: number; reason: string } {
    const text = reason.trim()
    const valid =
        CREDIT_KINDS.includes(kind) &&
        UUID_PATTERN.test(requestId) &&
        Number.isInteger(amount) &&
        amount >= 1 &&
        amount <= CREDIT_MAX &&
        text !== "" &&
        text.length <= REASON_MAX &&
        !/[\r\n]/.test(text)
    if (!valid) throw new TrainerAdminError("invalid")
    return { requestId, amount, reason: text }
}

/** The same request may be sent again: it was not applied, or it is not known whether it was. */
export const canRepeat = (error: TrainerAdminError): boolean =>
    isOutcomeUnknown(error) || error.code === "CREDIT_BUSY" || error.kind === "rate-limited"

export function createCreditAdminApi({ http, enabled, isDemo }: ApiOptions<TrainerAdminHttp>) {
    const call = createCall({ enabled, isDemo })
    return {
        /** Null when the server has no credits for this account or does not have them yet. Only the credits close then. */
        async getBalance(trainerId: string, signal?: AbortSignal): Promise<CreditBalance | null> {
            try {
                return await call(async () => http.get(creditUrl(trainerId), { signal }), parseBalance(trainerId))
            } catch (cause) {
                const error = toTrainerAdminError(cause)
                if (error.kind === "forbidden" || error.kind === "not-found" || error.code === "FEATURE_DISABLED") return null
                throw error
            }
        },

        /** Gives or takes back. Only through adjustCreditsAs, which checks who is asking. */
        adjust: (trainerId: string, request: CreditRequest): Promise<CreditResult> =>
            call(async () => http.post(creditUrl(trainerId, ACTION[request.kind]), requireBody(request)), parseResult(trainerId, request)),

        /** Newest first. Entries cannot be edited or deleted. */
        listHistory: (trainerId: string, page: number, signal?: AbortSignal): Promise<PageResult<CreditEntry>> =>
            call(async () => http.get(creditUrl(trainerId, "/history"), { signal, params: { page, size: PAGE_SIZE } }), parsePage(parseEntry)),
    }
}
