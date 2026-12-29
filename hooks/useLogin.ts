import { useMemo } from "react"
import { decodeSession, type TrainerSession } from "@/app/trainer/session"
import { loginKeyOf } from "@/lib/session/token"
import { useAuthStore } from "@/store/authStore"

/**
 * Stays the same while a login goes on, also when its token is renewed, and changes with every other login. Use it as the
 * React key of a screen that must not outlive the login; the token would drop what the member is typing every hour.
 */
export const useLoginKey = (): string | null => useAuthStore(loginKeyOf)

/** Who is signed in: the same object for as long as the login goes on. */
export function useSignedIn(): TrainerSession | null {
    const login = useLoginKey()
    const { accountId = null, demo = false } = decodeSession(useAuthStore((state) => state.token)) ?? {}
    return useMemo(() => (login !== null && accountId !== null ? { accountId, demo } : null), [login, accountId, demo])
}
