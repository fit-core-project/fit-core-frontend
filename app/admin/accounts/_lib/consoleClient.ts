import { SessionChangedError, runForAccount } from "@/app/trainer/session"
import AxiosController from "@/lib/axios/AxiosController"
import { isPersonaPage } from "@/lib/persona/page"
import { isDemoMode } from "@/utils/demoMode"
import { createCreditAdminApi, type CreditRequest, type CreditResult } from "./creditAdminApi"
import { createOperationsApi } from "./operationsApi"
import { TrainerAdminError, toTrainerAdminError } from "./trainerAdminApi"
import { TRAINER_ENABLED } from "./trainerAdminClient"
import type { Actor } from "./trainerAdminModel"

/**
 * The credit and operations adapters bound to the app's authenticated client. Both paths are below /api/trainer, which the
 * page of a test role may otherwise call, so they are refused there: a test role is never an admin.
 */
const options = { http: AxiosController, enabled: TRAINER_ENABLED, isDemo: () => isDemoMode() || isPersonaPage() }

export const operationsApi = createOperationsApi(options)
export const creditAdminApi = createCreditAdminApi(options)

/**
 * Sends one grant or revoke as `actor`, the login this screen was opened with. Nothing is sent unless the server confirmed
 * that login as the owner. A login in another tab would otherwise decide in someone else's name, so then the screens close.
 * Never sent again on its own: repeating it is the owner's decision.
 */
export async function adjustCreditsAs(actor: Actor, trainerId: string, request: CreditRequest): Promise<CreditResult> {
    if (!actor.accountId) throw new TrainerAdminError("unauthenticated")
    if (!actor.owner) throw new TrainerAdminError("forbidden")
    try {
        return await runForAccount(actor.accountId, () => creditAdminApi.adjust(trainerId, request))
    } catch (cause) {
        throw cause instanceof SessionChangedError ? new TrainerAdminError("forbidden") : toTrainerAdminError(cause)
    }
}
