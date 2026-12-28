import type { ReactElement, ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RoutineFinalResponse } from "@/types/routine"
import AxiosController from "@/lib/axios/AxiosController"
import { type InviteSummary, parseAccepted, parsePreview, type TrainerRole } from "@/app/trainer/contract"
import { AcceptTerms, InvitePreviewCard, SavedRoutineCard } from "@/app/trainer/MemberPanel"
import TrainerPage from "@/app/trainer/page"
import TrainerClient, { GateMessage, RoleContent } from "@/app/trainer/TrainerClient"
import { IssuedCode, mergeRoutines, usableInvite, wasUsedBeforeCancel } from "@/app/trainer/TrainerPanel"

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false }))

vi.mock("@/store/authStore", () => ({ useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: { getMyFinals: vi.fn(), createManualDraft: vi.fn() } }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn() }),
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("next/link", () => ({
    default: function MockLink({ href, children }: { href: string; children: ReactNode }) {
        return <a href={href}>{children}</a>
    },
}))

const html = (element: ReactElement) => renderToStaticMarkup(element)
const noop = () => {}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (claims: object) => `${encode({ alg: "none" })}.${encode(claims)}.sig`

const EXPIRES_AT = "2026-12-29T14:00:00.000Z"

beforeEach(() => {
    auth.token = null
    auth.isLoading = false
})
afterEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
})

describe("/trainer page", () => {
    it("is a 404 unless the flag is exactly true", () => {
        delete process.env.NEXT_PUBLIC_TRAINER_ENABLED
        expect(() => TrainerPage()).toThrow("NOT_FOUND")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "1")
        expect(() => TrainerPage()).toThrow("NOT_FOUND")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect(() => TrainerPage()).not.toThrow()
    })

    it("sends a signed-out visitor to login and back", () => {
        expect(html(<TrainerClient />)).toContain('href="/login?next=%2Ftrainer"')
    })

    it("shows neither role's controls while auth loads, in demo or for a switched account", () => {
        auth.isLoading = true
        auth.token = token({ sub: "a@example.invalid" })
        const loading = html(<TrainerClient />)
        auth.isLoading = false
        auth.token = token({ sub: "demo@example.invalid", demo: true, auth: "ROLE_ADMIN" })
        const demo = html(<TrainerClient />)

        expect(demo).toContain("테스트 모드에서는 쓸 수 없어요")
        for (const markup of [loading, demo, html(<GateMessage gate="switched" />), html(<GateMessage gate="signedOut" />)]) {
            expect(markup).not.toMatch(/초대 코드 입력|보낼 루틴 고르기/)
        }
        expect(AxiosController.get).not.toHaveBeenCalled()
    })

    it("does not call a logout in another tab an account switch, nor link to a login page that would bounce", () => {
        const markup = html(<GateMessage gate="signedOut" />)
        expect(markup).toContain("로그아웃됐어요")
        expect(markup).not.toContain("계정이 바뀌")
        expect(markup).not.toContain("/login")
    })
})

describe("role views", () => {
    const view = (role: TrainerRole, applicationStatus: "NONE" | "PENDING" = "NONE") =>
        html(<RoleContent me={{ role, applicationStatus }} accountId="a@example.invalid" onForbidden={noop} />)

    it("gives each role only its own controls", () => {
        expect(view("TRAINER")).toContain("보낼 루틴 고르기")
        expect(view("TRAINER")).not.toContain("초대 코드 입력")
        expect(view("MEMBER")).toContain("초대 코드 입력")
        expect(view("MEMBER")).not.toContain("보낼 루틴 고르기")
        expect(view("ADMIN")).not.toMatch(/초대 코드 입력|보낼 루틴 고르기|연결 끊기/)
    })

    it("keeps a pending applicant a member", () => {
        expect(view("MEMBER", "PENDING")).toContain("트레이너 신청을 검토하고 있어요")
        expect(view("MEMBER", "PENDING")).not.toContain("보낼 루틴 고르기")
    })
})

describe("member preview", () => {
    const preview = (trainerAlias: string) =>
        parsePreview({
            inviteId: "inv-1",
            trainerAlias,
            expiresAt: EXPIRES_AT,
            totalEstimatedTime: 40,
            routineBlocks: [
                {
                    exerciseName: "벤치프레스",
                    prescription: [1, 2, 3].map((setIndex) => ({ setIndex, setType: "working", targetReps: 10, targetRestSec: 90, targetWeightKg: 987 })),
                },
            ],
        })
    const card = (alias: string) => html(<InvitePreviewCard preview={preview(alias)} message={null} busy={false} onAccept={noop} onReset={noop} />)

    it("shows who sent it, the exercises, sets, reps and rest, and no weight", () => {
        const markup = card("코치")
        for (const text of ["코치", "벤치프레스", "3세트 · 10회 · 휴식 90초", "약 40분", "12월 29일"]) expect(markup).toContain(text)
        expect(markup).not.toContain("987")
        expect(markup).not.toContain("인증")
    })

    it("escapes an alias chosen by someone else", () => {
        expect(card("<img src=x onerror=alert(1)>")).not.toContain("<img")
    })

    it("says before confirming that no records are shared and no weights are included", () => {
        const markup = html(<AcceptTerms />)
        expect(markup).toContain("운동·식단 기록은 공유되지 않아요")
        expect(markup).toContain("무게는 들어 있지 않아요")
    })
})

describe("saved copy", () => {
    const routine = (targetWeightKg?: number) =>
        parseAccepted({
            linkId: "link-1",
            routine: {
                routineFinalId: "final-new",
                routineDraftId: "draft-new",
                finalRoutinePayload: {
                    routineBlocks: [
                        {
                            exerciseId: "30",
                            exerciseName: "벤치프레스",
                            prescription: [{ setIndex: 1, setType: "working", targetReps: 10, targetRestSec: 90, targetWeightKg }],
                        },
                    ],
                },
            },
        }).routine
    const card = (starting: "edit" | null, targetWeightKg?: number) =>
        html(<SavedRoutineCard routine={routine(targetWeightKg)} starting={starting} error={null} onStart={noop} onReset={noop} />)

    it("identifies a missing weight as unspecified", () => {
        expect(card(null)).toContain("미지정 상태예요")
        expect(card(null, 40)).not.toContain("미지정 상태예요")
    })

    it("cannot be left while a start is pending, or that start would replace the active routine later", () => {
        const count = (markup: string, pattern: RegExp) => markup.match(pattern)?.length ?? 0
        expect(count(card(null), /<button/g)).toBe(3)
        expect(count(card(null), / disabled=""/g)).toBe(0)
        expect(count(card("edit"), / disabled=""/g)).toBe(3)
    })
})

describe("issued code", () => {
    const issued = { inviteId: "inv-1", code: "CODE-1", expiresAt: EXPIRES_AT }
    const row = (status: InviteSummary["status"]): InviteSummary => ({ inviteId: "inv-1", routineFinalId: "f", expiresAt: EXPIRES_AT, status })

    it("shows the code with a copy button and a one-time warning", () => {
        const markup = html(<IssuedCode invite={issued} onClose={noop} />)
        for (const text of ["CODE-1", "코드 복사", "지금만 볼 수 있어요"]) expect(markup).toContain(text)
    })

    it("hides a code the server no longer accepts", () => {
        expect(usableInvite(issued, null)).toBe(issued)
        expect(usableInvite(issued, [])).toBe(issued)
        expect(usableInvite(issued, [row("ACTIVE")])).toBe(issued)
        for (const status of ["USED", "EXPIRED", "REVOKED"] as const) expect(usableInvite(issued, [row(status)])).toBeNull()
        expect(usableInvite(null, [row("ACTIVE")])).toBeNull()
    })

    it("tells the trainer when a member used the invite before it was cancelled", () => {
        expect(wasUsedBeforeCancel("inv-1", [row("USED")])).toBe(true)
        expect(wasUsedBeforeCancel("inv-1", [row("REVOKED")])).toBe(false)
        expect(wasUsedBeforeCancel(null, [row("USED")])).toBe(false)
        expect(wasUsedBeforeCancel("inv-1", null)).toBe(false)
    })
})

it("keeps one row per routine when pages overlap", () => {
    const routine = (routineFinalId: string) => ({ routineFinalId }) as RoutineFinalResponse
    const ids = (current: string[], next: string[]) => mergeRoutines(current.map(routine), next.map(routine)).map((r) => r.routineFinalId)
    expect(ids(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"])
    // Pages 2 and 3 arrive together in `next` and can overlap each other too.
    expect(ids(["a"], ["b", "c", "c", "d"])).toEqual(["a", "b", "c", "d"])
})
