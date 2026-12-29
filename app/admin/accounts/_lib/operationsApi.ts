import {
    createCall,
    isRecord,
    malformed,
    readCode,
    readCount,
    readInstant,
    readRecord,
    toTrainerAdminError,
    type ApiOptions,
    type Raw,
    type TrainerAdminHttp,
} from "./trainerAdminApi"

/**
 * Operations metrics adapter: GET /api/trainer/admin/operations, contract 09 sections O1 to O5.
 *
 * - Read-only. Every value is a count, a time or a level. There is no money, name or account id in it, and any field that
 *   is not listed here is dropped, so one added by mistake never reaches the screen.
 * - A section that is missing, unreadable or "UNKNOWN" says that it cannot be checked. It is never shown as fine.
 * - The thresholds come from the response. This build knows none of them.
 */
export const OPERATIONS_PATH = "/api/trainer/admin/operations"

/** From best to worst, as the server orders them. */
export const LEVELS = ["OK", "UNKNOWN", "WARNING", "CRITICAL"] as const
export type Level = (typeof LEVELS)[number]

/** `data` is null when the numbers cannot be shown. A warning keeps its level even then. */
export interface Health<T> {
    level: Level
    data: T | null
}

export interface AiUsage {
    usedCalls: number
    /** 0 means that paid AI is closed. */
    limitCalls: number
    usedPercent: number | null
    warningPercent: number
    criticalPercent: number
}

export interface AiSettlement {
    overdueCount: number
    oldestOverdueMinutes: number | null
    overdueAfterMinutes: number
    /** Calls whose real cost was never confirmed. They stay charged in full. */
    unknownCount: number
}

export interface Memory {
    availableMiB: number
    lowSeconds: number
    lowBelowMiB: number
    criticalAfterSeconds: number
}

export interface Backup {
    /** Null when no good backup is recorded. */
    lastSucceededAt: string | null
    ageHours: number | null
    maxAgeHours: number
    lastRunFailed: boolean
}

export interface RestoreDrill {
    lastPassedAt: string | null
    ageDays: number | null
    maxAgeDays: number
    durationSeconds: number | null
    maxDurationSeconds: number
    lastRunFailed: boolean
}

export interface Membership {
    activeTrainers: number
    activeMemberships: number
    trainersAtCapacity: number
    trainersWithoutCapacity: number
    membersWithMultipleLinks: number
}

export interface ConsentRevision {
    noticeVersion: string
    affectedMemberships: number
    outdatedConsents: number
}

export interface AuditCounts {
    windowDays: number
    /** The server's own action names. One this build does not know is shown as it is. */
    counts: { action: string; count: number }[]
}

export interface Operations {
    generatedAt: string
    level: Level
    aiUsage: Health<AiUsage>
    aiSettlement: Health<AiSettlement>
    memory: Health<Memory>
    backup: Health<Backup>
    restoreDrill: Health<RestoreDrill>
    membership: Health<Membership>
    consentRevision: Health<ConsentRevision>
    audit: Health<AuditCounts>
}

const VERSION_PATTERN = /^[\w.-]{1,40}$/

export const worstOf = (levels: readonly Level[]): Level =>
    levels.reduce<Level>((worst, level) => (LEVELS.indexOf(level) > LEVELS.indexOf(worst) ? level : worst), "OK")

const readLevel = (value: unknown): Level => LEVELS.find((level) => level === value) ?? "UNKNOWN"

const count = (value: unknown): number => readCount(value) ?? malformed()
/** Null is an answer here ("none recorded"). Anything else that is not a count is not. */
const optionalCount = (value: unknown): number | null => (value === null || value === undefined ? null : count(value))
const optionalInstant = (value: unknown): string | null => (value === null || value === undefined ? null : (readInstant(value) ?? malformed()))
const text = (value: unknown, pattern: RegExp): string => (typeof value === "string" && pattern.test(value) ? value : malformed())

/** One bad section must not hide the other seven, so its failure stays inside it. */
function readHealth<T>(value: unknown, read: (raw: Raw) => T): Health<T> {
    if (!isRecord(value)) return { level: "UNKNOWN", data: null }
    const level = readLevel(value.level)
    if (level === "UNKNOWN") return { level, data: null }
    try {
        return { level, data: read(value) }
    } catch {
        // "Fine" without readable numbers is not fine.
        return { level: level === "OK" ? "UNKNOWN" : level, data: null }
    }
}

function readAiUsage(raw: Raw): AiUsage {
    const limitCalls = count(raw.limitCalls)
    const usedPercent = optionalCount(raw.usedPercent)
    if (limitCalls > 0 && usedPercent === null) malformed()
    return {
        usedCalls: count(raw.usedCalls),
        limitCalls,
        usedPercent,
        warningPercent: count(raw.warningPercent),
        criticalPercent: count(raw.criticalPercent),
    }
}

const readSettlement = (raw: Raw): AiSettlement => ({
    overdueCount: count(raw.overdueCount),
    oldestOverdueMinutes: optionalCount(raw.oldestOverdueMinutes),
    overdueAfterMinutes: count(raw.overdueAfterMinutes),
    unknownCount: count(raw.unknownCount),
})

const readMemory = (raw: Raw): Memory => ({
    availableMiB: count(raw.availableMiB),
    lowSeconds: count(raw.lowSeconds),
    lowBelowMiB: count(raw.lowBelowMiB),
    criticalAfterSeconds: count(raw.criticalAfterSeconds),
})

const readBackup = (raw: Raw): Backup => ({
    lastSucceededAt: optionalInstant(raw.lastSucceededAt),
    ageHours: optionalCount(raw.ageHours),
    maxAgeHours: count(raw.maxAgeHours),
    lastRunFailed: raw.lastRunFailed === true,
})

const readDrill = (raw: Raw): RestoreDrill => ({
    lastPassedAt: optionalInstant(raw.lastPassedAt),
    ageDays: optionalCount(raw.ageDays),
    maxAgeDays: count(raw.maxAgeDays),
    durationSeconds: optionalCount(raw.durationSeconds),
    maxDurationSeconds: count(raw.maxDurationSeconds),
    lastRunFailed: raw.lastRunFailed === true,
})

const readMembership = (raw: Raw): Membership => ({
    activeTrainers: count(raw.activeTrainers),
    activeMemberships: count(raw.activeMemberships),
    trainersAtCapacity: count(raw.trainersAtCapacity),
    trainersWithoutCapacity: count(raw.trainersWithoutCapacity),
    membersWithMultipleLinks: count(raw.membersWithMultipleLinks),
})

const readConsent = (raw: Raw): ConsentRevision => ({
    noticeVersion: text(raw.noticeVersion, VERSION_PATTERN),
    affectedMemberships: count(raw.affectedMemberships),
    outdatedConsents: count(raw.outdatedConsents),
})

function readAudit(raw: Raw): AuditCounts {
    if (!Array.isArray(raw.counts)) malformed()
    return {
        windowDays: count(raw.windowDays),
        counts: raw.counts.map((item) => {
            const entry = readRecord(item)
            return { action: readCode(entry.action) ?? malformed(), count: count(entry.count) }
        }),
    }
}

export function parseOperations(value: unknown): Operations {
    const raw = readRecord(value)
    const sections = {
        aiUsage: readHealth(raw.aiUsage, readAiUsage),
        aiSettlement: readHealth(raw.aiSettlement, readSettlement),
        memory: readHealth(raw.memory, readMemory),
        backup: readHealth(raw.backup, readBackup),
        restoreDrill: readHealth(raw.restoreDrill, readDrill),
        membership: readHealth(raw.membership, readMembership),
        consentRevision: readHealth(raw.consentRevision, readConsent),
        audit: readHealth(raw.audit, readAudit),
    }
    return {
        generatedAt: readInstant(raw.generatedAt) ?? malformed(),
        // A section that could not be read here counts too, so the summary is never better than what is below it.
        level: worstOf([readLevel(raw.level), ...Object.values(sections).map((section) => section.level)]),
        ...sections,
    }
}

export function createOperationsApi({ http, enabled, isDemo }: ApiOptions<Pick<TrainerAdminHttp, "get">>) {
    const call = createCall({ enabled, isDemo })
    return {
        /** Null when this backend does not have the endpoint yet. A 401 or 403 fails and closes the admin screens. */
        async getOperations(signal?: AbortSignal): Promise<Operations | null> {
            try {
                return await call(() => http.get(OPERATIONS_PATH, { signal }), parseOperations)
            } catch (cause) {
                const error = toTrainerAdminError(cause)
                if (error.kind === "not-found" || error.code === "FEATURE_DISABLED") return null
                throw error
            }
        },
    }
}
