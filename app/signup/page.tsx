import type { Metadata } from "next"
import SignupScreen from "./SignupScreen"

export const metadata: Metadata = { title: "초대로 가입 | Fit Core", robots: { index: false } }

export default function SignupPage() {
    return <SignupScreen />
}
