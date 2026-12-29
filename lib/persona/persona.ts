/** The three synthetic test accounts of the owner, and what the server calls them. */
export const SANDBOX_HEADER = "X-FitCore-Sandbox"

export const PERSONAS = ["TRAINER", "MEMBER_1", "MEMBER_2"] as const
export type Persona = (typeof PERSONAS)[number]

export const PERSONA_LABEL: Record<Persona, string> = { TRAINER: "트레이너", MEMBER_1: "회원 1", MEMBER_2: "회원 2" }

export const isPersona = (value: unknown): value is Persona => PERSONAS.some((persona) => persona === value)

export const personaRole = (persona: Persona): "TRAINER" | "MEMBER" => (persona === "TRAINER" ? "TRAINER" : "MEMBER")

/** Where a role starts: the screen a real trainer or member opens first. */
export const personaHome = (persona: Persona): string => (persona === "TRAINER" ? "/trainer" : "/")

/** True only for the answer of the persona itself. The real owner is ADMIN with `owner: true`. */
export function isPersonaAnswer(data: unknown, persona: Persona): boolean {
    if (typeof data !== "object" || data === null) return false
    const { role, owner } = data as Record<string, unknown>
    return role === personaRole(persona) && owner === false
}
