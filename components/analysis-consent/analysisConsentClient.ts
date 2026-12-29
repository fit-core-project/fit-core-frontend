import { staffOptions } from "@/lib/api/staff/staffClient"
import { createAnalysisConsentApi } from "./analysisConsentApi"

/** Not tied to the trainer switch: whoever opted in must be able to withdraw while it is off. */
export default createAnalysisConsentApi({ ...staffOptions, enabled: true })
