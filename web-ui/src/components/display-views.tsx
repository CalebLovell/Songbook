import { useContext, useMemo, useRef } from "react";

import {
	ArtworkPreferenceContext,
	SpeciesImage,
} from "~/components/species-image.tsx";
import {
	collageBirdsFrom,
	collagePhotosFrom,
	daySeed,
	type ShownCollageBird,
	showCollageBirds,
} from "~/lib/collage-birds.ts";
import { layoutCollage, ownerAt } from "~/lib/collage-layout.ts";
import type { DisplayBird, DisplaySun } from "~/lib/display-day.ts";
import {
	EMPTY_HEAT_CELL,
	heatColor,
	heatColorAt,
	heatInk,
	heatMaximum,
} from "~/lib/heatmap.ts";
import {
	type IllustrationPose,
	illustrationUrlFor,
} from "~/lib/illustrations.ts";
import { compactCount, plural } from "~/lib/number-format.ts";
import { useTheme } from "~/lib/theme.ts";
import { formatClockTime, hourLabel } from "~/lib/time-ago.ts";
import { useElementSize, useMasks } from "~/lib/use-collage.ts";
import { cn } from "~/lib/utils.ts";

type OpenBird = (comName: string) => void;

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const TICK_HOURS = new Set([0, 3, 6, 9, 12, 15, 18, 21]);

/** "7:53 PM" from a detection's HH:MM:SS. */
function clock(time: string): string {
	return formatClockTime(`2000-01-01 ${time}`);
}

function BirdPicture({
	bird,
	pose = "perched",
}: {
	bird: DisplayBird;
	/** A bird's own page shows it flying, where it has a painting of that. */
	pose?: IllustrationPose;
}) {
	return (
		<SpeciesImage
			imageUrl={illustrationUrlFor(bird.sciName, pose)}
			alt=""
			glyphClassName="size-1/2"
			cropToPainting
		/>
	);
}

/** The flock, sized by how often each bird was heard. A tap opens the bird. */
export function BirdsView({
	species,
	date,
	onOpen,
}: {
	species: DisplayBird[];
	/** The station date shown: it picks the day's flying birds. */
	date?: string;
	onOpen: OpenBird;
}) {
	const areaRef = useRef<HTMLDivElement>(null);
	const size = useElementSize(areaRef);
	const photos = useContext(ArtworkPreferenceContext) === "photos";
	// The query hands back the same day while nothing was heard, so the birds
	// keep their places.
	const birds = useMemo<ShownCollageBird[]>(
		() =>
			photos
				? collagePhotosFrom(species)
				: // A share fly, as on the site, the same ones all day.
					showCollageBirds(collageBirdsFrom(species), daySeed(date ?? "")),
		[photos, species, date],
	);
	const masked = useMasks(birds);
	const layout = useMemo(() => {
		if (!masked || !size) return null;
		const tiles = masked.birds.map((bird, index) => ({
			key: bird.comName,
			count: bird.count,
			mask: masked.masks[index],
		}));
		return layoutCollage(tiles, size.width, size.height);
	}, [masked, size]);
	const byName = new Map(birds.map((bird) => [bird.comName, bird]));

	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: each bird is also a button; the area only hit-tests silhouettes for the pointer
		// biome-ignore lint/a11y/noStaticElementInteractions: as above
		<div
			ref={areaRef}
			className="relative size-full"
			onClick={(event) => {
				if (!layout || !masked) return;
				const box = event.currentTarget.getBoundingClientRect();
				const owner =
					masked.birds[
						ownerAt(layout, event.clientX - box.left, event.clientY - box.top)
					];
				if (owner) onOpen(owner.comName);
			}}
		>
			<ul aria-label="Birds">
				{layout?.placements.map(({ key, x, y, width, height }) => {
					const bird = byName.get(key);
					if (!bird) return null;
					return (
						<li
							key={key}
							className="pointer-events-none absolute animate-collage-pop transition-[left,top,width,height] duration-500 ease-[ease] motion-reduce:animate-none motion-reduce:transition-none"
							style={{ left: x, top: y, width, height }}
						>
							<button
								type="button"
								aria-label={bird.comName}
								className="sr-only"
								onClick={() => onOpen(bird.comName)}
							/>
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

/** Every bird of the day, busiest first, two columns where they fit. */
export function ListView({
	species,
	onOpen,
}: {
	species: DisplayBird[];
	onOpen: OpenBird;
}) {
	const ref = useRef<HTMLUListElement>(null);
	const size = useElementSize(ref);
	const columns = size && size.width >= 600 ? 2 : 1;
	return (
		<ul
			ref={ref}
			aria-label="List"
			className="grid h-full content-start gap-x-[1em] overflow-y-auto overscroll-contain"
			style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
		>
			{species.map((bird, index) => (
				<li key={bird.comName}>
					<button
						type="button"
						onClick={() => onOpen(bird.comName)}
						className={cn(
							"flex h-[3.2em] w-full items-center gap-[0.7em] rounded-md px-[0.6em] text-left",
							Math.floor(index / columns) % 2 === 0 && "bg-meadow",
						)}
					>
						<span className="flex size-[2.4em] shrink-0 items-center justify-center">
							<BirdPicture bird={bird} />
						</span>
						<span className="min-w-0 flex-1">
							<span className="block truncate font-semibold text-moss leading-tight">
								{bird.comName}
							</span>
							<span className="block truncate text-[0.8em] text-muted-foreground leading-tight">
								Last heard {clock(bird.lastHeard)}
							</span>
						</span>
						<span className="font-bold text-foreground tabular-nums">
							{bird.count.toLocaleString()}
						</span>
					</button>
				</li>
			))}
		</ul>
	);
}

function HourTicks({ className }: { className?: string }) {
	return (
		<div
			aria-hidden="true"
			className={cn("grid text-[0.62em] text-muted-foreground", className)}
			style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
		>
			{HOURS.map((hour) => (
				<span key={hour} className="whitespace-nowrap">
					{TICK_HOURS.has(hour) ? hourLabel(hour) : null}
				</span>
			))}
		</div>
	);
}

const DAY_MINUTES = 24 * 60;
const at = (minutes: number) => `${(minutes / DAY_MINUTES) * 100}%`;

/**
 * The day as one line over the grid's 24 hours: a hairline through the night,
 * a warm stretch from sunrise to sunset with the two times over its ends, and
 * the hours every three, centred under their ticks.
 */
function DayAxis({ sun }: { sun: DisplaySun | null }) {
	const line = sun ? "top-[2em]" : "top-[0.5em]";
	return (
		<div
			aria-hidden="true"
			className={cn(
				"relative col-span-24 text-[0.62em] text-muted-foreground",
				sun ? "h-[4.1em]" : "h-[2.6em]",
			)}
		>
			<span className={cn("absolute inset-x-0 h-px bg-track", line)} />
			{[0, 3, 6, 9, 12, 15, 18, 21, 24].map((hour) => (
				<span
					key={hour}
					className={cn("absolute h-[0.45em] w-px bg-track", line)}
					style={{ left: at(hour * 60) }}
				/>
			))}
			{[0, 3, 6, 9, 12, 15, 18, 21].map((hour) => (
				<span
					key={hour}
					className={cn(
						"absolute -translate-x-1/2 whitespace-nowrap",
						sun ? "top-[2.6em]" : "top-[1.1em]",
					)}
					style={{ left: at(hour * 60) }}
				>
					{hourLabel(hour)}
				</span>
			))}
			{sun ? (
				<>
					<span
						className={cn(
							"absolute h-[4px] -translate-y-1/2 rounded-full",
							line,
						)}
						style={{
							left: at(sun.sunrise),
							width: at(sun.sunset - sun.sunrise),
							backgroundColor:
								"color-mix(in oklab, var(--sand) 55%, var(--paper))",
						}}
					/>
					{(
						[
							["Sunrise", sun.sunrise, "bg-sunrise", "text-sunrise"],
							["Sunset", sun.sunset, "bg-sunset", "text-sunset"],
						] as const
					).map(([word, minutes, dot, ink]) => (
						<span key={word}>
							<span
								className={cn(
									"-translate-1/2 absolute size-[7px] rounded-full",
									line,
									dot,
								)}
								style={{ left: at(minutes) }}
							/>
							<span
								className={cn(
									"absolute top-0 -translate-x-1/2 whitespace-nowrap",
									ink,
								)}
								style={{ left: at(minutes) }}
							>
								{word} {clockAt(minutes)}
							</span>
						</span>
					))}
				</>
			) : null}
		</div>
	);
}

/** "7:12 AM" for a count of minutes after midnight. */
function clockAt(minutes: number): string {
	const hour = Math.floor(minutes / 60) % 24;
	return clock(
		`${String(hour).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`,
	);
}

/** One line per bird, its hours shaded on the house heat ramp. */
export function ActivityView({
	species,
	sun,
	onOpen,
}: {
	species: DisplayBird[];
	sun: DisplaySun | null;
	onOpen: OpenBird;
}) {
	const theme = useTheme();
	const heatMax = heatMaximum(species);
	const columns = "min(11em, 32%) repeat(24, minmax(0, 1fr))";
	return (
		<div className="h-full overflow-y-auto overflow-x-hidden overscroll-contain">
			<div
				className="sticky top-0 z-10 grid gap-x-[2px] bg-paper"
				style={{ gridTemplateColumns: columns }}
			>
				<span />
				<DayAxis sun={sun} />
			</div>
			<ul aria-label="Activity" className="grid gap-y-[2px]">
				{species.map((bird) => (
					<li key={bird.comName}>
						<button
							type="button"
							onClick={() => onOpen(bird.comName)}
							className="grid w-full items-center gap-x-[2px] text-left"
							style={{ gridTemplateColumns: columns }}
						>
							<span className="flex min-w-0 items-center gap-[0.4em] pe-[0.5em]">
								<span className="flex size-[1.5em] shrink-0 items-center justify-center">
									<BirdPicture bird={bird} />
								</span>
								<span className="truncate font-semibold text-[0.85em] text-moss">
									{bird.comName}
								</span>
							</span>
							{bird.hourCounts.map((count, hour) => (
								<span
									// biome-ignore lint/suspicious/noArrayIndexKey: one cell per hour
									key={hour}
									aria-hidden="true"
									className="flex aspect-square items-center justify-center rounded-[2px] text-[0.6em] tabular-nums"
									style={{
										backgroundColor:
											count > 0
												? heatColor(count, heatMax, theme)
												: EMPTY_HEAT_CELL,
										color: heatInk(count, heatMax, theme),
									}}
								>
									{count > 0 ? compactCount(count) : null}
								</span>
							))}
						</button>
					</li>
				))}
			</ul>
		</div>
	);
}

/** One bird: its painting, the day's figures and its hours. */
export function BirdView({ bird }: { bird: DisplayBird }) {
	const theme = useTheme();
	const peak = Math.max(...bird.hourCounts, 1);
	const figures = [
		["Detections", bird.count.toLocaleString()],
		["First heard", clock(bird.firstHeard)],
		["Last heard", clock(bird.lastHeard)],
	] as const;
	return (
		<section
			aria-label={bird.comName}
			className="flex size-full items-center gap-[1.5em]"
		>
			<div className="flex h-full max-h-[22em] w-[42%] shrink-0 items-center justify-center">
				<BirdPicture bird={bird} pose="flight" />
			</div>
			<div className="flex min-w-0 flex-1 flex-col gap-[1.2em]">
				<div>
					<h2 className="font-bold text-[1.9em] text-moss leading-tight">
						{bird.comName}
					</h2>
					<p className="text-[0.85em] text-bark italic">{bird.sciName}</p>
				</div>
				<dl className="flex flex-wrap gap-x-[1.6em] gap-y-[0.6em]">
					{figures.map(([label, value]) => (
						<div key={label}>
							<dt className="font-bold text-[0.6em] text-kicker uppercase tracking-[0.16em]">
								{label}
							</dt>
							<dd className="font-semibold text-[1.2em] tabular-nums">
								{value}
							</dd>
						</div>
					))}
				</dl>
				<div
					role="img"
					aria-label={`${bird.comName} by hour, ${bird.count.toLocaleString()} ${plural(bird.count, "detection")}`}
				>
					<div className="flex h-[5em] items-end gap-[2px] border-line border-b">
						{bird.hourCounts.map((count, hour) => (
							<span
								// biome-ignore lint/suspicious/noArrayIndexKey: one bar per hour
								key={hour}
								className="flex-1 rounded-t-[1px]"
								style={{
									height:
										count > 0 ? `${Math.max((count / peak) * 100, 8)}%` : 0,
									backgroundColor: heatColorAt(count / peak, theme),
								}}
							/>
						))}
					</div>
					<HourTicks className="mt-[0.3em]" />
				</div>
			</div>
		</section>
	);
}
