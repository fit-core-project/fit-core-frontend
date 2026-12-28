import AxiosController from "@/lib/axios/AxiosController"

export type ConsentPurpose = "SERVICE" | "SENSITIVE" | "QUALITY"

export interface ConsentNotice {
    title: string
    purpose: string
    items: string
    recipient: string
    retention: string
    refusal: string
    withdrawal: string
}

export interface ConsentState {
    purpose: ConsentPurpose
    granted: boolean
    /** A new grant is accepted now. */
    available: boolean
    /** Granted earlier, but the notice or the account status changed, so it has no effect. */
    reconsentRequired: boolean
    /** Version of the notice shown; sent back when granting. */
    version: string
    grantedAt: string | null
    withdrawnAt: string | null
    notice: ConsentNotice
}

export interface ConsentHistory {
    purpose: ConsentPurpose
    action: "GRANTED" | "WITHDRAWN"
    /** LAPSED: the notice or account status had changed before the member consented again. */
    reason: "USER" | "SERVICE_WITHDRAWN" | "ACCOUNT" | "LAPSED"
    version: string
    occurredAt: string
}

export interface ConsentOverview {
    consents: ConsentState[]
    history: ConsentHistory[]
}

export type LatencyBucket = "LT_1S" | "LT_3S" | "LT_10S" | "LT_30S" | "GE_30S"

export interface FeatureQuality {
    feature: string
    suppressed: boolean
    requests: number | null
    fallbackPercent: number | null
    failurePercent: number | null
    latencyP50: LatencyBucket | null
    latencyP95: LatencyBucket | null
    errorCodes: { code: string; count: number }[]
}

export interface QualityReport {
    from: string
    through: string
    minCohort: number
    features: FeatureQuality[]
    corrections: { feature: string; type: string; members: number }[]
    testSuggestions: string[]
}

const CONSENTS = "/api/trainer/privacy/consents"

const privacyApi = {
    getConsents: () => AxiosController.get<ConsentOverview>(CONSENTS),
    grant: (purpose: ConsentPurpose, version: string) =>
        AxiosController.put<ConsentOverview>(`${CONSENTS}/${purpose}`, { version, confirmed: true }),
    withdraw: (purpose: ConsentPurpose) => AxiosController.delete<ConsentOverview>(`${CONSENTS}/${purpose}`),
    getReports: () => AxiosController.get<QualityReport[]>("/api/trainer/privacy/reports"),
}

export default privacyApi
