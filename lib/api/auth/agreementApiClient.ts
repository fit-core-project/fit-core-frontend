import AxiosController from "@/lib/axios/AxiosController"
import { PRIVACY_VERSION, TERMS_VERSION } from "@/app/terms/version"

const PATH = "/api/v1/auth/agreements"

/** The versions the server asks for now, and whether this account accepted them. */
export interface Agreement {
    termsVersion: string
    privacyVersion: string
    accepted: boolean
}

/** An answer that is not exactly this shape is a failed check, never an acceptance. */
function readAgreement(data: unknown): Agreement {
    const { termsVersion, privacyVersion, accepted } = (data ?? {}) as Partial<Record<keyof Agreement, unknown>>
    if (typeof termsVersion !== "string" || typeof privacyVersion !== "string" || typeof accepted !== "boolean") {
        throw new Error("[Runtime Guard] Unexpected agreements response")
    }
    return { termsVersion, privacyVersion, accepted }
}

const agreementApiClient = {
    get: async (): Promise<Agreement> => readAgreement(await AxiosController.get<unknown>(PATH)),

    /**
     * Only after the member ticked both required boxes. Sends the versions of the texts this build shows, never the ones
     * the server just named: the member has not seen those. The server answers 409 when they differ.
     */
    accept: async (): Promise<Agreement> =>
        readAgreement(
            await AxiosController.post<unknown>(PATH, { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, accepted: true }),
        ),
}

export default agreementApiClient
