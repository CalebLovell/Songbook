import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { geoAzimuthalEquidistant, geoCircle, geoPath } from "d3-geo";
import { Pencil } from "lucide-react";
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
import { SpeciesThumbnail } from "~/components/species-row.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { ShellBar, ShellChartCard } from "~/components/ui/shell.tsx";
import { CHART_MARGIN, X_AXIS_HEIGHT } from "~/lib/chart-style.ts";
import { illustrationUrlFor } from "~/lib/illustrations.ts";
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
// How many heard unusual species the Rarity tab lists.
const HEARD_SHOWN = 6;
// How far the map reaches from the station along its shorter side, in
// degrees of arc (about 700 km).
const MAP_REACH = 6.5;

/** "Dec, week 3": a week of BirdNET's 48-week year. */
export function weekLabel(week: number): string {
	const month = MONTHS[Math.floor((week - 1) / 4)] ?? "";
	return `${month}, week ${((week - 1) % 4) + 1}`;
}

function percent(value: number): string {
	return `${Math.round(value * 100)}%`;
}

export function formatPlace(latitude: number, longitude: number): string {
	const ns = latitude >= 0 ? "N" : "S";
	const ew = longitude >= 0 ? "E" : "W";
	return `${Math.abs(latitude).toFixed(2)}° ${ns}, ${Math.abs(longitude).toFixed(2)}° ${ew}`;
}

function NotReady({ week }: { week: SpeciesFilterWeek }) {
	return (
		<Card as="section" aria-label="This week" className="shrink-0">
			<p className={NOTE_CLASS}>
				{week.state === "unknown"
					? "Set the station's location on Station Health to see which species live here."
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
	onShowSpecies,
}: {
	week: SpeciesFilterWeek | null;
	rows: readonly InsightRow[];
	groups: readonly SpeciesGroupState[];
	onShowSpecies: (name: string) => void;
}) {
	if (week === null) return <InsightsShell />;
	if (week.state !== "ready") return <NotReady week={week} />;
	return (
		<div className={GRID_CLASS}>
			<Card
				as="section"
				aria-label="Your station"
				className="flex min-h-96 flex-col overflow-hidden"
			>
				<CardHeader title="Your station">
					<span className="ml-auto min-w-0 truncate text-muted-foreground text-sm tabular-nums">
						{formatPlace(week.latitude, week.longitude)}
					</span>
					<Button asChild variant="outline" size="sm">
						<Link to="/station">
							<Pencil aria-hidden="true" />
							Edit
						</Link>
					</Button>
				</CardHeader>
				<StationMap latitude={week.latitude} longitude={week.longitude} />
			</Card>
			<div className={COLUMN_CLASS}>
				<ThisWeekCard
					week={week}
					rows={rows}
					groups={groups}
					onShowSpecies={onShowSpecies}
				/>
				<WeekChart
					title="Birds possible here, week by week"
					values={week.year.birds}
					current={week.week}
					fill="var(--moss)"
				/>
			</div>
		</div>
	);
}

function ThisWeekCard({
	week,
	rows,
	groups,
	onShowSpecies,
}: {
	week: ReadyWeek;
	rows: readonly InsightRow[];
	groups: readonly SpeciesGroupState[];
	onShowSpecies: (name: string) => void;
}) {
	const counts = new Map<string, number>();
	for (const row of rows) {
		if (!row.group || (row.week !== "allowed" && row.week !== "rare")) continue;
		counts.set(row.group, (counts.get(row.group) ?? 0) + 1);
	}
	const bars = groups
		.map((group) => ({ group, count: counts.get(group.key) ?? 0 }))
		.filter((bar) => bar.count > 0);
	const leader = Math.max(1, ...bars.map((bar) => bar.count));
	const names = new Map(rows.map((row) => [row.sciName, row.comName]));
	const named = (list: string[]) =>
		list.map((sciName) => names.get(sciName) ?? sciName);
	const change = week.changes.arrived.length - week.changes.gone.length;
	return (
		<Card as="section" aria-label="This week" className="shrink-0">
			<CardHeader title="This week">
				<span className="ml-auto text-muted-foreground text-sm">
					{weekLabel(week.week)}
				</span>
			</CardHeader>
			<div className="mt-page flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<span className="font-semibold text-4xl tabular-nums leading-none">
					{week.possible.toLocaleString()}
				</span>
				<span className="text-sm">species could be heard here</span>
				{change !== 0 ? (
					<span className="text-muted-foreground text-sm">
						{change > 0 ? `${change} more` : `${-change} fewer`} than last week
					</span>
				) : null}
			</div>
			<ul className="m-0 mt-page grid list-none grid-cols-[max-content_minmax(0,1fr)_max-content] items-center gap-x-3 gap-y-2 p-0">
				{bars.map(({ group, count }) => (
					<li
						key={group.key}
						data-group={group.key}
						className="col-span-full grid grid-cols-subgrid items-center text-sm"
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
			<div className="-mx-page mt-page grid gap-page border-t px-page pt-page sm:grid-cols-2">
				<ChangeList
					title="Since last week"
					parts={[
						["Arrived", named(week.changes.arrived)],
						["Left", named(week.changes.gone)],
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
								<button
									type="button"
									className="cursor-pointer underline decoration-line underline-offset-2 hover:decoration-current"
									onClick={() => onShowSpecies(name)}
								>
									{name}
								</button>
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

/** The Rarity tab, under its switch. `week` null while loading. */
export function RareInsights({
	week,
	rows,
	minimum,
	rareMinimum,
	onShowSpecies,
	onShowUnusual,
}: {
	week: SpeciesFilterWeek | null;
	rows: readonly InsightRow[];
	minimum: number;
	rareMinimum: number;
	onShowSpecies: (name: string) => void;
	onShowUnusual: () => void;
}) {
	if (week === null) return <InsightsShell />;
	if (week.state !== "ready") return <NotReady week={week} />;
	const unusual = rows.filter((row) => row.week === "rare");
	const heard = unusual
		.filter((row) => row.history.detections > 0)
		.sort((a, b) => b.history.detections - a.history.detections);
	return (
		<div className={GRID_CLASS}>
			<div className={COLUMN_CLASS}>
				<ScoreScale minimum={minimum} rareMinimum={rareMinimum} rows={rows} />
				<Card
					as="section"
					aria-label="Unusual here this week"
					className="shrink-0"
				>
					<CardHeader title="Unusual here this week">
						<span className="ml-auto text-muted-foreground text-sm tabular-nums">
							{unusual.length.toLocaleString()} species
						</span>
					</CardHeader>
					<p className={`${NOTE_CLASS} mt-page`}>
						{heard.length > 0
							? "The ones your station has heard before, most heard first."
							: "Your station hasn't heard any of them before."}
					</p>
					{heard.length > 0 ? (
						<ul className="m-0 mt-2 list-none p-0">
							{heard.slice(0, HEARD_SHOWN).map((row) => (
								<li key={row.sciName} className="[&+&]:border-t">
									<button
										type="button"
										className="flex w-full cursor-pointer items-center gap-page py-1.5 text-left hover:bg-accent"
										onClick={() => onShowSpecies(row.comName)}
									>
										<SpeciesThumbnail
											imageUrl={illustrationUrlFor(row.sciName)}
											comName={row.comName}
										/>
										<span className="min-w-0 flex-1 truncate font-medium text-sm">
											{row.comName}
										</span>
										<span className="text-muted-foreground text-sm tabular-nums">
											{row.history.detections.toLocaleString()} heard
										</span>
									</button>
								</li>
							))}
						</ul>
					) : null}
					{unusual.length > 0 ? (
						<Button
							variant="outline"
							size="sm"
							className="mt-page"
							onClick={onShowUnusual}
						>
							See all {unusual.length.toLocaleString()} in Species
						</Button>
					) : null}
				</Card>
			</div>
			<WeekChart
				title="Unusual birds here, week by week"
				values={week.year.rareBirds}
				current={week.week}
				fill="var(--sand)"
			/>
		</div>
	);
}

/**
 * One 0–100% scale: below the normal minimum nothing is saved, between the
 * two only species common here are, from the rare minimum everything is.
 */
function ScoreScale({
	minimum,
	rareMinimum,
	rows,
}: {
	minimum: number;
	rareMinimum: number;
	rows: readonly InsightRow[];
}) {
	// The scale starts at half: below that nothing is ever saved, and the
	// two minimums get room to be read.
	const start = Math.min(0.5, minimum);
	const low = Math.min(Math.max(minimum, start), 1);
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
	const zones = [
		{ label: "Not saved", from: start, to: low, className: "bg-surface" },
		{
			label: "Common only",
			from: low,
			to: high,
			className: "bg-moss/40",
		},
		{
			label: "Saved",
			from: high,
			to: 1,
			className: "bg-moss text-paper-raised",
		},
	];
	return (
		<Card
			as="section"
			aria-label="How sure the model must be"
			className="shrink-0"
		>
			<CardHeader title="How sure the model must be" />
			<div aria-hidden="true" className="mt-page">
				<div className="flex h-9 overflow-hidden rounded-md border">
					{zones.map((zone) => (
						<div
							key={zone.label}
							className={`${zone.className} flex min-w-0 items-center justify-center px-1 [&+&]:border-l`}
							style={{
								width: `${((zone.to - zone.from) / (1 - start)) * 100}%`,
							}}
						>
							<span className="truncate font-medium text-xs">{zone.label}</span>
						</div>
					))}
				</div>
				<div className="relative mt-1 h-4 text-muted-foreground text-xs tabular-nums">
					<span className="absolute left-0">{percent(start)}</span>
					{[low, high].map((mark) => (
						<span
							key={mark}
							className="absolute -translate-x-1/2 font-semibold text-foreground"
							style={{ left: `${((mark - start) / (1 - start)) * 100}%` }}
						>
							{percent(mark)}
						</span>
					))}
					<span className="absolute right-0">100%</span>
				</div>
			</div>
			<ul className="m-0 mt-page list-none space-y-1 p-0 text-sm">
				<li>
					<span className="font-semibold">Common here:</span> saved from{" "}
					{percent(low)}.
				</li>
				<li>
					<span className="font-semibold">Unusual here this week:</span> saved
					from {percent(high)}.
				</li>
			</ul>
			{common && rare ? (
				<p className={`${NOTE_CLASS} mt-page`}>
					Heard at {between}%, a {common.comName} would be saved this week and a{" "}
					{rare.comName} would be held back.
				</p>
			) : null}
		</Card>
	);
}

function InsightsShell() {
	return (
		<div className={GRID_CLASS}>
			<ShellChartCard title="Your station" ariaLabel="Your station" />
			<div className={COLUMN_CLASS}>
				<ShellChartCard title="This week" ariaLabel="This week" />
				<ShellChartCard title="Week by week" ariaLabel="Week by week" />
			</div>
		</div>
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
	values: readonly number[];
	current: number;
	fill: string;
}) {
	const data = values.map((count, index) => ({
		label: weekLabel(index + 1),
		count,
	}));
	const monthStarts = data
		.filter((_, index) => index % 4 === 0)
		.map((point) => point.label);
	return (
		<Card
			as="section"
			aria-label={title}
			className="flex min-h-72 flex-1 flex-col"
		>
			<CardHeader title={title} />
			<div className="mt-page min-h-0 flex-1">
				<ResponsiveContainer width="100%" height="100%" minHeight={200}>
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
							content={(props) => <ChartValueTooltip {...props} unit="bird" />}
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
					valueHeading="Birds"
					rows={data}
				/>
			</div>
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

/** The land, lakes and borders around the station, filling its card. */
function StationMap({
	latitude,
	longitude,
}: {
	latitude: number;
	longitude: number;
}) {
	const box = useRef<HTMLDivElement>(null);
	const [width, height] = useSize(box);
	const outlines = useQuery({
		queryKey: ["map-outlines"],
		queryFn: loadOutlines,
		staleTime: Number.POSITIVE_INFINITY,
	});
	let map: ReactNode = null;
	if (outlines.data && width > 0 && height > 0) {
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
					strokeOpacity={0.45}
					strokeWidth={0.75}
				/>
				<path
					d={path(outlines.data.lakes)}
					fill="var(--surface-strong)"
					stroke="var(--muted-foreground)"
					strokeOpacity={0.45}
					strokeWidth={0.75}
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
					strokeOpacity={0.7}
					strokeWidth={1.25}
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
