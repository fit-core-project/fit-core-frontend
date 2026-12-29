import { useSyncExternalStore } from "react"
import { readRequestAccountId, resolveGate, subscribeAccount } from "@/app/trainer/session"
import { staffOptions } from "@/lib/api/staff/staffClient"
import { useAuthStore } from "@/store/authStore"
import { useLoginKey, useSignedIn } from "./useLogin"

export interface RealAccount {
    accountId: string
    /** Another login of the same account has another key. */
    login: string
}

/**
 * Who is signed in, or null while that is unclear, for the demo and for a test role. The gate alone would let a test role
 * through, because its page is signed in as that role.
 */
export function useRealAccount(): RealAccount | null {
    const login = useLoginKey()
    const session = useSignedIn()
    const isLoading = useAuthStore((state) => state.isLoading)
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    // Isolated until the browser has said otherwise, so the server never renders something that has to disappear.
    const isIsolated = useSyncExternalStore(subscribeAccount, staffOptions.isIsolated, () => true)

    const gate = resolveGate({ isLoading, session, demoMode: isIsolated, requestAccountId })
    return gate === "ready" && session && login !== null ? { accountId: session.accountId, login } : null
}
