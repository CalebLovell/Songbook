import { ArrowRight, Download, RotateCcw, Upload } from "lucide-react";
import { useId, useRef } from "react";

import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { ShellSized, ShellText } from "~/components/ui/shell.tsx";
import type {
	SpeciesFilterWeek,
	SpeciesGroupState,
} from "~/lib/species-filter-data.ts";
import {
	OnOffSwitch,
	STEP_DESCRIPTION_CLASS,
	StepHeading,
} from "./species-filter-steps.tsx";
import { SpeciesGroupsCard } from "./species-groups-card.tsx";

export const OVERVIEW_INTRO =
	"Every sound passes four checks in order before it's saved. Each one can only remove; overrides, the last, can bring any species back.";

export type SpeciesCheck = "location" | "rare";

export const CHECK_TITLES: Record<SpeciesCheck, string> = {
	location: "Location",
	rare: "Rare species check",
};

/** What the Overview shows; null while the page loads. */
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

export function SpeciesFilterOverview({
	data,
	onCheck,
	onGroup,
	onImport,
	onExport,
	onReset,
	onEditOverrides,
}: {
	data: OverviewData | null;
	onCheck: (check: SpeciesCheck, on: boolean) => void;
	onGroup: (group: SpeciesGroupState, on: boolean) => void;
	onImport: (text: string) => void;
	onExport: () => void;
	onReset: () => void;
	onEditOverrides: () => void;
}) {
	return (
		<div className="flex flex-col gap-page">
			<p className="m-0 text-muted-foreground text-sm">{OVERVIEW_INTRO}</p>
			<CheckCard
				step={1}
				check="location"
				description={data ? locationDescription(data) : null}
				sample={LOCATION_SAMPLE}
				on={data?.locationFilter ?? null}
				onChange={(on) => onCheck("location", on)}
			/>
			<CheckCard
				step={2}
				check="rare"
				description={data ? rareDescription(data) : null}
				sample={RARE_SAMPLE}
				on={data?.rareSpeciesCheck ?? null}
				onChange={(on) => onCheck("rare", on)}
			/>
			<SpeciesGroupsCard groups={data?.groups ?? null} onToggle={onGroup} />
			<OverridesCard
				summary={data?.overrides ?? null}
				onImport={onImport}
				onExport={onExport}
				onReset={onReset}
				onEditOverrides={onEditOverrides}
			/>
		</div>
	);
}

/** Checks 1 and 2: a recommended check that's either on or off. */
function CheckCard({
	step,
	check,
	description,
	sample,
	on,
	onChange,
}: {
	step: number;
	check: SpeciesCheck;
	/** null while loading. */
	description: string | null;
	sample: string;
	on: boolean | null;
	onChange: (on: boolean) => void;
}) {
	const titleId = useId();
	return (
		<Card
			as="section"
			aria-busy={on === null}
			aria-labelledby={titleId}
			data-check={check}
			className="shrink-0"
		>
			<StepHeading
				step={step}
				title={CHECK_TITLES[check]}
				titleId={titleId}
				recommended
				description={
					description === null ? (
						<ShellText
							className={STEP_DESCRIPTION_CLASS}
							barClassName="w-full"
							strut={sample}
						/>
					) : (
						<p className={STEP_DESCRIPTION_CLASS}>{description}</p>
					)
				}
				action={
					on === null ? (
						<ShellSized className="rounded-md">
							<OnOffSwitch on />
						</ShellSized>
					) : (
						<OnOffSwitch labelId={titleId} on={on} onChange={onChange} />
					)
				}
			/>
		</Card>
	);
}

/** Check 4: the per-species overrides, with the list tools and a way to the table. */
function OverridesCard({
	summary,
	onImport,
	onExport,
	onReset,
	onEditOverrides,
}: {
	summary: string | null;
	onImport: (text: string) => void;
	onExport: () => void;
	onReset: () => void;
	onEditOverrides: () => void;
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
			<StepHeading
				step={4}
				title="Species overrides"
				titleId={titleId}
				description={
					<>
						<p className={STEP_DESCRIPTION_CLASS}>
							Always or Never for single species, which beat every check above.
						</p>
						{loading ? (
							<ShellText
								className={STEP_DESCRIPTION_CLASS}
								barClassName="w-56 max-w-full"
								strut={OVERRIDES_SAMPLE}
							/>
						) : (
							<p className={STEP_DESCRIPTION_CLASS}>{summary}</p>
						)}
					</>
				}
			/>
			<div className="mt-page flex flex-wrap items-center justify-end gap-page">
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
				<Button
					size="default"
					variant="outline"
					icon={Upload}
					disabled={loading}
					onClick={() => inputRef.current?.click()}
				>
					Import
				</Button>
				<Button
					size="default"
					variant="outline"
					icon={Download}
					disabled={loading}
					onClick={onExport}
				>
					Export
				</Button>
				<Button
					size="default"
					variant="outline"
					icon={RotateCcw}
					disabled={loading}
					onClick={onReset}
				>
					Reset everything
				</Button>
				<Button
					size="default"
					icon={ArrowRight}
					iconPosition="end"
					onClick={onEditOverrides}
				>
					Edit overrides
				</Button>
			</div>
		</Card>
	);
}
