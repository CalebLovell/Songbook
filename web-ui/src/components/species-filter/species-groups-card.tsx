import { useId } from "react";

import { CardHeader } from "~/components/card-header.tsx";
import { Badge } from "~/components/ui/badge.tsx";
import { Card } from "~/components/ui/card.tsx";
import { Count } from "~/components/ui/count.tsx";
import { ShellSized, ShellText } from "~/components/ui/shell.tsx";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group.tsx";
import type { SpeciesGroupState } from "~/lib/species-filter-data.ts";
import { STATUS_PRESENTATION } from "./species-filter-table.tsx";

const TITLE = "Species groups";
const INTRO =
	"Animals and sounds other than birds, kept or ignored a group at a time. A species with its own status in the table follows that status instead.";
const COLUMNS_CLASS = "-mx-page grid @5xl:grid-cols-2";
const SECOND_COLUMN_CLASS = "@5xl:border-l";
const ROW_CLASS = "flex min-w-0 items-center gap-page border-t px-page py-2.5";
// Off is the table's Never detect red, so a switched-off group reads as off at a glance.
const OFF_CLASS =
	"data-[state=on]:bg-[color-mix(in_oklab,var(--clay)_20%,var(--paper-raised))] data-[state=on]:text-destructive";
const LABEL_LINE_CLASS = "flex min-w-0 items-center gap-page font-semibold";
const DESCRIPTION_CLASS = "m-0 @xl:truncate text-muted-foreground text-sm";
const COUNTS_CLASS =
	"hidden @xl:inline shrink-0 whitespace-nowrap text-muted-foreground text-sm";
const RECOMMENDED_CLASS = STATUS_PRESENTATION.custom.className;
const SKELETON_ROWS = 6;
const LABEL_WIDTHS = ["w-36", "w-28", "w-32", "w-20", "w-36", "w-44"];
const DESCRIPTION_WIDTHS = [
	"w-4/5",
	"w-3/5",
	"w-2/3",
	"w-1/2",
	"w-3/5",
	"w-2/3",
];

/** The first half of `items` (rounded up) for the left column, the rest for the right. */
function halves<T>(items: readonly T[]): [T[], T[]] {
	const split = Math.ceil(items.length / 2);
	return [items.slice(0, split), items.slice(split)];
}

/** One On/Off switch per group of non-bird classes. `groups` null while loading. */
export function SpeciesGroupsCard({
	groups,
	onToggle,
}: {
	groups: readonly SpeciesGroupState[] | null;
	onToggle: (group: SpeciesGroupState, on: boolean) => void;
}) {
	const titleId = useId();
	if (groups?.length === 0) return null;
	return (
		<Card
			as="section"
			aria-busy={groups === null}
			aria-labelledby={titleId}
			className="@container shrink-0 pb-0"
		>
			<CardHeader title={TITLE} titleId={titleId} />
			<p className="m-0 py-3 text-muted-foreground text-sm">{INTRO}</p>
			<div className={COLUMNS_CLASS}>
				{groups === null
					? halves(
							Array.from({ length: SKELETON_ROWS }, (_, index) => index),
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
						))
					: halves(groups).map((column, side) => (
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
					{group.recommended ? (
						<Badge variant="ghost" className={RECOMMENDED_CLASS}>
							Recommended
						</Badge>
					) : null}
				</div>
				<p className={DESCRIPTION_CLASS} title={group.description}>
					{group.description}
				</p>
			</div>
			<span className={COUNTS_CLASS}>
				<Count>{group.species.toLocaleString()}</Count> species
			</span>
			<GroupSwitch
				labelId={labelId}
				on={group.enabled}
				onChange={(on) => onToggle(group, on)}
			/>
		</li>
	);
}

function GroupSwitch({
	labelId,
	on,
	onChange,
}: {
	labelId?: string;
	on: boolean;
	onChange?: (on: boolean) => void;
}) {
	return (
		<ToggleGroup
			type="single"
			variant="outline"
			aria-labelledby={labelId}
			className="shrink-0"
			value={on ? "on" : "off"}
			onValueChange={(next) => {
				if (next && next !== (on ? "on" : "off")) onChange?.(next === "on");
			}}
		>
			<ToggleGroupItem value="on">On</ToggleGroupItem>
			<ToggleGroupItem value="off" className={OFF_CLASS}>
				Off
			</ToggleGroupItem>
		</ToggleGroup>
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
				<GroupSwitch on />
			</ShellSized>
		</li>
	);
}
