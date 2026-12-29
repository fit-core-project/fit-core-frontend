"use client"

import { OwnerGate } from "./OwnerGate"
import { SandboxHome } from "./SandboxHome"

/**
 * The older panel with its own copies of the role screens. No route shows it any more: /admin/sandbox opens the real screens
 * instead (RoleSwitch). Everything below has its own transport and never reads or writes the auth store.
 */
export function SandboxGate() {
    return <OwnerGate>{(owner) => <SandboxHome key={owner.accountId} owner={owner} />}</OwnerGate>
}
