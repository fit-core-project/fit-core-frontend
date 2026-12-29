/** The synthetic test accounts of the owner, and what the server calls them: one trainer and ten members, nobody else. */
export const SANDBOX_HEADER = "X-FitCore-Sandbox"

export const PERSONAS = [
    "TRAINER",
    "MEMBER_1",
    "MEMBER_2",
    "MEMBER_3",
    "MEMBER_4",
    "MEMBER_5",
    "MEMBER_6",
    "MEMBER_7",
    "MEMBER_8",
    "MEMBER_9",
    "MEMBER_10",
] as const
export type Persona = (typeof PERSONAS)[number]

/** All that a server without the other eight members has, and what is there before they are added. */
export const FIRST_PERSONAS: readonly Persona[] = ["TRAINER", "MEMBER_1", "MEMBER_2"]

const labelOf = (persona: Persona) => (persona === "TRAINER" ? "트레이너" : `회원 ${persona.slice("MEMBER_".length)}`)

export const PERSONA_LABEL = Object.fromEntries(PERSONAS.map((persona) => [persona, labelOf(persona)])) as Record<Persona, string>

export const isPersona = (value: unknown): value is Persona => PERSONAS.some((persona) => persona === value)

/** One of the two sets a server can have, in its order. A part of one, or anything more, is neither. */
export const isPersonaSet = (value: unknown): value is readonly Persona[] =>
    Array.isArray(value) &&
    [FIRST_PERSONAS, PERSONAS].some((set) => set.length === value.length && set.every((persona, index) => persona === value[index]))

export const personaRole = (persona: Persona): "TRAINER" | "MEMBER" => (persona === "TRAINER" ? "TRAINER" : "MEMBER")

/** Where a role starts: the screen a real trainer or member opens first. */
export const personaHome = (persona: Persona): string => (persona === "TRAINER" ? "/trainer" : "/")

/** True only for the answer of the persona itself. The real owner is ADMIN with `owner: true`. */
export function isPersonaAnswer(data: unknown, persona: Persona): boolean {
    if (typeof data !== "object" || data === null) return false
    const { role, owner } = data as Record<string, unknown>
    return role === personaRole(persona) && owner === false
}
