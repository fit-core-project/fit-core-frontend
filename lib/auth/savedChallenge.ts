/**
 * Which email a code was asked for, kept while the person reads it. On a phone the browser often throws this tab away in the
 * meantime, and without this the code in the mail would be of no use.
 *
 * Only the address and the name of the request are kept, in this tab and until the code has expired. The code itself, the
 * password and the invitation are not.
 */
import { tabStorage } from "@/lib/persona/storage"
import type { EmailChallenge } from "./emailAuthApi"

const KEY = "fitcore_email_challenge"

export type ChallengePurpose = "signup" | "reset"

export interface SavedChallenge {
    email: string
    challenge: EmailChallenge
}

export function saveChallenge(purpose: ChallengePurpose, { email, challenge }: SavedChallenge): void {
    try {
        tabStorage().setItem(KEY, JSON.stringify({ purpose, email, ...challenge }))
    } catch {
        // storage blocked: the page goes on from memory
    }
}

export function readChallenge(purpose: ChallengePurpose): SavedChallenge | null {
    if (typeof window === "undefined") return null
    try {
        const saved = JSON.parse(tabStorage().getItem(KEY) ?? "null") as Record<string, unknown> | null
        if (saved?.purpose !== purpose) return null
        const { email, challengeId, expiresAt, resendAt } = saved
        if (typeof email !== "string" || typeof challengeId !== "string" || typeof expiresAt !== "number" || typeof resendAt !== "number") return null
        if (!/^[0-9a-f]{32}$/.test(challengeId) || expiresAt <= Date.now()) return null
        return { email, challenge: { challengeId, expiresAt, resendAt } }
    } catch {
        return null
    }
}

export function clearChallenge(): void {
    try {
        tabStorage().removeItem(KEY)
    } catch {
        // storage blocked: nothing was kept either
    }
}
