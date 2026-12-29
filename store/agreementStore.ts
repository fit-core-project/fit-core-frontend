/**
 * Whether the signed-in account accepted the current terms and privacy policy. The server decides: nothing here is kept
 * in the browser, and an answer counts only for the login (token) it was asked with.
 */
import { create } from "zustand"
import agreementApiClient, { type Agreement } from "@/lib/api/auth/agreementApiClient"
import { PRIVACY_VERSION, TERMS_VERSION } from "@/app/terms/version"
import { useAuthStore } from "@/store/authStore"
import { rememberJoinedHere } from "@/store/signupState"

/**
 * - "checking": no answer yet. "failed": the check did not get one.
 * - "required": the member has to tick the boxes. "outdated": the server asks for texts this build does not have.
 */
export type AgreementPhase = "checking" | "failed" | "required" | "outdated" | "accepted"

/** Why the boxes are shown again. "changed": the server refused the version (409). "unsaved": it could not be saved. */
export type AgreementNotice = "changed" | "unsaved"

interface AgreementState {
    token: string | null
    phase: AgreementPhase
    notice: AgreementNotice | null
    /** Goes up when earlier ticks no longer count, so the form starts empty again. */
    round: number
}

export const useAgreementStore = create<AgreementState>()(() => ({ token: null, phase: "checking", notice: null, round: 0 }))

const phaseFor = (state: AgreementState, token: string | null): AgreementPhase => (token && state.token === token ? state.phase : "checking")

export function useAgreementPhase(): AgreementPhase {
    const token = useAuthStore((state) => state.token)
    return useAgreementStore((state) => phaseFor(state, token))
}

export const isAgreementAccepted = (token: string | null): boolean => phaseFor(useAgreementStore.getState(), token) === "accepted"

/** Requests are sent with the stored token, which another tab may have replaced. Consent must not reach that account. */
function isCurrentLogin(token: string): boolean {
    if (useAuthStore.getState().token !== token) return false
    try {
        return JSON.parse(localStorage.getItem("auth-storage") ?? "null")?.state?.token === token
    } catch {
        return false
    }
}

function settle(token: string, phase: AgreementPhase, notice: AgreementNotice | null = null) {
    useAgreementStore.setState(({ round }) => ({ token, phase, notice, round: notice === "changed" ? round + 1 : round }))
}

const isShownHere = (answer: Agreement) => answer.termsVersion === TERMS_VERSION && answer.privacyVersion === PRIVACY_VERSION

function apply(token: string, answer: Agreement, notice: AgreementNotice | null = null) {
    if (answer.accepted) {
        rememberJoinedHere()
        settle(token, "accepted")
    } else {
        settle(token, isShownHere(answer) ? "required" : "outdated", notice)
    }
}

/** The login whose member ticked both boxes on /login before leaving for the provider. Memory only, used once. */
let tickedLogin: string | null = null

export function carryTickedConsent(token: string): void {
    tickedLogin = token
}

let running: { token: string; done: Promise<void> } | null = null

/** Asks the server. Rejects with the request error, after the phase became "failed". */
export function checkAgreement(token: string): Promise<void> {
    if (isAgreementAccepted(token)) return Promise.resolve()
    if (running?.token === token) return running.done
    const done = askServer(token).finally(() => {
        if (running?.done === done) running = null
    })
    running = { token, done }
    return done
}

async function askServer(token: string): Promise<void> {
    settle(token, "checking")
    const ticked = tickedLogin === token
    tickedLogin = null
    try {
        const answer = await agreementApiClient.get()
        if (!isCurrentLogin(token)) return
        if (ticked && !answer.accepted && isShownHere(answer)) await acceptAgreement(token)
        else apply(token, answer)
    } catch (error) {
        if (useAuthStore.getState().token === token) settle(token, "failed")
        throw error
    }
}

/** Call only when the member ticked both required boxes. Never rejects: the phase and the notice say what happened. */
export async function acceptAgreement(token: string): Promise<void> {
    if (!isCurrentLogin(token)) return
    try {
        const answer = await agreementApiClient.accept()
        if (isCurrentLogin(token)) apply(token, answer, "unsaved")
    } catch (error) {
        if (!isCurrentLogin(token)) return
        if ((error as { response?: { status?: number } } | null)?.response?.status !== 409) return settle(token, "required", "unsaved")
        // The ticks were for texts that no longer apply. Ask what applies now instead of sending them again.
        try {
            const answer = await agreementApiClient.get()
            if (isCurrentLogin(token)) apply(token, answer, "changed")
        } catch {
            if (isCurrentLogin(token)) settle(token, "failed")
        }
    }
}

/** An expired login cannot be checked. Leaves a screen with a way out instead of an endless wait. */
export function failAgreementCheck(token: string): void {
    if (!isAgreementAccepted(token)) settle(token, "failed")
}
