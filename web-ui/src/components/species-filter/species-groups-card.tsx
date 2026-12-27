import { useId } from "react";

import { CardHeader } from "~/components/card-header.tsx";
import { SpeciesImage } from "~/components/species-image.tsx";
import { Card } from "~/components/ui/card.tsx";
import { Count } from "~/components/ui/count.tsx";
import { ShellSized, ShellText } from "~/components/ui/shell.tsx";
import { type GroupPicture, PICTURES_SHOWN } from "~/lib/group-pictures.ts";
import type { SpeciesGroupState } from "~/lib/species-filter-data.ts";
import { groupIcon } from "~/lib/species-icons.ts";
import { cn } from "~/lib/utils.ts";
import { OnOffSwitch, SWITCH_ROW_CLASS } from "./species-filter-steps.tsx";

const HALF_CLASS =
	"@min-[138rem]:grid @min-[138rem]:grid-flow-col @min-[138rem]:grid-cols-2 @min-[138rem]:grid-rows-2 @min-[138rem]:[&>:nth-child(3)]:border-t-0 @min-[138rem]:[&>:nth-child(n+3)]:border-l";
// Two columns only where the longest description fits its half on one line.
const COLUMNS_CLASS = "grid grid-cols-1 @[69rem]:grid-cols-2";
const SECOND_COLUMN_CLASS = "min-w-0 @max-[69rem]:border-t @[69rem]:border-l";
// On a phone the words take a line of their own, over the pictures and the switch.
const ROW_CLASS = cn(
	SWITCH_ROW_CLASS,
	"flex-wrap justify-between gap-y-1 @2xl:flex-nowrap @2xl:gap-x-3",
);
const WORDS_CLASS = "min-w-0 basis-full @2xl:flex-1 @2xl:basis-0";
const LABEL_LINE_CLASS = "flex min-w-0 items-baseline gap-2";
const DESCRIPTION_CLASS = "m-0 truncate text-muted-foreground text-sm";
const COUNTS_CLASS =
	"hidden @xl:inline shrink-0 whitespace-nowrap text-muted-foreground text-sm";
const SKELETON_ROWS = 8;
// Each animal whole and in its own slot. Beside the words the strip has a fixed
// width, so the names line up whether a group has three pictures or only its icon.
// On the dark theme a fine light edge keeps black animals off the black card.
const PICTURES_CLASS =
	"order-1 flex min-w-0 flex-1 items-center gap-2 @2xl:order-none @2xl:flex-none @2xl:gap-1";
const PICTURE_CLASS =
	"flex h-11 w-11 min-w-0 @2xl:size-10 items-center justify-center dark:[filter:drop-shadow(0_0_0.5px_white)_brightness(1.2)]";
const ICON_CLASS =
	"flex h-11 shrink-0 items-center text-muted-foreground @2xl:h-10 @2xl:w-32";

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

/**
 * One Keep/Ignore switch per group, in file order down the left column
 * and then the right. `groups` null while loading.
 */
export function SpeciesGroupsCard({
	groups,
	pictures,
	onToggle,
}: {
	groups: readonly SpeciesGroupState[] | null;
	/** By group key: a painting for each kind of animal its description names first. */
	pictures?: ReadonlyMap<string, readonly GroupPicture[]>;
	onToggle: (group: SpeciesGroupState, on: boolean) => void;
}) {
	if (groups?.length === 0) return null;
	return (
		<Card
			as="section"
			aria-busy={groups === null}
			aria-label="Species groups"
			className="@container shrink-0 p-0"
		>
			<CardHeader title="Groups" className="mx-0 mt-0" />
			<div className={COLUMNS_CLASS}>
				{groups === null
					? halves(
							Array.from({ length: SKELETON_ROWS }, (_, index) => index),
						).map((column, side) => (
							<ul
								// biome-ignore lint/suspicious/noArrayIndexKey: two fixed columns
								key={side}
								className={cn(
									"m-0 p-0",
									HALF_CLASS,
									side ? SECOND_COLUMN_CLASS : "min-w-0",
								)}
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
								className={cn(
									"m-0 p-0",
									HALF_CLASS,
									side ? SECOND_COLUMN_CLASS : "min-w-0",
								)}
							>
								{column.map((group) => (
									<GroupRow
										key={group.key}
										group={group}
										pictures={pictures?.get(group.key) ?? []}
										onToggle={onToggle}
									/>
								))}
							</ul>
						))}
			</div>
		</Card>
	);
}

/** "species" for animals; "sound" or "sounds" for the groups of sounds. */
export function countUnit(
	group: Pick<SpeciesGroupState, "unit" | "species">,
): string {
	if (group.unit === "species") return "species";
	return group.species === 1 ? "sound" : "sounds";
}

function GroupPictures({
	groupKey,
	pictures,
}: {
	groupKey: string;
	pictures: readonly GroupPicture[];
}) {
	const Icon = groupIcon(groupKey);
	return (
		<div aria-hidden="true" className={PICTURES_CLASS}>
			{pictures.length === 0 ? (
				<span className={ICON_CLASS}>
					<Icon className="size-6" strokeWidth={1.75} />
				</span>
			) : (
				pictures.map((picture) => (
					<span key={picture.sciName} className={PICTURE_CLASS}>
						<SpeciesImage
							imageUrl={picture.imageUrl}
							sciName={picture.sciName}
							alt=""
							title={picture.comName}
							glyphClassName="size-6"
							cropToPainting
						/>
					</span>
				))
			)}
		</div>
	);
}

function GroupRow({
	group,
	pictures,
	onToggle,
}: {
	group: SpeciesGroupState;
	pictures: readonly GroupPicture[];
	onToggle: (group: SpeciesGroupState, on: boolean) => void;
}) {
	const labelId = useId();
	return (
		<li className={ROW_CLASS} data-group={group.key}>
			<GroupPictures groupKey={group.key} pictures={pictures} />
			<div className={WORDS_CLASS}>
				<div className={LABEL_LINE_CLASS}>
					<span id={labelId} className="truncate font-semibold">
						{group.label}
					</span>
					<span className={COUNTS_CLASS}>
						<Count>{group.species.toLocaleString()}</Count> {countUnit(group)}
					</span>
				</div>
				<p className={DESCRIPTION_CLASS} title={group.description}>
					{group.description}
				</p>
			</div>
			<div className="@2xl:order-none order-2 shrink-0">
				<OnOffSwitch
					kind="group"
					labelId={labelId}
					on={group.enabled}
					onChange={(on) => onToggle(group, on)}
				/>
			</div>
		</li>
	);
}

function SkeletonRow({ index }: { index: number }) {
	return (
		<li aria-hidden="true" className={ROW_CLASS}>
			<div className={PICTURES_CLASS}>
				{Array.from({ length: PICTURES_SHOWN }, (_, slot) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: fixed slots
					<ShellSized key={slot} className="rounded-md">
						<span className={PICTURE_CLASS} />
					</ShellSized>
				))}
			</div>
			<div className={WORDS_CLASS}>
				<ShellText
					className="font-semibold"
					barClassName={LABEL_WIDTHS[index % LABEL_WIDTHS.length]}
				/>
				<ShellText
					className="text-sm"
					barClassName={DESCRIPTION_WIDTHS[index % DESCRIPTION_WIDTHS.length]}
				/>
			</div>
			<div className="@2xl:order-none order-2 shrink-0">
				<ShellSized className="rounded-md">
					<OnOffSwitch kind="group" on />
				</ShellSized>
			</div>
		</li>
	);
}
