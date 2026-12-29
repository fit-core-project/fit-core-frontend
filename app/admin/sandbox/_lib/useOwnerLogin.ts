"use client"

import { useMemo } from "react"
import { useAccess } from "@/app/admin/accounts/_lib/accessSession"
import { useSignedIn } from "@/hooks/useLogin"
import { tokenForRequest } from "@/lib/session/renewal"
import type { OwnerLogin } from "./sandboxSession"
import { SandboxRequestError } from "./sandboxTransport"

/** Renewed first when it is about to expire. Without a token nothing was sent, as with a lost connection. */
async function currentToken(): Promise<string> {
    const token = await tokenForRequest().catch(() => null)
    if (!token) throw new SandboxRequestError("ERR_NETWORK")
    return token
}

/**
 * The current login, only when the server confirmed it as the owner without the sandbox header. Use inside AccessGate.
 * The same object for as long as the login goes on, so a renewed token closes no persona.
 */
export function useOwnerLogin(): OwnerLogin | null {
    const { access } = useAccess()
    const session = useSignedIn()
    const login = useMemo(() => (session && !session.demo ? { accountId: session.accountId, token: currentToken } : null), [session])
    return access.owner ? login : null
}
