/**
 * Whether the signed-in account accepted the current terms and privacy policy. The server decides: nothing here is kept
 * in the browser, and an answer counts only for the login it was asked with. A renewed token is still that login, so
 * private screens stay open; another account, another role and signing in again are asked about anew.
 */
import { create } from "zustand"
import agreementApiClient, { type Agreement } from "@/lib/api/auth/agreementApiClient"
import { isPersonaPage } from "@/lib/persona/page"
import { isSameLogin, loginKeyOf, readStoredLogin } from "@/lib/session/token"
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
    /** `loginKeyOf` the login that `phase` is about. */
    login: string | null
    phase: AgreementPhase
    notice: AgreementNotice | null
    /** Goes up when earlier ticks no longer count, so the form starts empty again. */
    round: number
}

export const useAgreementStore = create<AgreementState>()(() => ({ login: null, phase: "checking", notice: null, round: 0 }))

const phaseFor = (state: AgreementState, login: string | null): AgreementPhase => (login && state.login === login ? state.phase : "checking")

/** The login that `token` belongs to, for a token this page got from the auth store. */
const loginOf = (token: string | null) => loginKeyOf({ token, loginId: useAuthStore.getState().loginId })

export function useAgreementPhase(): AgreementPhase {
    const login = useAuthStore(loginKeyOf)
    return useAgreementStore((state) => phaseFor(state, login))
}

export const isAgreementAccepted = (token: string | null): boolean => phaseFor(useAgreementStore.getState(), loginOf(token)) === "accepted"

const isLoginHere = (login: string | null) => login !== null && loginKeyOf(useAuthStore.getState()) === login

/** Requests are sent with the stored token, which another tab may have replaced. Consent must not reach that account. */
const isCurrentLogin = (login: string | null) =>
    isLoginHere(login) && isSameLogin(readStoredLogin().token, useAuthStore.getState().token)

function settle(login: string | null, phase: AgreementPhase, notice: AgreementNotice | null = null) {
    useAgreementStore.setState(({ round }) => ({ login, phase, notice, round: notice === "changed" ? round + 1 : round }))
}

const isShownHere = (answer: Agreement) => answer.termsVersion === TERMS_VERSION && answer.privacyVersion === PRIVACY_VERSION

function apply(login: string | null, answer: Agreement, notice: AgreementNotice | null = null) {
    if (answer.accepted) {
        rememberJoinedHere()
        settle(login, "accepted")
    } else {
        settle(login, isShownHere(answer) ? "required" : "outdated", notice)
    }
}

/** The token of the login whose member ticked both boxes on /login before leaving for the provider. Memory only, used once. */
let tickedLogin: string | null = null

export function carryTickedConsent(token: string): void {
    tickedLogin = token
}

let running: { login: string | null; done: Promise<void> } | null = null

/**
 * Asks the server. Rejects with the request error, after the phase became "failed". A test role is not asked: nobody signed
 * up for it, and the server keeps the consent of accounts away from it.
 */
export function checkAgreement(token: string): Promise<void> {
    if (isAgreementAccepted(token)) return Promise.resolve()
    const login = loginOf(token)
    if (isPersonaPage()) {
        settle(login, "accepted")
        return Promise.resolve()
    }
    if (running?.login === login) return running.done
    const done = askServer(token, login).finally(() => {
        if (running?.done === done) running = null
    })
    running = { login, done }
    return done
}

async function askServer(token: string, login: string | null): Promise<void> {
    settle(login, "checking")
    const ticked = tickedLogin === token
    tickedLogin = null
    try {
        const answer = await agreementApiClient.get()
        if (!isCurrentLogin(login)) return
        if (ticked && !answer.accepted && isShownHere(answer)) await sendConsent(login)
        else apply(login, answer)
    } catch (error) {
        if (isLoginHere(login)) settle(login, "failed")
        throw error
    }
}

/** Call only when the member ticked both required boxes. Never rejects: the phase and the notice say what happened. */
export const acceptAgreement = (token: string): Promise<void> => sendConsent(loginOf(token))

async function sendConsent(login: string | null): Promise<void> {
    if (!isCurrentLogin(login)) return
    try {
        const answer = await agreementApiClient.accept()
        if (isCurrentLogin(login)) apply(login, answer, "unsaved")
    } catch (error) {
        if (!isCurrentLogin(login)) return
        if ((error as { response?: { status?: number } } | null)?.response?.status !== 409) return settle(login, "required", "unsaved")
        // The ticks were for texts that no longer apply. Ask what applies now instead of sending them again.
        try {
            const answer = await agreementApiClient.get()
            if (isCurrentLogin(login)) apply(login, answer, "changed")
        } catch {
            if (isCurrentLogin(login)) settle(login, "failed")
        }
    }
}

/** An expired login cannot be checked. Leaves a screen with a way out instead of an endless wait. */
export function failAgreementCheck(token: string): void {
    if (!isAgreementAccepted(token)) settle(loginOf(token), "failed")
}
