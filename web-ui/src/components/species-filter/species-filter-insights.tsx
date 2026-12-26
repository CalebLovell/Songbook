import { useQuery } from "@tanstack/react-query";
import { geoAzimuthalEquidistant, geoCircle, geoPath } from "d3-geo";
import {
	type ReactNode,
	type RefObject,
	useEffect,
	useRef,
	useState,
} from "react";
import {
	Bar,
	BarChart,
	CartesianGrid,
	Tooltip as ChartTooltip,
	Rectangle,
	ResponsiveContainer,
	XAxis,
	YAxis,
} from "recharts";
import { feature, mesh } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";

import { CardHeader } from "~/components/card-header.tsx";
import { ChartDataTable } from "~/components/chart-data-table.tsx";
import { ChartValueTooltip } from "~/components/chart-tooltip.tsx";
import { Card } from "~/components/ui/card.tsx";
import { ShellBar, ShellFigure, ShellText } from "~/components/ui/shell.tsx";
import { CHART_MARGIN, X_AXIS_HEIGHT } from "~/lib/chart-style.ts";
import type {
	SpeciesFilterRow,
	SpeciesFilterWeek,
	SpeciesGroupState,
	SpeciesOutcome,
} from "~/lib/species-filter-data.ts";

// The Location and Rarity tabs: what each check does to this station's
// species, drawn from the 48 weekly lists the station keeps.

export type InsightRow = Pick<
	SpeciesFilterRow,
	"sciName" | "comName" | "group" | "week" | "history"
> & { outcome: SpeciesOutcome };

type ReadyWeek = Extract<SpeciesFilterWeek, { state: "ready" }>;

const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];
const GRID_CLASS = "grid shrink-0 gap-page min-[72rem]:grid-cols-2";
const COLUMN_CLASS = "flex min-w-0 flex-col gap-page";
const SUBHEAD_CLASS = "m-0 font-semibold text-sm";
const NOTE_CLASS = "m-0 text-muted-foreground text-sm";
// Names shown for a change before the rest are counted.
const NAMES_SHOWN = 5;
// How far the map reaches from the station along its shorter side, in
// degrees of arc (about 700 km).
const MAP_REACH = 6.5;

/** "Dec, week 3": a week of BirdNET's 48-week year. */
export function weekLabel(week: number): string {
	const month = MONTHS[Math.floor((week - 1) / 4)] ?? "";
	return `${month}, week ${((week - 1) % 4) + 1}`;
}

/** The name with "a" or "an", by its first sound: "an Osprey", "a Eurasian Wigeon". */
export function withArticle(name: string): string {
	return `${/^(?!eu|uni)[aeiou]/i.test(name) ? "an" : "a"} ${name}`;
}

function percent(value: number): string {
	return `${Math.round(value * 100)}%`;
}

export function formatPlace(latitude: number, longitude: number): string {
	const ns = latitude >= 0 ? "N" : "S";
	const ew = longitude >= 0 ? "E" : "W";
	return `${Math.abs(latitude).toFixed(2)}° ${ns}, ${Math.abs(longitude).toFixed(2)}° ${ew}`;
}

/** The group of each species in a group being recorded, by scientific name. */
function recordedGroups(
	rows: readonly InsightRow[],
	groups: readonly SpeciesGroupState[],
): Map<string, string> {
	const on = new Set(groups.filter((g) => g.enabled).map((g) => g.key));
	const recorded = new Map<string, string>();
	for (const row of rows) {
		if (row.group && on.has(row.group)) recorded.set(row.sciName, row.group);
	}
	return recorded;
}

function NotReady({ week }: { week: SpeciesFilterWeek }) {
	return (
		<Card as="section" aria-label="This week" className="shrink-0">
			<p className={NOTE_CLASS}>
				{week.state === "unknown"
					? "Set the station's location on the Station page to see which species live here. Until then nothing is filtered by it."
					: "This week's species for the station's location aren't worked out yet. The station does that when it starts."}
			</p>
		</Card>
	);
}

/** The Location tab, under its switch. `week` null while loading. */
export function LocationInsights({
	week,
	rows,
	groups,
	modelSpecies = null,
	onShowSpecies,
}: {
	week: SpeciesFilterWeek | null;
	rows: readonly InsightRow[];
	groups: readonly SpeciesGroupState[];
	/** Species the model knows; null when that can't be read. */
	modelSpecies?: number | null;
	onShowSpecies: (name: string) => void;
}) {
	if (week !== null && week.state !== "ready") return <NotReady week={week} />;
	return (
		<div className={GRID_CLASS}>
			<Card
				as="section"
				aria-busy={week === null}
				aria-label="Map"
				className="flex min-h-96 flex-col overflow-hidden"
			>
				<CardHeader title="Map">
					<span className="ml-auto min-w-0 truncate text-muted-foreground text-sm tabular-nums">
						{week ? (
							formatPlace(week.latitude, week.longitude)
						) : (
							<ShellFigure placeholder="42.44° N, 76.50° W" />
						)}
					</span>
				</CardHeader>
				<StationMap place={week} />
			</Card>
			<div className={COLUMN_CLASS}>
				<ThisWeekCard
					week={week}
					rows={rows}
					groups={groups}
					modelSpecies={modelSpecies}
					onShowSpecies={onShowSpecies}
				/>
				<WeekChart
					title="Species by week"
					values={week?.year.species ?? null}
					current={week?.week ?? null}
					fill="var(--moss)"
				/>
			</div>
		</div>
	);
}

const TOTAL_CLASS = "m-0 mt-3 flex items-baseline gap-2";
const TOTAL_FIGURE_CLASS = "font-semibold text-4xl tabular-nums leading-none";
const GROUP_BARS_CLASS =
	"m-0 mt-page grid list-none grid-cols-[max-content_minmax(0,1fr)_max-content] items-center gap-x-3 gap-y-2 p-0";
const GROUP_BAR_CLASS =
	"col-span-full grid grid-cols-subgrid items-center text-sm";
const CHANGES_CLASS =
	"-mx-page mt-page grid gap-page border-t px-page pt-page sm:grid-cols-2";
// The groups a new station records, and typical lengths for their bars.
const SAMPLE_BARS = [
	{ label: "Birds", width: "100%" },
	{ label: "Wild mammals", width: "10%" },
];

function ThisWeekSkeleton() {
	return (
		<Card
			as="section"
			aria-busy="true"
			aria-label="Species here"
			className="shrink-0"
		>
			<CardHeader title="Species here">
				<span className="ml-auto text-muted-foreground text-sm">
					<ShellFigure placeholder="Dec, week 4" />
				</span>
			</CardHeader>
			<div key="total" className={TOTAL_CLASS}>
				<ShellText
					className={`${TOTAL_FIGURE_CLASS} w-16`}
					barClassName="w-full"
				/>
				<ShellText className="w-56 text-sm" barClassName="w-full" />
			</div>
			<ul key="bars" aria-hidden="true" className={GROUP_BARS_CLASS}>
				{SAMPLE_BARS.map(({ label, width }) => (
					<li key={label} className={GROUP_BAR_CLASS}>
						<ShellText strut={label} barClassName="w-full" />
						<span style={{ width }}>
							<ShellBar className="h-2 rounded-full" />
						</span>
						<ShellText strut="213" barClassName="w-full" />
					</li>
				))}
			</ul>
			<div key="changes" className={CHANGES_CLASS}>
				{["Since last week", "Next week"].map((title) => (
					<div key={title} className="min-w-0">
						<h3 className={SUBHEAD_CLASS}>{title}</h3>
						<ShellText className="mt-1 text-sm" barClassName="w-11/12" />
						<ShellText className="text-sm" barClassName="w-4/5" />
						<ShellText className="text-sm max-sm:hidden" barClassName="w-3/5" />
					</div>
				))}
			</div>
		</Card>
	);
}

function ThisWeekCard({
	week,
	rows,
	groups,
	modelSpecies,
	onShowSpecies,
}: {
	week: ReadyWeek | null;
	rows: readonly InsightRow[];
	groups: readonly SpeciesGroupState[];
	modelSpecies: number | null;
	onShowSpecies: (name: string) => void;
}) {
	if (week === null) return <ThisWeekSkeleton />;
	// Only species in groups being recorded: the rest are never saved.
	const recorded = recordedGroups(rows, groups);
	const expected = rows.filter(
		(row) =>
			recorded.has(row.sciName) &&
			(row.week === "allowed" || row.week === "rare"),
	);
	const counts = new Map<string, number>();
	for (const row of expected) {
		const group = recorded.get(row.sciName) ?? "";
		counts.set(group, (counts.get(group) ?? 0) + 1);
	}
	const bars = groups
		.filter((group) => group.enabled)
		.map((group) => ({ group, count: counts.get(group.key) ?? 0 }));
	const leader = Math.max(1, ...bars.map((bar) => bar.count));
	const names = new Map(rows.map((row) => [row.sciName, row.comName]));
	const named = (list: string[]) =>
		list
			.filter((sciName) => recorded.has(sciName))
			.map((sciName) => names.get(sciName) ?? sciName);
	const arrived = named(week.changes.arrived);
	const gone = named(week.changes.gone);
	return (
		<Card as="section" aria-label="Species here" className="shrink-0">
			<CardHeader title="Species here">
				<span className="ml-auto text-muted-foreground text-sm">
					{weekLabel(week.week)}
				</span>
			</CardHeader>
			<p className={TOTAL_CLASS}>
				<span className={TOTAL_FIGURE_CLASS}>
					{expected.length.toLocaleString()}
				</span>
				<span className="text-muted-foreground text-sm">
					{bars.length === 0
						? "no groups are being recorded"
						: modelSpecies === null
							? "species"
							: `of the ${modelSpecies.toLocaleString()} species the model knows`}
				</span>
			</p>
			{bars.length > 0 ? (
				<ul className={GROUP_BARS_CLASS}>
					{bars.map(({ group, count }) => (
						<li
							key={group.key}
							data-group={group.key}
							className={GROUP_BAR_CLASS}
						>
							<span>{group.label}</span>
							<span
								aria-hidden="true"
								className="h-2 rounded-full bg-moss"
								style={{ width: `${Math.max((count / leader) * 100, 2)}%` }}
							/>
							<span className="text-right font-semibold tabular-nums">
								{count.toLocaleString()}
							</span>
						</li>
					))}
				</ul>
			) : null}
			<div className={CHANGES_CLASS}>
				<ChangeList
					title="Since last week"
					parts={[
						["Arrived", arrived],
						["Left", gone],
					]}
					onShowSpecies={onShowSpecies}
				/>
				<ChangeList
					title="Next week"
					parts={[
						["Arriving", named(week.changes.arriving)],
						["Leaving", named(week.changes.leaving)],
					]}
					onShowSpecies={onShowSpecies}
				/>
			</div>
		</Card>
	);
}

function SpeciesLink({
	name,
	onShowSpecies,
}: {
	name: string;
	onShowSpecies: (name: string) => void;
}) {
	return (
		<button
			type="button"
			className="cursor-pointer underline decoration-line underline-offset-2 hover:decoration-current"
			onClick={() => onShowSpecies(name)}
		>
			{name}
		</button>
	);
}

function ChangeList({
	title,
	parts,
	onShowSpecies,
}: {
	title: string;
	parts: [string, string[]][];
	onShowSpecies: (name: string) => void;
}) {
	const shown = parts.filter(([, names]) => names.length > 0);
	return (
		<div className="min-w-0">
			<h3 className={SUBHEAD_CLASS}>{title}</h3>
			{shown.length === 0 ? (
				<p className={`${NOTE_CLASS} mt-1`}>No change.</p>
			) : (
				shown.map(([label, names]) => (
					<p key={label} className="m-0 mt-1 text-sm">
						<span className="text-muted-foreground">
							{label} ({names.length}):{" "}
						</span>
						{names.slice(0, NAMES_SHOWN).map((name, index) => (
							<span key={name}>
								{index > 0 ? ", " : null}
								<SpeciesLink name={name} onShowSpecies={onShowSpecies} />
							</span>
						))}
						{names.length > NAMES_SHOWN
							? ` and ${names.length - NAMES_SHOWN} more`
							: null}
					</p>
				))
			)}
		</div>
	);
}

const CHIPS_CLASS = "m-0 mt-page flex list-none flex-wrap gap-2 p-0";
const CHIP_WIDTHS = ["w-32", "w-28", "w-40", "w-36", "w-24", "w-44", "w-32"];
// About as many as a station has, so the card starts near its final height.
const SKELETON_CHIPS = 70;

/** The Rarity tab, under its switch. `week` null while loading. */
export function RareInsights({
	week,
	rows,
	groups,
	minimum,
	rareMinimum,
	onShowSpecies,
}: {
	week: SpeciesFilterWeek | null;
	rows: readonly InsightRow[];
	groups: readonly SpeciesGroupState[];
	minimum: number;
	rareMinimum: number;
	onShowSpecies: (name: string) => void;
}) {
	if (week !== null && week.state !== "ready") return <NotReady week={week} />;
	const recorded = recordedGroups(rows, groups);
	const unusual = rows
		.filter((row) => row.week === "rare" && recorded.has(row.sciName))
		.sort((a, b) => a.comName.localeCompare(b.comName));
	return (
		<div className={GRID_CLASS}>
			<Card
				as="section"
				aria-busy={week === null}
				aria-label="Unusual this week"
				className="flex min-w-0 flex-col"
			>
				<CardHeader title="Unusual this week">
					<span className="ml-auto text-muted-foreground text-sm tabular-nums">
						{week ? (
							unusual.length.toLocaleString()
						) : (
							<ShellFigure placeholder="84" />
						)}{" "}
						species
					</span>
				</CardHeader>
				{week === null ? (
					<div key="skeleton" aria-hidden="true" className={CHIPS_CLASS}>
						{Array.from({ length: SKELETON_CHIPS }, (_, index) => (
							<ShellText
								// biome-ignore lint/suspicious/noArrayIndexKey: static decoration
								key={index}
								className={`border border-transparent py-1 text-sm ${CHIP_WIDTHS[index % CHIP_WIDTHS.length]}`}
								barClassName="inset-y-0 w-full rounded-full"
							/>
						))}
					</div>
				) : unusual.length === 0 ? (
					<p className={`${NOTE_CLASS} mt-page`}>
						Nothing in the groups being recorded is unusual here this week.
					</p>
				) : (
					<ul key="chips" className={CHIPS_CLASS}>
						{unusual.map((row) => (
							<li key={row.sciName}>
								<button
									type="button"
									className="cursor-pointer rounded-full border bg-surface px-3 py-1 text-sm hover:bg-accent"
									onClick={() => onShowSpecies(row.comName)}
								>
									{row.comName}
								</button>
							</li>
						))}
					</ul>
				)}
			</Card>
			<div className={COLUMN_CLASS}>
				<ScoreScale
					loading={week === null}
					minimum={minimum}
					rareMinimum={rareMinimum}
					rows={rows}
				/>
				<WeekChart
					title="Unusual species by week"
					values={week?.year.rare ?? null}
					current={week?.week ?? null}
					fill="var(--moss)"
				/>
			</div>
		</div>
	);
}

/**
 * Two 0–100% bars, one for species common here and one for species unusual
 * here this week, each filled from the score it takes to be saved.
 */
function ScoreScale({
	loading,
	minimum,
	rareMinimum,
	rows,
}: {
	loading: boolean;
	minimum: number;
	rareMinimum: number;
	rows: readonly InsightRow[];
}) {
	const low = Math.min(Math.max(minimum, 0), 1);
	const high = Math.min(Math.max(rareMinimum, low), 1);
	const byHeard = (a: InsightRow, b: InsightRow) =>
		b.history.detections - a.history.detections;
	const common = rows
		.filter((row) => row.outcome.kind === "recorded" && row.week === "allowed")
		.sort(byHeard)[0];
	const rare = rows
		.filter((row) => row.outcome.kind === "rare")
		.sort(byHeard)[0];
	const between = Math.round(((low + high) / 2) * 100);
	const bars = [
		{ label: "Common here", from: low },
		{ label: "Unusual here", from: high },
	];
	return (
		<Card
			as="section"
			aria-busy={loading}
			aria-label="Score needed"
			className="shrink-0"
		>
			<CardHeader title="Score needed" />
			<ul className="m-0 mt-page list-none space-y-3 p-0">
				{bars.map((bar) => (
					<li key={bar.label} data-bar={bar.label}>
						<div className="flex items-baseline justify-between gap-page text-sm">
							<span className="font-semibold">{bar.label}</span>
							<span className="text-muted-foreground tabular-nums">
								saved from{" "}
								{loading ? (
									<ShellFigure placeholder="85%" />
								) : (
									percent(bar.from)
								)}
							</span>
						</div>
						<div
							aria-hidden="true"
							className="relative mt-1 h-3 overflow-hidden rounded-full bg-foreground/10"
						>
							{loading ? null : (
								<div
									className="absolute inset-y-0 right-0 bg-moss"
									style={{ left: `${bar.from * 100}%` }}
								/>
							)}
						</div>
					</li>
				))}
			</ul>
			<div
				aria-hidden="true"
				className="mt-1 flex justify-between text-muted-foreground text-xs tabular-nums"
			>
				<span>0%</span>
				<span>50%</span>
				<span>100%</span>
			</div>
			{loading ? (
				<ShellText
					className={`${NOTE_CLASS} mt-page`}
					barClassName="w-full"
					strut="A call scored 77% is saved for a House Sparrow, but not for a Fox Sparrow."
				/>
			) : common && rare ? (
				<p className={`${NOTE_CLASS} mt-page`}>
					A call scored {between}% is saved for {withArticle(common.comName)},
					but not for {withArticle(rare.comName)}.
				</p>
			) : null}
		</Card>
	);
}

/** 48 weekly bars, this week picked out. */
function WeekChart({
	title,
	values,
	current,
	fill,
}: {
	title: string;
	/** null while loading. */
	values: readonly number[] | null;
	current: number | null;
	fill: string;
}) {
	const data = (values ?? []).map((count, index) => ({
		label: weekLabel(index + 1),
		count,
	}));
	const monthStarts = data
		.filter((_, index) => index % 4 === 0)
		.map((point) => point.label);
	return (
		<Card
			as="section"
			aria-busy={values === null}
			aria-label={title}
			className="shrink-0"
		>
			<CardHeader title={title} />
			{values === null ? (
				<ShellBar key="skeleton" className="mt-page h-56 rounded-md" />
			) : (
				<div key="chart" className="mt-page h-56">
					<ResponsiveContainer width="100%" height="100%">
						<BarChart
							data={data}
							accessibilityLayer={false}
							aria-hidden
							margin={CHART_MARGIN}
							barCategoryGap={1}
						>
							<CartesianGrid stroke="var(--line)" vertical={false} />
							<XAxis
								dataKey="label"
								height={X_AXIS_HEIGHT}
								stroke="var(--muted-foreground)"
								fontSize={12}
								tickLine={false}
								ticks={monthStarts}
								interval={0}
								tickFormatter={(label: string) => label.slice(0, 3)}
							/>
							<YAxis
								stroke="var(--muted-foreground)"
								fontSize={12}
								tickLine={false}
								allowDecimals={false}
								width="auto"
							/>
							<ChartTooltip
								content={(props) => (
									<ChartValueTooltip
										{...props}
										unit="species"
										units="species"
									/>
								)}
								cursor={{ fill: "var(--sage)", fillOpacity: 0.2 }}
							/>
							<Bar
								dataKey="count"
								isAnimationActive={false}
								fill={fill}
								radius={[2, 2, 0, 0]}
								shape={(props: { index?: number }) => (
									<Rectangle
										{...props}
										fillOpacity={(props.index ?? -1) + 1 === current ? 1 : 0.45}
									/>
								)}
							/>
						</BarChart>
					</ResponsiveContainer>
					<ChartDataTable
						caption={title}
						bucketHeading="Week"
						valueHeading="Species"
						rows={data}
					/>
				</div>
			)}
		</Card>
	);
}

type Outlines = {
	land: GeoJSON.FeatureCollection;
	lakes: GeoJSON.FeatureCollection;
	borders: GeoJSON.MultiLineString;
	regions: GeoJSON.MultiLineString;
};

// Natural Earth at 1:50m: land, lakes, countries and their states or
// provinces, from one file so the lakes and borders line up. Loaded only when
// the map is shown: it's about 1 MB.
async function loadOutlines(): Promise<Outlines> {
	const world = (await import("sane-topojson/dist/world_50m.json"))
		.default as unknown as Topology;
	const object = (name: string) => world.objects[name] as GeometryCollection;
	return {
		land: feature(world, object("land")) as GeoJSON.FeatureCollection,
		lakes: feature(world, object("lakes")) as GeoJSON.FeatureCollection,
		borders: mesh(world, object("countries"), (a, b) => a !== b),
		regions: mesh(world, object("subunits"), (a, b) => a !== b),
	};
}

function useSize(ref: RefObject<HTMLElement | null>): [number, number] {
	const [size, setSize] = useState<[number, number]>([0, 0]);
	useEffect(() => {
		const element = ref.current;
		if (!element) return;
		const observer = new ResizeObserver(([entry]) => {
			if (!entry) return;
			setSize([
				Math.round(entry.contentRect.width),
				Math.round(entry.contentRect.height),
			]);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref]);
	return size;
}

/**
 * The land, lakes and borders around the station, filling its card. One
 * skeleton stays up until both the place (null while loading) and the
 * outlines are here.
 */
function StationMap({
	place,
}: {
	place: { latitude: number; longitude: number } | null;
}) {
	const box = useRef<HTMLDivElement>(null);
	const [width, height] = useSize(box);
	const outlines = useQuery({
		queryKey: ["map-outlines"],
		queryFn: loadOutlines,
		staleTime: Number.POSITIVE_INFINITY,
	});
	let map: ReactNode = null;
	if (place && outlines.data && width > 0 && height > 0) {
		const { latitude, longitude } = place;
		const projection = geoAzimuthalEquidistant()
			.rotate([-longitude, -latitude])
			.fitSize(
				[width, height],
				geoCircle().center([longitude, latitude]).radius(MAP_REACH)(),
			)
			.clipAngle(MAP_REACH * 4);
		const draw = geoPath(projection);
		const path = (shape: GeoJSON.FeatureCollection | GeoJSON.MultiLineString) =>
			draw(shape) ?? undefined;
		const [x, y] = projection([longitude, latitude]) ?? [width / 2, height / 2];
		map = (
			<svg
				width={width}
				height={height}
				className="absolute inset-0 block"
				role="img"
				aria-label={`Map with the station at ${formatPlace(latitude, longitude)}`}
			>
				<path
					d={path(outlines.data.land)}
					fill="var(--sage)"
					fillOpacity={0.18}
					stroke="var(--muted-foreground)"
					strokeOpacity={0.6}
					strokeWidth={1}
				/>
				<path
					d={path(outlines.data.lakes)}
					fill="var(--surface-strong)"
					stroke="var(--muted-foreground)"
					strokeOpacity={0.6}
					strokeWidth={1}
				/>
				<path
					d={path(outlines.data.regions)}
					fill="none"
					stroke="var(--muted-foreground)"
					strokeOpacity={0.3}
					strokeWidth={0.75}
				/>
				<path
					d={path(outlines.data.borders)}
					fill="none"
					stroke="var(--muted-foreground)"
					strokeOpacity={0.6}
					strokeWidth={1}
				/>
				<circle cx={x} cy={y} r={20} fill="var(--moss)" fillOpacity={0.2} />
				<circle
					cx={x}
					cy={y}
					r={6.5}
					fill="var(--moss)"
					stroke="var(--card)"
					strokeWidth={2}
				/>
			</svg>
		);
	}
	return (
		<div
			ref={box}
			className="relative -mx-page -mb-page min-h-72 flex-1 overflow-hidden bg-surface-strong"
		>
			{map ?? <ShellBar className="absolute inset-0 rounded-none" />}
		</div>
	);
}
