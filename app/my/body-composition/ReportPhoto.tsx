import { useEffect, useRef, useState, type PointerEvent } from "react"
import { Crop, ImagePlus, ScanLine, ShieldCheck, X } from "lucide-react"
import { Button } from "@/components/ui"
import { readScore } from "./readScore"

const full = { left: 0, top: 0, right: 100, bottom: 100 }
const edges = { left: "왼쪽", top: "위", right: "오른쪽", bottom: "아래" }
type Props = {
    score?: number | null
    onPhotoChange: (loaded: boolean) => void
    onApply: (score: number) => void
}

export default function ReportPhoto({ score, onPhotoChange, onApply }: Props) {
    const picker = useRef<HTMLInputElement>(null)
    const result = useRef<HTMLDivElement>(null)
    const canvas = useRef<HTMLCanvasElement>(null)
    const origin = useRef<{ x: number; y: number } | null>(null)
    const [area, setArea] = useState(full)
    const [ready, setReady] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState("")
    const [candidate, setCandidate] = useState<number | null>(null)
    const [ratio, setRatio] = useState(1)
    const valid = area.right > area.left && area.bottom > area.top

    useEffect(() => {
        if (candidate != null || error) result.current?.scrollIntoView({ block: "center" })
    }, [candidate, error])

    function select(next: typeof full) {
        setArea(next)
        setCandidate(null)
        setError("")
    }

    function remove() {
        const c = canvas.current
        if (c) c.width = c.height = 1
        select(full)
        setReady(false)
        onPhotoChange(false)
    }

    useEffect(() => {
        const c = canvas.current
        const discard = () => {
            // Do not leave the original pixels in a browser history snapshot.
            if (c) c.width = c.height = 1
            setReady(false)
            setCandidate(null)
        }
        window.addEventListener("pagehide", discard)
        return () => {
            window.removeEventListener("pagehide", discard)
            if (c) c.width = c.height = 1
        }
    }, [])

    async function load(file: File) {
        remove()
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 12 * 1024 * 1024) {
            setError("12MB 이하의 JPG, PNG, WebP 사진을 선택하거나 직접 입력해 주세요.")
            return
        }
        setBusy(true)
        let image: ImageBitmap | undefined
        try {
            image = await createImageBitmap(file)
            const c = canvas.current
            if (!c || document.visibilityState === "hidden") return
            const scale = Math.min(1, 2048 / Math.max(image.width, image.height))
            c.width = Math.round(image.width * scale)
            c.height = Math.round(image.height * scale)
            const ctx = c.getContext("2d", { willReadFrequently: true })
            if (!ctx || !c.width || !c.height) throw new Error()
            ctx.fillStyle = "white"
            ctx.fillRect(0, 0, c.width, c.height)
            ctx.drawImage(image, 0, 0, c.width, c.height)
            setRatio(c.width / c.height)
            setReady(true)
            onPhotoChange(true)
        } catch {
            remove()
            setError("사진을 열 수 없어요. 다른 사진을 고르거나 아래에 직접 입력해 주세요.")
        } finally {
            image?.close()
            setBusy(false)
        }
    }

    function point(event: PointerEvent<HTMLCanvasElement>) {
        const rect = event.currentTarget.getBoundingClientRect()
        const clamp = (n: number) => Math.min(100, Math.max(0, n))
        return { x: clamp(100 * (event.clientX - rect.left) / rect.width), y: clamp(100 * (event.clientY - rect.top) / rect.height) }
    }

    function processArea(action: "crop" | "mask" | "read") {
        const c = canvas.current
        const ctx = c?.getContext("2d")
        if (!c || !ctx || !valid) return
        const x = Math.floor(area.left * c.width / 100)
        const y = Math.floor(area.top * c.height / 100)
        const w = Math.ceil(area.right * c.width / 100) - x
        const h = Math.ceil(area.bottom * c.height / 100) - y
        try {
            select(full)
            if (action === "mask") {
                ctx.fillStyle = "#101a30"
                ctx.fillRect(x, y, w, h)
                return
            }
            const pixels = ctx.getImageData(x, y, w, h)
            if (action === "crop") {
                c.width = w
                c.height = h
                ctx.putImageData(pixels, 0, 0)
                setRatio(w / h)
                return
            }
            const value = readScore(pixels)
            if (value == null) setError("숫자를 구분하기 어려워요. 점수만 다시 선택하거나 직접 입력해 주세요.")
            else setCandidate(value)
        } catch {
            setError("이 기기에서는 사진을 읽지 못했어요. 아래에 직접 입력해 주세요.")
        }
    }

    return (
        <div className="mb-4 flex min-w-0 flex-col gap-3 rounded-panel bg-surface p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-body-sm font-bold text-ink">
                    <ShieldCheck className="size-4 text-brand" aria-hidden />기기에서만 확인
                </div>
                <input hidden type="file" ref={picker} accept="image/jpeg,image/png,image/webp" onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ""
                    if (file) void load(file)
                }} />
                <Button loading={busy} icon={<ImagePlus size={17} aria-hidden />} onClick={() => picker.current?.click()}>
                    {ready ? "다시 선택" : "결과지 사진 선택"}
                </Button>
            </div>
            <p className="text-caption text-ink-2">
                {ready ? "사진을 드래그해 이름을 가리거나 필요한 부분을 잘라내세요. 밝은 배경의 점수 숫자만 선택하면 읽을 수 있어요."
                    : "사진은 전송하거나 보관하지 않아요. 사진 없이도 아래에 직접 입력할 수 있어요."}
            </p>
            <div className={ready ? "relative mx-auto" : "hidden"} style={{ width: "min(100%, " + Math.min(ratio * 380, 600) + "px)" }}>
                <canvas ref={canvas} aria-label="결과지 사진" className="block w-full touch-none cursor-crosshair select-none"
                    onPointerDown={(e) => {
                        if (!e.isPrimary) return
                        e.currentTarget.setPointerCapture(e.pointerId)
                        origin.current = point(e)
                    }}
                    onPointerMove={(e) => {
                        const start = origin.current
                        if (!start || !e.isPrimary) return
                        const { x, y } = point(e)
                        select({ left: Math.min(start.x, x), top: Math.min(start.y, y), right: Math.max(start.x, x), bottom: Math.max(start.y, y) })
                    }}
                    onLostPointerCapture={() => { origin.current = null }}
                />
                {valid && <div className="pointer-events-none absolute border-2 border-brand ring-1 ring-white" style={{
                    left: area.left + "%", top: area.top + "%", right: 100 - area.right + "%", bottom: 100 - area.bottom + "%",
                }} />}
            </div>
            {ready && <>
                <details className="text-body-sm text-ink-2">
                    <summary className="min-h-11 cursor-pointer py-3">선택 영역 미세 조정</summary>
                    {(Object.keys(edges) as (keyof typeof edges)[]).map(key => (
                        <label key={key} className="flex min-h-11 items-center gap-3">
                            <span className="w-12">{edges[key]}</span>
                            <input className="h-11 min-w-0 flex-1 accent-brand" type="range" min="0" max="100" value={area[key]}
                                onChange={(e) => select({ ...area, [key]: Number(e.target.value) })} />
                        </label>
                    ))}
                    <Button onClick={() => select(full)}>전체 선택</Button>
                </details>
                <div className="grid grid-cols-2 gap-2">
                    <Button disabled={!valid || area === full} onClick={() => processArea("mask")}>가리기</Button>
                    <Button disabled={!valid || area === full} icon={<Crop size={16} aria-hidden />} onClick={() => processArea("crop")}>잘라내기</Button>
                    <Button disabled={!valid} variant="primary" className="col-span-2" icon={<ScanLine size={17} aria-hidden />} onClick={() => processArea("read")}>선택한 점수 읽기</Button>
                </div>
                {candidate != null && <div ref={result} role="status" className="flex flex-col gap-2 rounded-control bg-ground p-3 text-body-sm text-ink">
                    <strong className="text-title-sm">판독 후보 {candidate}점</strong>
                    {score != null && score !== candidate && <p className="text-danger-ink">입력한 {score}점과 달라요. 원본을 확인해 주세요.</p>}
                    <p>잘못 읽을 수 있어요. 적용 후에도 직접 수정할 수 있어요.</p>
                    <Button onClick={() => onApply(candidate)}>{candidate}점 적용</Button>
                </div>}
                <Button variant="ghost" icon={<X size={16} aria-hidden />} onClick={remove}>사진 지우기</Button>
            </>}
            {error && <div ref={result} role="alert" className="text-body-sm text-danger-ink">{error}</div>}
        </div>
    )
}
