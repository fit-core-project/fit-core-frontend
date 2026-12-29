import type { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { writeFailureMessage, type Message } from "@/app/admin/accounts/_lib/trainerAdminModel"
import {
    SESSION_CHANGED,
    createStaffCall,
    malformed,
    orClosed,
    readDay,
    readFlag,
    readInstant,
    readList,
    readOneOf,
    readRecord,
    readText,
    type StaffApiOptions,
} from "@/lib/api/staff/staffHttp"

/**
 * Research data contract (data.md), section 1: a member's own choice to be counted in the weekly averages. Separate from
 * every other consent, and each purpose from the others. Withdrawing works for every account, so nothing here may stand in
 * its way: not a missing notice, and not the switch of the trainer features.
 */

export const ANALYSIS_PURPOSES = ["TRAINING", "NUTRITION", "RECOMMENDATION"] as const
export type AnalysisPurpose = (typeof ANALYSIS_PURPOSES)[number]

export const ANALYSIS_LABEL: Record<AnalysisPurpose, string> = { TRAINING: "운동 기록 분석", NUTRITION: "식단 기록 분석", RECOMMENDATION: "추천 분석" }

const NOTICE_KEYS = ["title", "purpose", "items", "recipient", "retention", "refusal", "withdrawal"] as const
/** The server's own words. They are shown as they are, and nobody can agree without them. */
export type AnalysisNotice = Record<(typeof NOTICE_KEYS)[number], string>

export interface AnalysisConsentState {
    purpose: AnalysisPurpose
    /** In effect right now. */
    granted: boolean
    /** This account may opt in now. */
    available: boolean
    /** An earlier opt-in lost its effect. */
    reconsentRequired: boolean
    version: string | null
    grantedAt: string | null
    /** The first day whose records can be counted. */
    countedFrom: string | null
    notice: AnalysisNotice | null
}

/** A suspension or another role ends nothing here: the opt-in only stops being `granted`. */
const END_REASONS = ["USER", "LAPSED"] as const
export type AnalysisEndReason = (typeof END_REASONS)[number]

export interface AnalysisConsentEntry {
    purpose: AnalysisPurpose
    version: string | null
    grantedAt: string | null
    endedAt: string | null
    endReason: AnalysisEndReason | null
}

export interface AnalysisConsentOverview {
    consents: AnalysisConsentState[]
    history: AnalysisConsentEntry[]
}

const readVersion = (value: unknown): string | null => (typeof value === "string" && /^[A-Za-z0-9._-]{1,40}$/.test(value) ? value : null)

const readOptionalDay = (value: unknown): string | null => (value === null || value === undefined ? null : readDay(value))

/** Null unless every part is there: a notice with a gap is not a notice. */
function readNotice(value: unknown): AnalysisNotice | null {
    if (typeof value !== "object" || value === null) return null
    const raw = readRecord(value)
    const texts = NOTICE_KEYS.map((key) => [key, readText(raw[key])] as const)
    return texts.every(([, text]) => text !== null) ? (Object.fromEntries(texts) as AnalysisNotice) : null
}

function parseConsent(value: unknown): AnalysisConsentState {
    const raw = readRecord(value)
    return {
        purpose: readOneOf(raw.purpose, ANALYSIS_PURPOSES),
        granted: readFlag(raw.granted),
        available: readFlag(raw.available),
        reconsentRequired: readFlag(raw.reconsentRequired),
        version: readVersion(raw.version),
        grantedAt: readInstant(raw.grantedAt),
        countedFrom: readOptionalDay(raw.countedFrom),
        notice: readNotice(raw.notice),
    }
}

function parseEntry(value: unknown): AnalysisConsentEntry {
    const raw = readRecord(value)
    return {
        purpose: readOneOf(raw.purpose, ANALYSIS_PURPOSES),
        version: readVersion(raw.version),
        grantedAt: readInstant(raw.grantedAt),
        endedAt: readInstant(raw.endedAt),
        endReason: END_REASONS.find((reason) => reason === raw.endReason) ?? null,
    }
}

function parseOverview(value: unknown): AnalysisConsentOverview {
    const raw = readRecord(value)
    const consents = readList(raw.consents, parseConsent)
    // Every purpose exactly once, so a choice is never hidden or shown twice.
    const ordered = ANALYSIS_PURPOSES.map((purpose) => consents.find((item) => item.purpose === purpose) ?? malformed())
    return consents.length === ordered.length ? { consents: ordered, history: readList(raw.history, parseEntry) } : malformed()
}

/** The answer has to say that the change took effect. */
const parseChanged =
    (purpose: AnalysisPurpose, granted: boolean) =>
    (value: unknown): AnalysisConsentOverview => {
        const overview = parseOverview(value)
        return overview.consents.some((item) => item.purpose === purpose && item.granted === granted) ? overview : malformed()
    }

export function createAnalysisConsentApi(options: StaffApiOptions) {
    const call = createStaffCall(options)
    const { http } = options
    return {
        /** Null when this server does not offer it yet. */
        getOverview: (signal?: AbortSignal): Promise<AnalysisConsentOverview | null> =>
            orClosed(call(() => http.get("/api/v1/research/consents", { signal }), parseOverview)),
        /** `version` is the notice the member has just read. */
        grant: (purpose: AnalysisPurpose, version: string): Promise<AnalysisConsentOverview> =>
            call(() => http.put(`/api/v1/research/consents/${purpose}`, { version, confirmed: true }), parseChanged(purpose, true)),
        withdraw: (purpose: AnalysisPurpose): Promise<AnalysisConsentOverview> =>
            call(() => http.delete(`/api/v1/research/consents/${purpose}`), parseChanged(purpose, false)),
    }
}

/** Whether the member can opt in now, with the notice and version they would agree to. */
export const mayOptIn = (state: AnalysisConsentState): state is AnalysisConsentState & { version: string; notice: AnalysisNotice } =>
    !state.granted && state.available && state.version !== null && state.notice !== null

/**
 * Whether there is an opt-in left to withdraw. One that lost its effect, by a new notice, a suspension or another role,
 * stays stored with its `grantedAt` until the member withdraws it, also when this account can no longer opt in.
 */
export const isStored = (state: AnalysisConsentState): boolean => state.granted || state.reconsentRequired || state.grantedAt !== null

export function consentFailureMessage(error: TrainerAdminError): Message {
    if (error.code === SESSION_CHANGED) return { title: "다른 계정으로 로그인이 바뀌었어요", body: "화면을 새로고침해 지금 계정을 확인하세요." }
    if (error.kind === "conflict") return { title: "안내 내용이 바뀌었어요", body: "새 안내를 읽고 다시 선택하세요. 아직 동의되지 않았어요." }
    if (error.kind === "forbidden") return { title: "이 계정으로는 동의할 수 없어요", body: "일반 회원 계정에서만 분석에 동의할 수 있어요." }
    if (error.kind === "rate-limited") return { title: "동의를 너무 자주 바꿨어요", body: "하루 뒤에 다시 시도하세요. 철회는 언제든 할 수 있어요." }
    return writeFailureMessage(error)
}
