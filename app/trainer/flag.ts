export const TRAINER_PATH = "/trainer"

/** NEXT_PUBLIC_TRAINER_ENABLED: the trainer screen exists only when this is exactly "true". Off by default. */
export function isTrainerEnabled(flag: string | undefined = process.env.NEXT_PUBLIC_TRAINER_ENABLED): boolean {
    return flag === "true"
}
