import AxiosController from "@/lib/axios/AxiosController"
import { isDemoMode } from "@/utils/demoMode"
import { createTrainerAdminApi } from "./trainerAdminApi"

/** Off unless the build sets exactly "true". Spelled out in full so Next.js inlines it. */
export const TRAINER_ENABLED = process.env.NEXT_PUBLIC_TRAINER_ENABLED === "true"

/** The adapter bound to the app's authenticated client. Endpoints and DTOs live in trainerAdminApi.ts. */
const trainerAdminApi = createTrainerAdminApi({ http: AxiosController, enabled: TRAINER_ENABLED, isDemo: isDemoMode })

export default trainerAdminApi
