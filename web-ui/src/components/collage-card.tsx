import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Shuffle } from "lucide-react";
import {
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	CARD_HEADER_CLASS,
	CARD_HEADER_TEXT_BUTTON_CLASS,
} from "~/components/card-header.tsx";
import { EmptyNote } from "~/components/empty-state.tsx";
import {
	ArtworkPreferenceContext,
	SpeciesImage,
} from "~/components/species-image.tsx";
import { Card } from "~/components/ui/card.tsx";
import { Count } from "~/components/ui/count.tsx";
import { Kicker } from "~/components/ui/kicker.tsx";
import { ShellBar, ShellSized } from "~/components/ui/shell.tsx";
import {
	type CollageSource,
	collageBirdsFrom,
	collageMixFrom,
	collagePhotosFrom,
	randomMixSeed,
	type ShownCollageBird,
} from "~/lib/collage-birds.ts";
import {
	type CollageLayout,
	type CollageMask,
	type CollagePlacement,
	layoutCollage,
	ownerAt,
} from "~/lib/collage-layout.ts";
import { maskForBird } from "~/lib/collage-masks.ts";
import { EMPTY } from "~/lib/empty-messages.ts";
import { plural } from "~/lib/number-format.ts";
import { comNameToSlug } from "~/lib/species-slug.ts";
import { cn } from "~/lib/utils.ts";

const COLLAGE_CARD_CLASS = "flex flex-col";
const COLLAGE_FILLED_CLASS =
	"h-[clamp(28rem,70vh,48rem)] xl:h-[calc(100dvh_-_var(--masthead-h)_-_2.125rem_-_4*var(--page-gap))] xl:min-h-[28rem]";
const COLLAGE_BODY_CLASS = "mt-page flex min-h-0 flex-1 gap-page";
const COLLAGE_AREA_CLASS = "relative min-w-0 flex-1";
const NAME_LIST_CLASS =
	"-my-page -ms-page hidden w-64 shrink-0 overflow-y-auto border-line border-e py-2 md:block";
const NAME_ROW_CLASS = "flex h-8 items-center gap-2 px-3";
const NAME_THUMB_CLASS = "flex size-6 shrink-0 items-center justify-center";
const RESIZE_SETTLE_MS = 150;
const POP_SPREAD_MS = 1200;

function CollageHeader({
	summary,
	action,
}: {
	summary?: ReactNode;
	action?: ReactNode;
}) {
	return (
		<div
			data-slot="card-header"
			className={`${CARD_HEADER_CLASS} gap-3 py-2 max-[30rem]:gap-1`}
		>
			<div className="flex h-[1.035rem] min-w-0 items-center gap-3 max-[400px]:gap-1.5">
				<Kicker as="h2" className="shrink-0">
					Activity
				</Kicker>
				{summary}
			</div>
			{action}
		</div>
	);
}

function ReshuffleButton({ onClick }: { onClick?: () => void }) {
	return (
		<button
			type="button"
			className={cn(
				CARD_HEADER_TEXT_BUTTON_CLASS,
				"max-[30rem]:-my-2 max-[30rem]:-mr-2 max-[30rem]:size-9 max-[30rem]:shrink-0 max-[30rem]:justify-center",
			)}
			onClick={onClick}
		>
			<Shuffle aria-hidden="true" className="size-4 min-[30rem]:hidden" />
			<span className="max-[30rem]:sr-only">Reshuffle</span>
		</button>
	);
}

export function CollageCardSkeleton({
	summary,
	className = "",
}: {
	summary?: ReactNode;
	className?: string;
}) {
	return (
		<Card
			as="section"
			aria-busy="true"
			aria-label="Activity"
			className={cn(COLLAGE_CARD_CLASS, COLLAGE_FILLED_CLASS, className)}
		>
			<CollageHeader
				summary={summary}
				action={
					<ShellSized className="rounded-sm">
						<ReshuffleButton />
					</ShellSized>
				}
			/>
			<div className={COLLAGE_BODY_CLASS}>
				<NameListSkeleton />
				<div data-entrance="own" className={COLLAGE_AREA_CLASS} />
			</div>
		</Card>
	);
}

export function CollageCard({
	species,
	emptyMessage,
	emptyAction,
	summary,
	className = "",
}: {
	species: readonly CollageSource[];
	emptyMessage: string;
	emptyAction?: ReactNode;
	summary?: ReactNode;
	className?: string;
}) {
	const photos = useContext(ArtworkPreferenceContext) === "photos";
	const painted = useMemo(
		() => (photos ? [] : collageBirdsFrom(species)),
		[photos, species],
	);
	const [mixSeed, setMixSeed] = useState(randomMixSeed);
	const birds = useMemo(
		() =>
			photos
				? collagePhotosFrom(species)
				: collageMixFrom(species, painted, mixSeed),
		[photos, species, painted, mixSeed],
	);
	const drawn = useMemo(
		() => (photos ? birds : birds.filter((bird) => bird.kind === "painting")),
		[photos, birds],
	);

	return (
		<Card
			as="section"
			aria-label="Activity"
			className={cn(
				COLLAGE_CARD_CLASS,
				birds.length > 0 && COLLAGE_FILLED_CLASS,
				className,
			)}
		>
			<CollageHeader
				summary={summary}
				action={
					painted.length > 0 ? (
						<ReshuffleButton onClick={() => setMixSeed(randomMixSeed())} />
					) : null
				}
			/>
			{species.length === 0 ? (
				<>
					<EmptyNote>{emptyMessage}</EmptyNote>
					{emptyAction ? <div className="mt-3">{emptyAction}</div> : null}
				</>
			) : (
				<CollageArea key={mixSeed} birds={birds} drawn={drawn} />
			)}
		</Card>
	);
}

function CollageArea({
	birds,
	drawn,
}: {
	birds: ShownCollageBird[];
	drawn: ShownCollageBird[];
}) {
	const areaRef = useRef<HTMLDivElement>(null);
	const size = useElementSize(areaRef);
	// The last birds whose masks finished loading. A refresh that changes a count hands in new
	// birds; laying out the previous ones until their masks load keeps the collage on screen
	// instead of unmounting every bird and replaying its entrance.
	const masked = useMasks(drawn);
	const navigate = useNavigate();
	const [hoveredIndex, setHoveredIndex] = useState(-1);
	const [tapped, setTapped] = useState(false);
	const lastPointerType = useRef("mouse");

	const layout = useMemo<CollageLayout | null>(() => {
		if (!masked || !size) return null;
		return layoutCollage(
			masked.birds.map((bird, index) => ({
				key: bird.comName,
				count: bird.count,
				mask: masked.masks[index],
			})),
			size.width,
			size.height,
		);
	}, [masked, size]);

	const hover = (index: number) => {
		setTapped(false);
		if (index === hoveredIndex) return;
		setHoveredIndex(index);
	};

	const openBird = (bird: ShownCollageBird) =>
		navigate({
			to: "/birds/$comName",
			params: { comName: comNameToSlug(bird.comName) },
		});

	useEffect(() => {
		if (!tapped) return;
		const dismissOutside = (event: PointerEvent) => {
			if (areaRef.current?.contains(event.target as Node)) return;
			setTapped(false);
			setHoveredIndex(-1);
		};
		document.addEventListener("pointerdown", dismissOutside);
		return () => document.removeEventListener("pointerdown", dismissOutside);
	}, [tapped]);

	const byKey = new Map(birds.map((bird, index) => [bird.comName, index]));

	const indexAt = (event: React.PointerEvent | React.MouseEvent) => {
		const area = areaRef.current;
		if (!area || !layout) return -1;
		const box = area.getBoundingClientRect();
		const owner =
			masked?.birds[
				ownerAt(layout, event.clientX - box.left, event.clientY - box.top)
			];
		return owner ? (byKey.get(owner.comName) ?? -1) : -1;
	};
	// Each bird's entrance delay is fixed the first time it is laid out: the first layout
	// staggers them all, a bird that arrives later pops at once, and a repack never shifts
	// the delay of one already shown.
	const popDelaysRef = useRef<Map<string, number> | null>(null);
	const popDelays = useMemo(() => {
		const placements = layout?.placements ?? [];
		const known = popDelaysRef.current;
		if (!known) {
			if (placements.length === 0) return new Map<string, number>();
			popDelaysRef.current = randomPopDelays(placements);
			return popDelaysRef.current;
		}
		for (const placement of placements) {
			if (!known.has(placement.key)) known.set(placement.key, 0);
		}
		return known;
	}, [layout]);

	return (
		<div className={COLLAGE_BODY_CLASS}>
			<NameList birds={birds} hoveredIndex={hoveredIndex} onHover={hover} />
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: each bird is also a focusable link; the area only hit-tests silhouettes for the pointer */}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: as above */}
			<div
				ref={areaRef}
				data-entrance="own"
				className={cn(
					COLLAGE_AREA_CLASS,
					hoveredIndex >= 0 && "cursor-pointer",
				)}
				onPointerDown={(event) => {
					lastPointerType.current = event.pointerType;
				}}
				onPointerMove={(event) => {
					if (event.pointerType === "mouse") hover(indexAt(event));
				}}
				onPointerLeave={(event) => {
					if (event.pointerType === "mouse") hover(-1);
				}}
				onClick={(event) => {
					const index = indexAt(event);
					const bird = birds[index];
					if (lastPointerType.current === "mouse") {
						if (bird) openBird(bird);
						return;
					}
					if (bird && tapped && index === hoveredIndex) {
						openBird(bird);
						return;
					}
					setHoveredIndex(index);
					setTapped(index >= 0);
				}}
			>
				{layout ? (
					<ul aria-label="Birds" className="absolute inset-0">
						{layout.placements.map((placement) => {
							const index = byKey.get(placement.key) ?? -1;
							const bird = birds[index];
							if (!bird) return null;
							const lifted = hoveredIndex === index;
							return (
								<li
									key={placement.key}
									className={cn(
										"absolute animate-collage-pop transition-[left,top,width,height] duration-500 ease-[ease] motion-reduce:animate-none motion-reduce:transition-none",
										lifted && "z-10",
									)}
									style={{
										animationDelay: `${popDelays.get(placement.key) ?? 0}ms`,
										left: placement.x,
										top: placement.y,
										width: placement.width,
										height: placement.height,
									}}
								>
									<Link
										to="/birds/$comName"
										params={{ comName: comNameToSlug(bird.comName) }}
										preload={false}
										aria-label={`${bird.comName}, ${bird.count.toLocaleString()} ${plural(bird.count, "detection")}`}
										onFocus={() => hover(index)}
										onBlur={() => hover(-1)}
										className={cn(
											"pointer-events-none block size-full rounded-md transition-transform duration-180 ease-[ease] motion-reduce:transition-none",
											lifted && "scale-103",
										)}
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
											<span
												aria-hidden="true"
												className="flex size-full items-center justify-center"
											>
												<SpeciesImage
													imageUrl={bird.imageUrl}
													sciName={bird.sciName}
													alt=""
													glyphClassName="size-1/2"
												/>
											</span>
										)}
									</Link>
								</li>
							);
						})}
					</ul>
				) : null}
				{layout && size ? (
					<HoverPopup
						bird={birds[hoveredIndex]}
						placement={layout.placements.find(
							(placement) => placement.key === birds[hoveredIndex]?.comName,
						)}
						areaWidth={size.width}
						tapped={tapped}
					/>
				) : null}
				{drawn.length === 0 ? (
					<EmptyNote>{EMPTY.window.collageUnpainted}</EmptyNote>
				) : layout ? null : (
					<div aria-busy="true" className="absolute inset-0" />
				)}
			</div>
		</div>
	);
}

function NameList({
	birds,
	hoveredIndex,
	onHover,
}: {
	birds: ShownCollageBird[];
	hoveredIndex: number;
	onHover: (index: number) => void;
}) {
	const ranked = birds
		.map((bird, index) => ({ bird, index }))
		.sort(
			(a, b) =>
				b.bird.count - a.bird.count ||
				a.bird.comName.localeCompare(b.bird.comName),
		);
	return (
		<ul aria-label="Bird names" className={NAME_LIST_CLASS}>
			{ranked.map(({ bird, index }) => (
				<li key={bird.comName}>
					<Link
						to="/birds/$comName"
						params={{ comName: comNameToSlug(bird.comName) }}
						onPointerEnter={(event) => {
							if (event.pointerType === "mouse") onHover(index);
						}}
						onPointerLeave={(event) => {
							if (event.pointerType === "mouse") onHover(-1);
						}}
						onFocus={(event) => {
							if (event.currentTarget.matches(":focus-visible")) onHover(index);
						}}
						onBlur={() => onHover(-1)}
						className={cn(
							NAME_ROW_CLASS,
							"w-full focus-visible:-outline-offset-2",
							hoveredIndex === index && "bg-accent",
						)}
					>
						<NameThumb bird={bird} />
						<span className="min-w-0 flex-1 truncate font-semibold text-moss text-sm">
							{bird.comName}
						</span>
						<Count>{bird.count.toLocaleString()}</Count>
					</Link>
				</li>
			))}
		</ul>
	);
}

function NameThumb({ bird }: { bird: ShownCollageBird }) {
	return (
		<span aria-hidden="true" className={NAME_THUMB_CLASS}>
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
					sciName={bird.sciName}
					alt=""
					glyphClassName="size-3.5"
					loading="lazy"
				/>
			)}
		</span>
	);
}

const NAME_WIDTHS = ["w-28", "w-20", "w-24", "w-32", "w-16"];
const SKELETON_NAMES = 12;

function NameListSkeleton() {
	return (
		<div aria-hidden="true" className={cn(NAME_LIST_CLASS, "overflow-hidden")}>
			{Array.from({ length: SKELETON_NAMES }, (_, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: static decoration
				<div key={index} className={NAME_ROW_CLASS}>
					<div className={NAME_THUMB_CLASS}>
						<ShellBar className="size-5 rounded" />
					</div>
					<ShellBar
						className={cn(
							"h-3 rounded",
							NAME_WIDTHS[index % NAME_WIDTHS.length],
						)}
					/>
				</div>
			))}
		</div>
	);
}

function randomPopDelays(
	placements: readonly CollagePlacement[],
): Map<string, number> {
	const rolls = new Map(
		placements.map((placement) => [placement.key, Math.random()]),
	);
	const sequence = [...placements].sort(
		(a, b) => (rolls.get(a.key) ?? 0) - (rolls.get(b.key) ?? 0),
	);
	const last = Math.max(1, sequence.length - 1);
	return new Map(
		sequence.map((placement, rank) => [
			placement.key,
			Math.round((rank / last) * POP_SPREAD_MS),
		]),
	);
}

const POPUP_GAP = 6;
const POPUP_EDGE = 8;

function HoverPopup({
	bird,
	placement,
	areaWidth,
	tapped,
}: {
	bird: ShownCollageBird | undefined;
	placement: CollagePlacement | undefined;
	areaWidth: number;
	tapped: boolean;
}) {
	const [popupWidth, setPopupWidth] = useState(0);

	if (!bird || !placement) return null;
	const centre = placement.x + placement.width / 2;
	const half = popupWidth / 2;
	const left = Math.min(
		Math.max(centre, POPUP_EDGE + half),
		areaWidth - POPUP_EDGE - half,
	);
	const below = placement.y < 40;

	return (
		<div
			ref={(node) => {
				if (node) setPopupWidth(node.offsetWidth);
			}}
			aria-hidden="true"
			className={cn(
				"absolute z-20 whitespace-nowrap rounded-sm border border-line bg-paper-raised text-[13px] text-ink shadow-md",
				tapped ? "pointer-events-auto" : "pointer-events-none px-2 py-1",
			)}
			style={{
				left,
				top: below
					? placement.y + placement.height + POPUP_GAP
					: placement.y - POPUP_GAP,
				transform: below ? "translateX(-50%)" : "translate(-50%, -100%)",
			}}
		>
			{tapped ? (
				<Link
					to="/birds/$comName"
					params={{ comName: comNameToSlug(bird.comName) }}
					tabIndex={-1}
					onClick={(event) => event.stopPropagation()}
					className="flex items-center gap-1 py-2 pr-1.5 pl-2.5"
				>
					<PopupLabel bird={bird} />
					<ChevronRight
						aria-hidden="true"
						className="size-4 text-muted-foreground"
					/>
				</Link>
			) : (
				<PopupLabel bird={bird} />
			)}
		</div>
	);
}

function PopupLabel({ bird }: { bird: ShownCollageBird }) {
	return (
		<span>
			<span className="font-semibold">{bird.comName}</span>
			{` — ${bird.count.toLocaleString()} ${plural(bird.count, "detection")}`}
		</span>
	);
}

function useElementSize(ref: React.RefObject<HTMLElement | null>) {
	const [size, setSize] = useState<{ width: number; height: number } | null>(
		null,
	);
	useEffect(() => {
		const element = ref.current;
		if (!element) return;
		let settle: ReturnType<typeof setTimeout> | undefined;
		let measured = false;
		const observer = new ResizeObserver(([entry]) => {
			const width = Math.floor(entry.contentRect.width);
			const height = Math.floor(entry.contentRect.height);
			const apply = () =>
				setSize((previous) =>
					previous?.width === width && previous.height === height
						? previous
						: { width, height },
				);
			clearTimeout(settle);
			if (measured) settle = setTimeout(apply, RESIZE_SETTLE_MS);
			else apply();
			measured = true;
		});
		observer.observe(element);
		return () => {
			clearTimeout(settle);
			observer.disconnect();
		};
	}, [ref]);
	return size;
}

function useMasks(birds: ShownCollageBird[]): {
	birds: ShownCollageBird[];
	masks: CollageMask[];
} | null {
	const [masks, setMasks] = useState<{
		birds: ShownCollageBird[];
		masks: CollageMask[];
	} | null>(null);
	useEffect(() => {
		let cancelled = false;
		Promise.all(birds.map(maskForBird)).then((loaded) => {
			if (!cancelled) setMasks({ birds, masks: loaded });
		});
		return () => {
			cancelled = true;
		};
	}, [birds]);
	return masks;
}
