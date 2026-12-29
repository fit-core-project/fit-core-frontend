/** What the server checks as well (auth.md). Asked here first, so nobody has to wait for an answer to a typing mistake. */

const PASSWORD_MIN = 10
const PASSWORD_MAX_BYTES = 72

export const NAME_MAX = 50
export const PASSWORD_HINT = `${PASSWORD_MIN}자 이상으로 정해 주세요. 띄어쓰기와 문장도 쓸 수 있어요.`

export const normalizeEmail = (value: string): string => value.trim()

/** Only what is certainly not an address. The rest is for the server and the mailbox to decide. */
export function emailError(value: string): string | undefined {
    const email = normalizeEmail(value)
    if (!email) return "이메일을 입력해 주세요."
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? undefined : "이메일 주소를 다시 확인해 주세요. 예: name@example.com"
}

export function passwordError(password: string, email: string): string | undefined {
    const characters = [...password]
    if (!password) return "비밀번호를 입력해 주세요."
    if (characters.length < PASSWORD_MIN) return `비밀번호는 ${PASSWORD_MIN}자 이상이어야 해요.`
    if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return "비밀번호가 너무 길어요. 영문은 72자, 한글은 24자까지 쓸 수 있어요."
    if (new Set(characters).size === 1) return "같은 글자만 반복한 비밀번호는 쓸 수 없어요."
    if (password.trim().toLowerCase() === normalizeEmail(email).toLowerCase()) return "이메일과 다른 비밀번호를 써 주세요."
    return undefined
}

export const emailCodeError = (normalized: string): string | undefined =>
    /^[0-9A-Z]{8}$/.test(normalized) ? undefined : "메일에 있는 8자리 코드를 입력해 주세요."
