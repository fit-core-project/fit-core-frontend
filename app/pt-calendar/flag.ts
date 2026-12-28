import { isTrainerEnabled } from "@/app/trainer/flag"

export const PT_CALENDAR_PATH = "/pt-calendar"

/** Off unless both flags are exactly "true". The server has its own pair and stays the real gate. */
export function isPtCalendarEnabled(flag: string | undefined = process.env.NEXT_PUBLIC_TRAINER_PT_ENABLED): boolean {
    return isTrainerEnabled() && flag === "true"
}
