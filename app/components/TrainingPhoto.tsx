import Image from "next/image"

export default function TrainingPhoto({ dumbbell = false }: { dumbbell?: boolean }) {
    return (
        <>
            <Image
                src={dumbbell ? "/images/dumbbell.webp" : "/images/strength.webp"}
                alt=""
                fill
                unoptimized
                priority
                className={dumbbell ? "-z-20 object-cover object-[64%_30%]" : "-z-20 object-cover object-[58%_40%]"}
            />
            <div aria-hidden className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,#030f22f5_0%,#030f22ba_36%,#030f2212_82%)]" />
        </>
    )
}
