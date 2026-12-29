import { SessionChangedError, runForAccount } from "@/app/trainer/session"
import { TrainerAdminError, toTrainerAdminError, type AccountSummary } from "./trainerAdminApi"
import trainerAdminApi from "./trainerAdminClient"
import { TARGET_ROLE, availableActions, type Actor, type RoleAction } from "./trainerAdminModel"

/**
 * Sends one role change as `actor`, the account this screen was opened with. Nothing is sent unless the server confirmed
 * that account as the owner and the target may be changed. Requests read the token from localStorage, so a login in
 * another tab would otherwise decide as someone else. Either way the screens close ("forbidden").
 * Never sent again on its own: after an unclear answer the owner has to look at the account first.
 */
export async function changeRoleAs(actor: Actor, target: AccountSummary, action: RoleAction): Promise<void> {
    if (!actor.accountId) throw new TrainerAdminError("unauthenticated")
    if (!availableActions(actor, target).includes(action)) throw new TrainerAdminError("forbidden")
    try {
        await runForAccount(actor.accountId, () => trainerAdminApi.changeRole(target.accountId, TARGET_ROLE[action]))
    } catch (cause) {
        throw cause instanceof SessionChangedError ? new TrainerAdminError("forbidden") : toTrainerAdminError(cause)
    }
}
