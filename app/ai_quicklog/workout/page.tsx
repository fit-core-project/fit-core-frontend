"use client"

import { useLoginKey } from "@/hooks/useLogin"
import WorkoutTextParser from "./WorkoutTextParser"

/** Another login starts with an empty screen: neither the sentence nor the result of the one before may stay. */
export default function WorkoutParsePage() {
    return <WorkoutTextParser key={useLoginKey() ?? "signed-out"} />
}
