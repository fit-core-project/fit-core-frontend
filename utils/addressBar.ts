/**
 * The state of this history entry without the Next router's part. With that in it, the router takes the call for its own:
 * it keeps the address that has the secret and can write it back. Without it, the router takes the new address over.
 */
function stateWithoutRouter(): Record<string, unknown> | null {
    const state: Record<string, unknown> = { ...window.history.state }
    delete state.__NA
    delete state.__PRIVATE_NEXTJS_INTERNALS_TREE
    return Object.keys(state).length > 0 ? state : null
}

/** Drops a token or a code from the address bar and the history. Call it as soon as the address has been read. */
export function scrubAddress(pathname: string): void {
    window.history.replaceState(stateWithoutRouter(), "", pathname)
}
