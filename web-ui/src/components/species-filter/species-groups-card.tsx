import {
	Bird,
	Bug,
	Dog,
	Droplets,
	Fish,
	type LucideIcon,
	PawPrint,
	Siren,
	Squirrel,
	Turtle,
} from "lucide-react";
import { useId } from "react";

import { SpeciesImage } from "~/components/species-image.tsx";
import { Card } from "~/components/ui/card.tsx";
import { Count } from "~/components/ui/count.tsx";
import { ShellSized, ShellText } from "~/components/ui/shell.tsx";
import type { SpeciesGroupState } from "~/lib/species-filter-data.ts";
import { cn } from "~/lib/utils.ts";
import { OnOffSwitch, SWITCH_ROW_CLASS } from "./species-filter-steps.tsx";

const COLUMNS_CLASS = "grid grid-cols-1 @5xl:grid-cols-2";
const SECOND_COLUMN_CLASS = "min-w-0 @max-5xl:border-t @5xl:border-l";
const ROW_CLASS = SWITCH_ROW_CLASS;
const LABEL_LINE_CLASS = "flex min-w-0 items-center gap-page font-semibold";
const DESCRIPTION_CLASS = "m-0 truncate text-muted-foreground text-sm";
const COUNTS_CLASS =
	"hidden @xl:inline shrink-0 whitespace-nowrap text-muted-foreground text-sm";
const SKELETON_ROWS = 8;
// Paintings shown per group, overlapping in a fixed-width strip so the names
// line up whether a group has three, one or none.
const PICTURES_SHOWN = 3;
const PICTURES_CLASS = "hidden @md:flex w-24 shrink-0 items-center";
const PICTURE_CLASS =
	"flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-surface [&+&]:-ml-3";

// Groups without paintings show a plain icon in the same circle.
const GROUP_ICONS: Record<string, LucideIcon> = {
	birds: Bird,
	wild_mammals: Squirrel,
	domestic: Dog,
	human_nature: Siren,
	insects: Bug,
	frogs_toads: Droplets,
	reptiles: Turtle,
	fish: Fish,
};

export type GroupPicture = {
	sciName: string;
	comName: string;
	imageUrl: string;
};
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
 * One On/Off switch per group, in file order down the left column
 * and then the right. `groups` null while loading.
 */
export function SpeciesGroupsCard({
	groups,
	pictures,
	onToggle,
}: {
	groups: readonly SpeciesGroupState[] | null;
	/** By group key: painted species, the station's most heard first. */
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
	const shown = pictures.slice(0, PICTURES_SHOWN);
	const Icon = GROUP_ICONS[groupKey] ?? PawPrint;
	return (
		<div aria-hidden="true" className={PICTURES_CLASS}>
			{shown.length === 0 ? (
				<span className={cn(PICTURE_CLASS, "text-muted-foreground")}>
					<Icon className="size-5" strokeWidth={1.75} />
				</span>
			) : (
				shown.map((picture) => (
					<span key={picture.sciName} className={PICTURE_CLASS}>
						<SpeciesImage
							imageUrl={picture.imageUrl}
							alt=""
							title={picture.comName}
							glyphClassName="size-5"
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
				<Count>{group.species.toLocaleString()}</Count> {countUnit(group)}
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
			<div className={PICTURES_CLASS}>
				<ShellSized className="rounded-full">
					<span className={PICTURE_CLASS} />
				</ShellSized>
			</div>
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
			<ShellText className={cn(COUNTS_CLASS, "w-20")} barClassName="w-full" />
			<ShellSized className="rounded-md">
				<OnOffSwitch on />
			</ShellSized>
		</li>
	);
}
