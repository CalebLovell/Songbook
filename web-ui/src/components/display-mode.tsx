import { X } from "lucide-react";
import { useContext, useEffect, useMemo, useRef, useState } from "react";

import {
	ArtworkPreferenceContext,
	SpeciesImage,
} from "~/components/species-image.tsx";
import { ButtonLink } from "~/components/ui/button-link.tsx";
import {
	collageBirdsFrom,
	collagePhotosFrom,
	type ShownCollageBird,
} from "~/lib/collage-birds.ts";
import { layoutCollage } from "~/lib/collage-layout.ts";
import type { DisplayDay } from "~/lib/display-day.ts";
import { displayText, NO_BIRDS_YET } from "~/lib/display-text.ts";
import { useElementSize, useMasks } from "~/lib/use-collage.ts";
import { useKeepAwake } from "~/lib/use-keep-awake.ts";
import { cn } from "~/lib/utils.ts";

const CLOSE_SHOWN_MS = 4_000;
const CARDINAL = collageBirdsFrom([
	{ comName: "", sciName: "Cardinalis cardinalis", count: 1 },
]);

/**
 * Today's birds and nothing else, for a tablet or a small computer with a
 * screen. Boards without a browser get the same layout as a picture from
 * /api/display.
 */
export function DisplayMode({
	day,
	offline,
}: {
	day: DisplayDay | undefined;
	offline: boolean;
}) {
	useKeepAwake();
	const { active, wake } = useRecentlyTouched();
	const text = day && displayText(day);

	return (
		<div
			className={cn(
				"relative flex h-dvh flex-col bg-paper p-[3vmin]",
				!active && "cursor-none",
			)}
			onPointerMove={wake}
			onPointerDown={wake}
		>
			{day?.species.length === 0 ? (
				<NoBirdsYet />
			) : (
				<>
					<header className="flex items-baseline justify-between gap-[3vmin] whitespace-nowrap text-[max(1rem,min(4.2vw,7vh))] leading-tight">
						<h1 className="font-bold">{text?.title}</h1>
						<p className="text-[0.76em] text-muted-foreground max-sm:hidden">
							{offline ? "Station offline" : text?.note}
						</p>
					</header>
					{day && <DisplayCollage day={day} />}
				</>
			)}
			<ButtonLink
				to="/today"
				variant="outline"
				size="lg"
				icon={X}
				onClick={leaveFullScreen}
				className={cn(
					"absolute right-page bottom-page transition-opacity focus-visible:opacity-100",
					active ? "opacity-100" : "pointer-events-none opacity-0",
				)}
			>
				Close
			</ButtonLink>
		</div>
	);
}

function NoBirdsYet() {
	const [cardinal] = CARDINAL;
	return (
		<div className="flex flex-1 flex-col items-center justify-center gap-[2vmin]">
			{cardinal && (
				<svg
					viewBox={cardinal.perched.bounds.join(" ")}
					aria-hidden="true"
					className="h-[50vh] max-w-full"
				>
					<image href={cardinal.perched.imageUrl} width={480} height={480} />
				</svg>
			)}
			<h1 className="font-bold text-[max(1.5rem,min(6vw,10vh))] leading-tight">
				{NO_BIRDS_YET}
			</h1>
		</div>
	);
}

function DisplayCollage({ day }: { day: DisplayDay }) {
	const areaRef = useRef<HTMLDivElement>(null);
	const size = useElementSize(areaRef);
	const photos = useContext(ArtworkPreferenceContext) === "photos";
	// The query hands back the same day while nothing was heard, so the birds
	// keep their places.
	const birds = useMemo<ShownCollageBird[]>(
		() =>
			photos
				? collagePhotosFrom(day.species)
				: collageBirdsFrom(day.species).map(({ perched, ...bird }) => ({
						...bird,
						...perched,
						kind: "painting" as const,
					})),
		[photos, day],
	);
	const masked = useMasks(birds);
	const placements = useMemo(() => {
		if (!masked || !size) return [];
		const tiles = masked.birds.map((bird, index) => ({
			key: bird.comName,
			count: bird.count,
			mask: masked.masks[index],
		}));
		return layoutCollage(tiles, size.width, size.height).placements;
	}, [masked, size]);
	const byName = new Map(birds.map((bird) => [bird.comName, bird]));

	return (
		<div ref={areaRef} className="relative mt-[1vmin] min-h-0 flex-1">
			<ul aria-label="Birds">
				{placements.map(({ key, x, y, width, height }) => {
					const bird = byName.get(key);
					if (!bird) return null;
					return (
						<li
							key={key}
							aria-label={bird.comName}
							className="absolute animate-collage-pop transition-[left,top,width,height] duration-500 ease-[ease] motion-reduce:animate-none motion-reduce:transition-none"
							style={{ left: x, top: y, width, height }}
						>
							{bird.kind === "painting" ? (
								<svg
									viewBox={bird.bounds.join(" ")}
									aria-hidden="true"
									className="size-full"
								>
									<image href={bird.imageUrl} width={480} height={480} />
								</svg>
							) : (
								<SpeciesImage
									imageUrl={bird.imageUrl}
									alt=""
									glyphClassName="size-1/2"
								/>
							)}
						</li>
					);
				})}
			</ul>
		</div>
	);
}

/** True for a few seconds after a touch or a move of the mouse. */
function useRecentlyTouched() {
	const [touches, setTouches] = useState(0);
	const [active, setActive] = useState(true);
	// biome-ignore lint/correctness/useExhaustiveDependencies: each touch starts the wait again
	useEffect(() => {
		setActive(true);
		const timer = setTimeout(() => setActive(false), CLOSE_SHOWN_MS);
		return () => clearTimeout(timer);
	}, [touches]);
	return { active, wake: () => setTouches((count) => count + 1) };
}

/** Browsers only allow it from a click, so the Display button asks on its way here. */
export function enterFullScreen() {
	document.documentElement.requestFullscreen?.().catch(() => {});
}

function leaveFullScreen() {
	if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
