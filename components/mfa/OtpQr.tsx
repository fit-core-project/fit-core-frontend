"use client"

import { QRCodeSVG } from "qrcode.react"

/**
 * Drawn in the browser: the address holds the key, so it must never go to an image service. The only file that needs
 * qrcode.react, so a test can replace it as a whole.
 */
export function OtpQr({ otpauthUri }: { otpauthUri: string }) {
    return (
        <div className="w-fit rounded-control border border-hairline bg-ground p-3">
            <QRCodeSVG value={otpauthUri} size={176} level="M" marginSize={2} title="인증 앱 등록용 QR 코드" />
        </div>
    )
}
