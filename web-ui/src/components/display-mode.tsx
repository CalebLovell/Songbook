import { ChevronLeft, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import {
	ActivityView,
	BirdsView,
	BirdView,
	ListView,
} from "~/components/display-views.tsx";
import { SongbookWordmark } from "~/components/sidebar/songbook-wordmark.tsx";
import { Button } from "~/components/ui/button.tsx";
import { ButtonLink } from "~/components/ui/button-link.tsx";
import { collageBirdsFrom } from "~/lib/collage-birds.ts";
import type { DisplayDayDetail } from "~/lib/display-day.ts";
import { displayText, NO_BIRDS_YET, VIEW_TITLES } from "~/lib/display-text.ts";
import { useKeepAwake } from "~/lib/use-keep-awake.ts";
import { cn } from "~/lib/utils.ts";

const CLOSE_SHOWN_MS = 4_000;
/** Left alone this long, the display goes back to the flock. */
const IDLE_MS = 60_000;
/** How far a finger has to travel sideways to change views. */
const SWIPE_PX = 50;
const VIEWS = ["Birds", "List", "Activity"] as const;
const CARDINAL = collageBirdsFrom([
	{ comName: "", sciName: "Cardinalis cardinalis", count: 1 },
]);

/**
 * Today's birds and nothing else, for a tablet or a small computer with a
 * screen: the flock, a list and the day by hour, a swipe apart, and a page
 * for any bird tapped. Boards without a browser get the flock as a picture
 * from /api/display.
 */
export function DisplayMode({
	day,
	offline,
}: {
	day: DisplayDayDetail | undefined;
	offline: boolean;
}) {
	useKeepAwake();
	const [view, setView] = useState(0);
	const [open, setOpen] = useState<string | null>(null);
	const { active, touches, wake } = useRecentlyTouched();
	const bird = open ? day?.species.find((b) => b.comName === open) : undefined;
	const empty = day?.species.length === 0;
	// The views' dots sit along the bottom, except on a bird or an empty day.
	const dots = Boolean(day) && !empty && !bird;

	// biome-ignore lint/correctness/useExhaustiveDependencies: each touch starts the wait again
	useEffect(() => {
		const timer = setTimeout(() => {
			setView(0);
			setOpen(null);
		}, IDLE_MS);
		return () => clearTimeout(timer);
	}, [touches]);

	const step = (by: number) =>
		setView((current) => Math.min(VIEWS.length - 1, Math.max(0, current + by)));

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			wake();
			if (event.key === "Escape") setOpen(null);
			if (open) return;
			if (event.key === "ArrowRight") step(1);
			if (event.key === "ArrowLeft") step(-1);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	});

	return (
		<div
			className={cn(
				"relative flex h-dvh flex-col overflow-hidden bg-paper px-[1em] pt-[0.5em]",
				!active && "cursor-none",
			)}
			style={{ fontSize: "clamp(14px, min(2.1vw, 3.6vh), 32px)" }}
			onPointerMove={wake}
			onPointerDown={wake}
		>
			<header className="flex h-[2.2em] shrink-0 items-center justify-between gap-[1em]">
				{bird ? (
					<Button
						variant="ghost"
						icon={ChevronLeft}
						className="-ms-[0.5em] h-[2em] shrink-0 gap-[0.571em] px-[0.5em] text-[1em] text-moss [&_svg]:size-[1.143em]!"
						onClick={() => setOpen(null)}
					>
						Back
					</Button>
				) : (
					<button
						type="button"
						aria-label="Birds"
						className="shrink-0 rounded-sm"
						onClick={() => setView(0)}
					>
						<SongbookWordmark className="text-[1.15em] text-moss" />
					</button>
				)}
				<p className="flex min-w-0 items-center justify-end gap-[0.5em] truncate text-[0.9em] text-muted-foreground">
					{offline ? (
						"Station offline"
					) : !day || empty || bird ? null : view === 0 ? (
						<Counts day={day} />
					) : (
						VIEW_TITLES[view === 1 ? "list" : "activity"]
					)}
				</p>
			</header>
			<main className="relative min-h-0 flex-1">
				{empty ? (
					<NoBirdsYet />
				) : day ? (
					<>
						<Swiper
							view={view}
							onStep={step}
							hidden={Boolean(bird)}
							panes={[
								<BirdsView
									key="birds"
									species={day.species}
									date={day.date}
									onOpen={setOpen}
								/>,
								<ListView key="list" species={day.species} onOpen={setOpen} />,
								<ActivityView
									key="activity"
									species={day.species}
									sun={day.sun ?? null}
									onOpen={setOpen}
								/>,
							]}
						/>
						{bird ? (
							<div className="absolute inset-0 bg-paper">
								<BirdView bird={bird} />
							</div>
						) : null}
					</>
				) : null}
			</main>
			{/* As tall as the header, dots or not, so every view gets the same room. */}
			<footer className="flex h-[2.7em] shrink-0 items-center justify-center">
				{dots ? <ViewDots view={view} onChange={setView} /> : null}
			</footer>
			<ButtonLink
				to="/today"
				variant="outline"
				size="lg"
				icon={X}
				onClick={leaveFullScreen}
				className={cn(
					"absolute right-page bottom-page z-20 transition-opacity focus-visible:opacity-100",
					active ? "opacity-100" : "pointer-events-none opacity-0",
				)}
			>
				Close
			</ButtonLink>
		</div>
	);
}

function Dot() {
	return (
		<span
			className="size-[0.22em] shrink-0 rounded-full bg-muted-foreground opacity-60"
			aria-hidden="true"
		/>
	);
}

function Counts({ day }: { day: DisplayDayDetail }) {
	const text = displayText(day);
	return (
		<>
			{text.day ? (
				<span className="contents max-md:hidden">
					<span>{text.day}</span>
					<Dot />
				</span>
			) : null}
			{/* A phone held upright keeps only the species. */}
			<span className="contents max-sm:hidden">
				<span className="whitespace-nowrap">
					<b className="text-foreground tabular-nums">{text.detections}</b>{" "}
					{text.detectionsWord}
				</span>
				<Dot />
			</span>
			<span className="whitespace-nowrap">
				<b className="text-foreground tabular-nums">{text.species}</b>{" "}
				{text.speciesWord}
			</span>
		</>
	);
}

function ViewDots({
	view,
	onChange,
}: {
	view: number;
	onChange: (view: number) => void;
}) {
	return (
		<nav aria-label="Views" className="flex items-center">
			{VIEWS.map((name, index) => (
				<button
					key={name}
					type="button"
					aria-label={name}
					aria-current={index === view || undefined}
					onClick={() => onChange(index)}
					className="flex size-[1.6em] items-center justify-center rounded-full"
				>
					<span
						className={cn(
							"size-[0.5em] rounded-full",
							index === view ? "bg-moss" : "bg-track",
						)}
					/>
				</button>
			))}
		</nav>
	);
}

/** The three views side by side; a sideways swipe or drag moves between them. */
function Swiper({
	view,
	onStep,
	hidden,
	panes,
}: {
	view: number;
	onStep: (by: number) => void;
	hidden: boolean;
	panes: ReactNode[];
}) {
	const start = useRef<{ x: number; y: number } | null>(null);
	const swiped = useRef(false);
	return (
		<div
			className={cn(
				"size-full touch-pan-y overflow-hidden",
				hidden && "invisible",
			)}
			onPointerDown={(event) => {
				start.current = { x: event.clientX, y: event.clientY };
				swiped.current = false;
			}}
			onPointerUp={(event) => {
				const from = start.current;
				start.current = null;
				if (!from) return;
				const dx = event.clientX - from.x;
				const dy = event.clientY - from.y;
				if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5)
					return;
				swiped.current = true;
				onStep(dx < 0 ? 1 : -1);
			}}
			onClickCapture={(event) => {
				// A swipe that ends on a bird doesn't open it.
				if (!swiped.current) return;
				swiped.current = false;
				event.stopPropagation();
			}}
		>
			<div
				className="flex h-full transition-transform duration-300 ease-[ease] motion-reduce:transition-none"
				style={{
					width: `${panes.length * 100}%`,
					transform: `translateX(-${(view * 100) / panes.length}%)`,
				}}
			>
				{panes.map((pane, index) => (
					<div
						// biome-ignore lint/suspicious/noArrayIndexKey: the views never reorder
						key={index}
						inert={index !== view}
						className="h-full min-w-0"
						style={{ width: `${100 / panes.length}%` }}
					>
						{pane}
					</div>
				))}
			</div>
		</div>
	);
}

function NoBirdsYet() {
	const [cardinal] = CARDINAL;
	return (
		<div className="flex size-full flex-col items-center justify-center gap-[1em]">
			{cardinal && (
				<svg
					viewBox={cardinal.perched.bounds.join(" ")}
					aria-hidden="true"
					className="h-[50vh] max-w-full"
				>
					<image href={cardinal.perched.imageUrl} width={480} height={480} />
				</svg>
			)}
			<h1 className="font-bold text-[2.2em] leading-tight">{NO_BIRDS_YET}</h1>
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
	return { active, touches, wake: () => setTouches((count) => count + 1) };
}

/** Browsers only allow it from a click, so the Display button asks on its way here. */
export function enterFullScreen() {
	document.documentElement.requestFullscreen?.().catch(() => {});
}

function leaveFullScreen() {
	if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
