import { isTrainerEnabled } from "@/app/trainer/flag"
import AxiosController from "@/lib/axios/AxiosController"
import { isPersonaPage } from "@/lib/persona/page"
import { claimsOf, readSavedLogin } from "@/lib/session/savedLogin"
import { isDemoMode } from "@/utils/demoMode"
import type { StaffApiOptions } from "./staffHttp"

/** A token of the old demo can outlive the flag that came with it. */
const isDemoLogin = (): boolean => claimsOf(readSavedLogin().token)?.demo === true

/** The app's authenticated client. Every adapter of this feature is bound to these options. */
export const staffOptions: StaffApiOptions = {
    http: AxiosController,
    enabled: isTrainerEnabled(),
    isIsolated: () => isDemoMode() || isPersonaPage() || isDemoLogin(),
}
