import { useId } from "react";

import { Card } from "~/components/ui/card.tsx";
import { Count } from "~/components/ui/count.tsx";
import { ShellSized, ShellText } from "~/components/ui/shell.tsx";
import type { SpeciesGroupState } from "~/lib/species-filter-data.ts";
import {
	OnOffSwitch,
	STEP_DESCRIPTION_CLASS,
	StepHeading,
} from "./species-filter-steps.tsx";

const TITLE = "Species groups";
const INTRO = "What kinds of sound to keep, a group at a time.";
// The group that spans both columns, above the rest.
const LEAD_GROUP = "birds";
const LEAD_CLASS = "-mx-page mt-3";
const COLUMNS_CLASS = "-mx-page grid @5xl:grid-cols-2";
const SECOND_COLUMN_CLASS = "@5xl:border-l";
const ROW_CLASS = "flex min-w-0 items-center gap-page border-t px-page py-2.5";
const LABEL_LINE_CLASS = "flex min-w-0 items-center gap-page font-semibold";
const DESCRIPTION_CLASS = "m-0 @xl:truncate text-muted-foreground text-sm";
const COUNTS_CLASS =
	"hidden @xl:inline shrink-0 whitespace-nowrap text-muted-foreground text-sm";
const SKELETON_ROWS = 7;
const LABEL_WIDTHS = ["w-36", "w-28", "w-32", "w-20", "w-36", "w-44"];
const DESCRIPTION_WIDTHS = [
	"w-4/5",
	"w-3/5",
	"w-2/3",
	"w-1/2",
	"w-3/5",
	"w-2/3",
];

/** The first half of `items` (rounded down) for the left column, the rest for the right. */
function halves<T>(items: readonly T[]): [T[], T[]] {
	const split = Math.floor(items.length / 2);
	return [items.slice(0, split), items.slice(split)];
}

/**
 * Check 3: one On/Off switch per group. Birds spans both columns; the rest
 * fill the left column first, then the right. `groups` null while loading.
 */
export function SpeciesGroupsCard({
	groups,
	onToggle,
}: {
	groups: readonly SpeciesGroupState[] | null;
	onToggle: (group: SpeciesGroupState, on: boolean) => void;
}) {
	const titleId = useId();
	if (groups?.length === 0) return null;
	const lead = groups?.find((group) => group.key === LEAD_GROUP);
	const rest = groups?.filter((group) => group !== lead) ?? null;
	return (
		<Card
			as="section"
			aria-busy={groups === null}
			aria-labelledby={titleId}
			className="@container shrink-0 pb-0"
		>
			<StepHeading
				step={3}
				title={TITLE}
				titleId={titleId}
				description={<p className={STEP_DESCRIPTION_CLASS}>{INTRO}</p>}
			/>
			{groups === null ? (
				<>
					<ul className={LEAD_CLASS}>
						<SkeletonRow index={0} />
					</ul>
					<div className={COLUMNS_CLASS}>
						{halves(
							Array.from({ length: SKELETON_ROWS }, (_, index) => index + 1),
						).map((column, side) => (
							<ul
								// biome-ignore lint/suspicious/noArrayIndexKey: two fixed columns
								key={side}
								className={side ? SECOND_COLUMN_CLASS : undefined}
							>
								{column.map((index) => (
									<SkeletonRow key={index} index={index} />
								))}
							</ul>
						))}
					</div>
				</>
			) : (
				<>
					{lead ? (
						<ul className={LEAD_CLASS}>
							<GroupRow group={lead} onToggle={onToggle} />
						</ul>
					) : null}
					<div className={lead ? COLUMNS_CLASS : `${COLUMNS_CLASS} mt-3`}>
						{halves(rest ?? []).map((column, side) => (
							<ul
								// biome-ignore lint/suspicious/noArrayIndexKey: two fixed columns
								key={side}
								className={side ? SECOND_COLUMN_CLASS : undefined}
							>
								{column.map((group) => (
									<GroupRow key={group.key} group={group} onToggle={onToggle} />
								))}
							</ul>
						))}
					</div>
				</>
			)}
		</Card>
	);
}

function GroupRow({
	group,
	onToggle,
}: {
	group: SpeciesGroupState;
	onToggle: (group: SpeciesGroupState, on: boolean) => void;
}) {
	const labelId = useId();
	return (
		<li className={ROW_CLASS} data-group={group.key}>
			<div className="min-w-0 flex-1">
				<div className={LABEL_LINE_CLASS}>
					<span id={labelId} className="truncate">
						{group.label}
					</span>
				</div>
				<p className={DESCRIPTION_CLASS} title={group.description}>
					{group.description}
				</p>
			</div>
			<span className={COUNTS_CLASS}>
				<Count>{group.species.toLocaleString()}</Count> species
			</span>
			<OnOffSwitch
				labelId={labelId}
				on={group.enabled}
				onChange={(on) => onToggle(group, on)}
			/>
		</li>
	);
}

function SkeletonRow({ index }: { index: number }) {
	return (
		<li aria-hidden="true" className={ROW_CLASS}>
			<div className="min-w-0 flex-1">
				<ShellText
					className="font-semibold"
					barClassName={LABEL_WIDTHS[index % LABEL_WIDTHS.length]}
				/>
				<ShellText
					className="text-sm"
					barClassName={DESCRIPTION_WIDTHS[index % DESCRIPTION_WIDTHS.length]}
				/>
			</div>
			<ShellSized className="rounded-md">
				<OnOffSwitch on />
			</ShellSized>
		</li>
	);
}
