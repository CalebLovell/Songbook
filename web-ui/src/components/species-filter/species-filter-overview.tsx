import { Download, type LucideIcon, RotateCcw, Upload } from "lucide-react";
import { useId, useRef } from "react";

import { Card } from "~/components/ui/card.tsx";
import { JOINED_CONTROL_CLASS } from "~/components/ui/joined-control.ts";
import { ShellSized, ShellText } from "~/components/ui/shell.tsx";
import type {
	SpeciesFilterWeek,
	SpeciesGroupState,
} from "~/lib/species-filter-data.ts";
import { cn } from "~/lib/utils.ts";
import {
	OnOffSwitch,
	SectionHeading,
	STEP_DESCRIPTION_CLASS,
	SWITCH_ROW_CLASS,
} from "./species-filter-steps.tsx";

export type SpeciesCheck = "location" | "rare";

export const CHECK_TITLES: Record<SpeciesCheck, string> = {
	location: "Location",
	rare: "Rare species check",
};

/** What the check tabs show; null while the page loads. */
export type OverviewData = {
	locationFilter: boolean;
	rareSpeciesCheck: boolean;
	rareMinimum: number;
	modelSpecies: number | null;
	week: SpeciesFilterWeek;
	groups: readonly SpeciesGroupState[];
	/** "You have 3: 2 always, 1 never." or "None yet." */
	overrides: string;
};

const OFF_LETS_EVERYTHING =
	"Off lets everything through, with many false alarms from birds on other continents.";

export function locationDescription(
	data: Pick<OverviewData, "week" | "modelSpecies">,
): string {
	const lead = "Only species found near your station at this time of year";
	switch (data.week.state) {
		case "unknown":
			return `${lead}. The station's location isn't set, so nothing is filtered by it yet. ${OFF_LETS_EVERYTHING}`;
		case "pending":
			return `${lead}. This week's species for the station's location aren't worked out yet. ${OFF_LETS_EVERYTHING}`;
		case "ready": {
			const possible = data.week.possible.toLocaleString();
			const counted =
				data.modelSpecies === null
					? `this week, ${possible} species`
					: `this week, ${possible} of the ${data.modelSpecies.toLocaleString()} the model knows`;
			return `${lead}: ${counted}. ${OFF_LETS_EVERYTHING}`;
		}
	}
}

export function rareDescription(
	data: Pick<OverviewData, "week" | "locationFilter" | "rareMinimum">,
): string {
	const lead = `A species that's unusual here this week needs a clearer call to be saved, ${Math.round(data.rareMinimum * 100)}% or more`;
	const needsLocation = data.locationFilter
		? ""
		: " It works only while Location is on.";
	switch (data.week.state) {
		case "unknown":
			return `${lead}. The station's location isn't set, so no species counts as unusual yet.${needsLocation}`;
		case "pending":
			return `${lead}. This week's unusual species aren't worked out yet.${needsLocation}`;
		case "ready":
			return `${lead}: this week, ${data.week.rare.toLocaleString()} species.${needsLocation}`;
	}
}

// Typical lines for the loading shells, so they wrap like the real ones.
const LOCATION_SAMPLE = locationDescription({
	week: { state: "ready", week: 1, possible: 272, rare: 92 },
	modelSpecies: 11_724,
});
const RARE_SAMPLE = rareDescription({
	week: { state: "ready", week: 1, possible: 272, rare: 92 },
	locationFilter: true,
	rareMinimum: 0.85,
});
const OVERRIDES_SAMPLE = "You have 3: 2 always, 1 never.";

/** Location or the rare species check: one switch row in its own card. */
export function CheckCard({
	check,
	data,
	onCheck,
}: {
	check: SpeciesCheck;
	data: OverviewData | null;
	onCheck: (check: SpeciesCheck, on: boolean) => void;
}) {
	const location = check === "location";
	const on = data
		? location
			? data.locationFilter
			: data.rareSpeciesCheck
		: null;
	const description = data
		? location
			? locationDescription(data)
			: rareDescription(data)
		: null;
	return (
		<Card
			as="section"
			aria-busy={on === null}
			aria-label={CHECK_TITLES[check]}
			className="shrink-0 p-0"
		>
			<ul className="m-0 p-0">
				<CheckRow
					check={check}
					description={description}
					sample={location ? LOCATION_SAMPLE : RARE_SAMPLE}
					on={on}
					onChange={(next) => onCheck(check, next)}
				/>
			</ul>
		</Card>
	);
}

function CheckRow({
	check,
	description,
	sample,
	on,
	onChange,
}: {
	check: SpeciesCheck;
	description: string | null;
	sample: string;
	on: boolean | null;
	onChange: (on: boolean) => void;
}) {
	const labelId = useId();
	return (
		<li className={SWITCH_ROW_CLASS} data-check={check}>
			<div className="min-w-0 flex-1">
				<div id={labelId} className="font-semibold">
					{CHECK_TITLES[check]}
				</div>
				{description === null ? (
					<ShellText
						className={STEP_DESCRIPTION_CLASS}
						barClassName="w-full"
						strut={sample}
					/>
				) : (
					<p className={STEP_DESCRIPTION_CLASS}>{description}</p>
				)}
			</div>
			{on === null ? (
				<ShellSized className="rounded-md">
					<OnOffSwitch on />
				</ShellSized>
			) : (
				<OnOffSwitch labelId={labelId} on={on} onChange={onChange} />
			)}
		</li>
	);
}

/** The per-species overrides: what they do, how many, and the list tools. */
export function OverridesCard({
	summary,
	onImport,
	onExport,
	onReset,
}: {
	summary: string | null;
	onImport: (text: string) => void;
	onExport: () => void;
	onReset: () => void;
}) {
	const titleId = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const loading = summary === null;
	return (
		<Card
			as="section"
			aria-busy={loading}
			aria-labelledby={titleId}
			className="shrink-0"
		>
			<SectionHeading
				title="Species overrides"
				titleId={titleId}
				description={
					loading ? (
						<ShellText
							className={STEP_DESCRIPTION_CLASS}
							barClassName="w-72 max-w-full"
							strut={`${OVERRIDES_LEAD} ${OVERRIDES_SAMPLE}`}
						/>
					) : (
						<p className={STEP_DESCRIPTION_CLASS}>
							{OVERRIDES_LEAD} {summary}
						</p>
					)
				}
				action={
					<div className="flex flex-wrap items-center justify-end gap-page">
						<input
							ref={inputRef}
							className="sr-only"
							aria-label="Import lists file"
							tabIndex={-1}
							type="file"
							accept=".txt,.json,text/plain,application/json"
							onChange={async (event) => {
								const file = event.target.files?.[0];
								if (file) onImport(await file.text());
								event.target.value = "";
							}}
						/>
						<div className={cn(JOINED_CONTROL_CLASS, LIST_TOOLS_CLASS)}>
							<ListTool
								icon={Upload}
								label="Import"
								disabled={loading}
								onClick={() => inputRef.current?.click()}
							/>
							<ListTool
								icon={Download}
								label="Export"
								disabled={loading}
								onClick={onExport}
							/>
							<ListTool
								icon={RotateCcw}
								label="Reset"
								ariaLabel="Reset everything"
								disabled={loading}
								onClick={onReset}
							/>
						</div>
					</div>
				}
			/>
		</Card>
	);
}

const OVERRIDES_LEAD =
	"Always or Never for one species beats every check above.";
const LIST_TOOLS_CLASS = "h-8.5 pointer-coarse:h-9 text-sm";
const LIST_TOOL_CLASS =
	"flex items-center gap-2 px-3 font-medium hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50 [&+&]:border-input [&+&]:border-l";

function ListTool({
	icon: Icon,
	label,
	ariaLabel,
	disabled,
	onClick,
}: {
	icon: LucideIcon;
	label: string;
	ariaLabel?: string;
	disabled: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			aria-label={ariaLabel ?? `${label} lists`}
			className={LIST_TOOL_CLASS}
			disabled={disabled}
			onClick={onClick}
		>
			<Icon className="size-4 shrink-0" aria-hidden="true" />
			{label}
		</button>
	);
}
