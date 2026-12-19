import { useQuery } from "@tanstack/react-query";
import { geoAzimuthalEquidistant, geoCircle, geoPath } from "d3-geo";
import type { ReactNode } from "react";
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
import { Count } from "~/components/ui/count.tsx";
import { ShellBar, ShellChartCard } from "~/components/ui/shell.tsx";
import { CHART_MARGIN, X_AXIS_HEIGHT } from "~/lib/chart-style.ts";
import type {
	SpeciesFilterRow,
	SpeciesFilterWeek,
	SpeciesGroupState,
} from "~/lib/species-filter-data.ts";

// The Location and Rare species check tabs: what each check does to this
// station's species, drawn from the 48 weekly lists the station keeps.

type NamedRow = Pick<
	SpeciesFilterRow,
	"sciName" | "comName" | "group" | "week"
>;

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
const SUBHEAD_CLASS = "m-0 mt-page font-semibold text-sm";
const NOTE_CLASS = "m-0 mt-2 text-muted-foreground text-sm";
// How far the map reaches from the station, in degrees of arc (about 900 km).
const MAP_REACH = 8;
const MAP_WIDTH = 480;
const MAP_HEIGHT = 300;

/** "Dec, week 3": a week of BirdNET's 48-week year. */
export function weekLabel(week: number): string {
	const month = MONTHS[Math.floor((week - 1) / 4)] ?? "";
	return `${month}, week ${((week - 1) % 4) + 1}`;
}

function NotReady({ week }: { week: SpeciesFilterWeek }) {
	return (
		<Card as="section" aria-label="This week" className="shrink-0">
			<p className="m-0 text-muted-foreground text-sm">
				{week.state === "unknown"
					? "Set the station's location in Settings to see which species live here."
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
	rows: readonly NamedRow[];
	groups: readonly SpeciesGroupState[];
	onShowSpecies: (name: string) => void;
}) {
	if (week === null) return <InsightsShell />;
	if (week.state !== "ready") return <NotReady week={week} />;
	const names = commonNames(rows);
	const changes: [string, string[]][] = [
		["New this week", week.changes.arrived],
		["Gone since last week", week.changes.gone],
		["Arriving next week", week.changes.arriving],
		["Leaving next week", week.changes.leaving],
	];
	const shown = changes.filter(([, list]) => list.length > 0);
	return (
		<>
			<div className={GRID_CLASS}>
				<Card as="section" aria-label="Your station" className="flex flex-col">
					<CardHeader title="Your station" />
					<StationMap latitude={week.latitude} longitude={week.longitude} />
					<p className={NOTE_CLASS}>
						{formatPlace(week.latitude, week.longitude)} · drawn from outlines
						built into Songbook, so the location isn't sent anywhere.
					</p>
				</Card>
				<Card as="section" aria-label="This week">
					<CardHeader title={`This week · ${weekLabel(week.week)}`} />
					<p className="m-0 mt-page text-sm">
						<Count>{week.possible.toLocaleString()}</Count> species could be
						heard here.
					</p>
					<GroupTiles rows={rows} groups={groups} />
					{shown.length === 0 ? (
						<p className={NOTE_CLASS}>No species come or go this week.</p>
					) : (
						shown.map(([title, list]) => (
							<div key={title}>
								<h3 className={SUBHEAD_CLASS}>{title}</h3>
								<SpeciesChips
									names={list.map((sciName) => names.get(sciName) ?? sciName)}
									onShowSpecies={onShowSpecies}
								/>
							</div>
						))
					)}
				</Card>
			</div>
			<WeekChart
				title="Birds possible here, week by week"
				values={week.year.birds}
				current={week.week}
				fill="var(--moss)"
				unit="bird"
			/>
		</>
	);
}

/** The Rare species check tab, under its switch. `week` null while loading. */
export function RareInsights({
	week,
	rows,
	minimum,
	rareMinimum,
	onShowSpecies,
}: {
	week: SpeciesFilterWeek | null;
	rows: readonly NamedRow[];
	minimum: number;
	rareMinimum: number;
	onShowSpecies: (name: string) => void;
}) {
	if (week === null) return <InsightsShell />;
	if (week.state !== "ready") return <NotReady week={week} />;
	const rare = rows
		.filter((row) => row.week === "rare")
		.sort((a, b) => a.comName.localeCompare(b.comName));
	return (
		<>
			<div className={GRID_CLASS}>
				<Card as="section" aria-label="How sure the model must be">
					<CardHeader title="How sure the model must be" />
					<ScoreBar label="Common here" minimum={minimum} tone="moss" />
					<ScoreBar label="Unusual here" minimum={rareMinimum} tone="sand" />
					<p className={NOTE_CLASS}>
						A species that's unusual here this week is saved only when the model
						is at least {percent(rareMinimum)} sure, instead of{" "}
						{percent(minimum)}. A clear call from a real visitor still gets
						through.
					</p>
				</Card>
				<WeekChart
					title="Unusual birds here, week by week"
					values={week.year.rareBirds}
					current={week.week}
					fill="var(--sand)"
					unit="bird"
				/>
			</div>
			<Card
				as="section"
				aria-label="Unusual here this week"
				className="shrink-0"
			>
				<CardHeader
					title={`Unusual here this week · ${rare.length.toLocaleString()}`}
				/>
				{rare.length === 0 ? (
					<p className={NOTE_CLASS}>No species are unusual here this week.</p>
				) : (
					<SpeciesChips
						names={rare.map((row) => row.comName)}
						onShowSpecies={onShowSpecies}
					/>
				)}
			</Card>
		</>
	);
}

function InsightsShell() {
	return (
		<>
			<div className={GRID_CLASS}>
				<ShellChartCard title="Your station" ariaLabel="Your station" />
				<ShellChartCard title="This week" ariaLabel="This week" />
			</div>
			<ShellChartCard title="Week by week" ariaLabel="Week by week" />
		</>
	);
}

function commonNames(rows: readonly NamedRow[]): Map<string, string> {
	return new Map(rows.map((row) => [row.sciName, row.comName]));
}

function percent(value: number): string {
	return `${Math.round(value * 100)}%`;
}

function formatPlace(latitude: number, longitude: number): string {
	const ns = latitude >= 0 ? "N" : "S";
	const ew = longitude >= 0 ? "E" : "W";
	return `${Math.abs(latitude).toFixed(2)}° ${ns}, ${Math.abs(longitude).toFixed(2)}° ${ew}`;
}

/** This week's possible species by group, in the groups' own order. */
function GroupTiles({
	rows,
	groups,
}: {
	rows: readonly NamedRow[];
	groups: readonly SpeciesGroupState[];
}) {
	const counts = new Map<string, number>();
	for (const row of rows) {
		if (!row.group || (row.week !== "allowed" && row.week !== "rare")) continue;
		counts.set(row.group, (counts.get(row.group) ?? 0) + 1);
	}
	const tiles = groups.filter((group) => (counts.get(group.key) ?? 0) > 0);
	return (
		<ul className="m-0 mt-page grid list-none grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2 p-0">
			{tiles.map((group) => (
				<li
					key={group.key}
					className="rounded-md bg-surface-strong px-3 py-2"
					data-group={group.key}
				>
					<span className="block font-semibold text-lg tabular-nums leading-tight">
						{(counts.get(group.key) ?? 0).toLocaleString()}
					</span>
					<span className="block text-muted-foreground text-xs leading-tight">
						{group.label}
					</span>
				</li>
			))}
		</ul>
	);
}

/** Species names as small buttons; each opens Species overrides on it. */
function SpeciesChips({
	names,
	onShowSpecies,
}: {
	names: readonly string[];
	onShowSpecies: (name: string) => void;
}) {
	return (
		<ul className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0">
			{names.map((name) => (
				<li key={name}>
					<button
						type="button"
						className="rounded-full border bg-card px-2.5 py-1 text-sm hover:bg-accent hover:text-accent-foreground"
						onClick={() => onShowSpecies(name)}
					>
						{name}
					</button>
				</li>
			))}
		</ul>
	);
}

/** One score scale: the part a species must reach to be saved, filled. */
function ScoreBar({
	label,
	minimum,
	tone,
}: {
	label: string;
	minimum: number;
	tone: "moss" | "sand";
}): ReactNode {
	const share = Math.min(Math.max(minimum, 0), 1);
	return (
		<div className="mt-page">
			<div className="flex items-baseline justify-between gap-page text-sm">
				<span>{label}</span>
				<span className="font-semibold tabular-nums">
					{percent(share)} or more
				</span>
			</div>
			<div
				aria-hidden="true"
				className="relative mt-1.5 h-3 overflow-hidden rounded-sm bg-surface-strong"
			>
				<div
					className="absolute inset-y-0 right-0 rounded-sm"
					style={{
						width: `${(1 - share) * 100}%`,
						background: `var(--${tone})`,
					}}
				/>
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
	unit,
}: {
	title: string;
	values: readonly number[];
	current: number;
	fill: string;
	unit: string;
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
			className="flex min-h-72 shrink-0 flex-col"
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
							content={(props) => <ChartValueTooltip {...props} unit={unit} />}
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
	countries: GeoJSON.FeatureCollection;
	borders: GeoJSON.MultiLineString;
	states: GeoJSON.MultiLineString;
};

// Loaded only when the map is shown: the outlines are about 1 MB.
async function loadOutlines(): Promise<Outlines> {
	const [world, us] = await Promise.all([
		import("world-atlas/countries-50m.json").then(
			(module) => module.default as unknown as Topology,
		),
		import("us-atlas/states-10m.json").then(
			(module) => module.default as unknown as Topology,
		),
	]);
	const countries = world.objects.countries as GeometryCollection;
	const states = us.objects.states as GeometryCollection;
	return {
		countries: feature(world, countries) as GeoJSON.FeatureCollection,
		borders: mesh(world, countries, (a, b) => a !== b),
		states: mesh(us, states, (a, b) => a !== b),
	};
}

/** The country and state outlines around the station, the station marked. */
function StationMap({
	latitude,
	longitude,
}: {
	latitude: number;
	longitude: number;
}) {
	const outlines = useQuery({
		queryKey: ["map-outlines"],
		queryFn: loadOutlines,
		staleTime: Number.POSITIVE_INFINITY,
	});
	if (!outlines.data) {
		return <ShellBar className="mt-page aspect-[8/5] w-full rounded-md" />;
	}
	const reach = geoCircle().center([longitude, latitude]).radius(MAP_REACH)();
	const projection = geoAzimuthalEquidistant()
		.rotate([-longitude, -latitude])
		.clipAngle(MAP_REACH * 2)
		.fitSize([MAP_WIDTH, MAP_HEIGHT], reach);
	const draw = geoPath(projection);
	const [x, y] = projection([longitude, latitude]) ?? [
		MAP_WIDTH / 2,
		MAP_HEIGHT / 2,
	];
	return (
		<svg
			viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
			className="mt-page block h-auto w-full rounded-md bg-surface-strong/60"
			role="img"
			aria-label={`Map with the station at ${formatPlace(latitude, longitude)}`}
		>
			<path
				d={draw(outlines.data.countries) ?? undefined}
				fill="var(--sage)"
				fillOpacity={0.16}
				stroke="none"
			/>
			<path
				d={draw(outlines.data.states) ?? undefined}
				fill="none"
				stroke="var(--line)"
				strokeWidth={0.75}
			/>
			<path
				d={draw(outlines.data.borders) ?? undefined}
				fill="none"
				stroke="var(--muted-foreground)"
				strokeOpacity={0.5}
				strokeWidth={1}
			/>
			<circle cx={x} cy={y} r={18} fill="var(--moss)" fillOpacity={0.18} />
			<circle
				cx={x}
				cy={y}
				r={6}
				fill="var(--moss)"
				stroke="var(--card)"
				strokeWidth={2}
			/>
		</svg>
	);
}
