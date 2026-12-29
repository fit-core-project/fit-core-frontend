import { QRCodeSVG } from "qrcode.react"

/**
 * Drawn in the browser: the link is a credential and must not reach an image service. Load this file only when a QR is
 * asked for, because it is the one place that needs the library.
 */
export default function InviteQr({ url, label }: { url: string; label: string }) {
    // Black on white with its quiet zone, whatever the theme is: cameras need both.
    return <QRCodeSVG value={url} title={label} size={240} level="M" marginSize={4} bgColor="#ffffff" fgColor="#000000" className="h-auto w-full max-w-60" />
}
