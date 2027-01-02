import { operationsApi } from "@/app/admin/accounts/_lib/consoleClient"
import type { Operations } from "@/app/admin/accounts/_lib/operationsApi"
import { TrainerAdminError, isAccessFailure, toTrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import trainerAdminApi from "@/app/admin/accounts/_lib/trainerAdminClient"
import { failureMessage, type Message } from "@/app/admin/accounts/_lib/trainerAdminModel"
import { SessionChangedError, runForAccount } from "@/app/trainer/session"
import { accessFailureMessage } from "@/lib/api/staff/delegationAccessApi"
import delegationAccess from "@/lib/api/staff/delegationAccessClient"
import { SESSION_CHANGED } from "@/lib/api/staff/staffHttp"

/**
 * Who sees the operations metrics (contracts 09 and role.md): the owner, and an invited operator who passed the second factor
 * in this login. An ordinary admin does not. The account's role says nothing here, since an operator may be a plain member,
 * and nothing of this page opens an admin screen. The server decides again on every request.
 */

export type Entry =
    /** `until`: when this login has to pass the second factor again. Null for the owner, who is never asked for it. */
    { kind: "open"; until: string | null } | { kind: "challenge" } | { kind: "closed" }

export type View =
    | Exclude<Entry, { kind: "open" }>
    /** `operations` is null when this server does not have the metrics yet. */
    | { kind: "metrics"; operations: Operations | null; until: string | null }

async function isOwner(signal: AbortSignal): Promise<boolean> {
    try {
        return (await trainerAdminApi.getAccess(signal)).owner
    } catch (cause) {
        // Without the trainer feature this server names no owner. Neither the grants nor the metrics depend on it.
        if (toTrainerAdminError(cause).kind === "disabled") return false
        throw cause
    }
}

/** The owner comes first: they can hold a grant as well, and must not be asked for a code because of it. */
export async function readEntry(signal: AbortSignal): Promise<Entry> {
    if (await isOwner(signal)) return { kind: "open", until: null }
    const access = await delegationAccess.getAccess(signal)
    if (!access?.grants.includes("OPERATOR")) return { kind: "closed" }
    return access.verified ? { kind: "open", until: access.verifiedUntil } : { kind: "challenge" }
}

/** The metrics are asked for only after the server has said that this login may see them. */
export async function readView(signal: AbortSignal): Promise<View> {
    const entry = await readEntry(signal)
    if (entry.kind !== "open") return entry
    try {
        return { kind: "metrics", operations: await operationsApi.getOperations(signal), until: entry.until }
    } catch (cause) {
        if (toTrainerAdminError(cause).kind !== "forbidden") throw cause
        // It ended in between. Asked once more and never in a loop: a server that says both yes and no keeps the page closed.
        const now = await readEntry(signal)
        return now.kind === "open" ? { kind: "closed" } : now
    }
}

/** Drops an answer that belongs to another account, which signed in from another tab in the meantime. */
export async function readAs<T>(accountId: string, read: () => Promise<T>): Promise<T> {
    try {
        return await runForAccount(accountId, read)
    } catch (cause) {
        throw cause instanceof SessionChangedError ? new TrainerAdminError("forbidden", SESSION_CHANGED) : cause
    }
}

/** setTimeout fires at once above this. */
const LONGEST_TIMER = 2 ** 31 - 1

/**
 * Milliseconds until the server wants a new code. Both times are the server's, so a wrong clock on this device neither shows
 * the metrics longer nor asks again and again. Null when there is nothing to wait for.
 */
export function verifiedFor(view: View | null): number | null {
    if (view?.kind !== "metrics" || !view.operations || !view.until) return null
    const left = Date.parse(view.until) - Date.parse(view.operations.generatedAt)
    return left > 0 ? Math.min(left, LONGEST_TIMER) : null
}

/* ---------- wording ---------- */

/** The shared texts of these two are for somebody who has just opened an invite. Here there is none. */
const MESSAGE: Record<string, Message> = {
    REAUTH_REQUIRED: { title: "다시 로그인해 주세요", body: "이 로그인으로는 인증할 수 없어요. 마이페이지에서 로그아웃한 뒤 다시 로그인하고 이 화면을 여세요." },
    MFA_NOT_ENROLLED: { title: "등록된 인증 앱이 없어요", body: "소유자에게 새 초대를 요청하고, 받은 링크에서 인증 앱을 등록하세요." },
}

export const CLOSED: Message = {
    title: "이 계정으로는 볼 수 없어요",
    body: "운영 지표는 소유자와, 초대받아 인증을 마친 위임 관리자만 볼 수 있어요. 권한을 새로 받았다면 다시 확인하세요.",
}

export const ISOLATED: Message = { title: "이전 화면에서는 볼 수 없어요", body: "운영 지표는 실제 계정으로 로그인했을 때만 볼 수 있어요." }

/** No other code can help, so the form goes away. After every other failure the next code may work. */
export const endsChallenge = (error: TrainerAdminError): boolean => isAccessFailure(error) || error.code === "MFA_NOT_ENROLLED"

export const stopMessage = (error: TrainerAdminError): Message =>
    (error.code && MESSAGE[error.code]) || (isAccessFailure(error) ? accessFailureMessage(error) : failureMessage(error))
