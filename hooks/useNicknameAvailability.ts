import { useEffect, useState } from "react"
import profileApiClient from "@/lib/api/profile/profileApiClient"

// Personal profile only. A group alias has a separate visibility and uniqueness scope.
export function useNicknameAvailability(input: string, saved?: string | null) {
    const name = input.trim()
    const self = name.toLowerCase() === saved?.trim().toLowerCase()
    const [attempt, setAttempt] = useState(0)
    const [result, setResult] = useState<{ name: string; attempt: number; status: "ok" | "dup" | "error" }>()
    useEffect(() => {
        if (!name || self) return
        let active = true
        const timer = window.setTimeout(async () => {
            try {
                const taken = await profileApiClient.isNicknameTaken(name)
                if (active) setResult({ name, attempt, status: taken ? "dup" : "ok" })
            } catch {
                if (active) setResult({ name, attempt, status: "error" })
            }
        }, 400)
        return () => {
            active = false
            window.clearTimeout(timer)
        }
    }, [name, self, attempt])
    const status = !name ? "empty" : self ? "ok"
        : result?.name === name && result.attempt === attempt ? result.status : "checking"
    return { status, retry: () => setAttempt((n) => n + 1) }
}
