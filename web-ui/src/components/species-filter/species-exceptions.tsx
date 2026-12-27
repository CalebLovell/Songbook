import { Check, Plus, X } from "lucide-react";
import { type CSSProperties, useMemo, useRef, useState } from "react";
import { CardHeader } from "~/components/card-header.tsx";
import { EmptyNote } from "~/components/empty-state.tsx";
import { IndexDot } from "~/components/index-dot.tsx";
import { SpeciesThumbnail } from "~/components/species-row.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { MODAL_ACTIONS_CLASS } from "~/components/ui/confirm-dialog.tsx";
import { Count } from "~/components/ui/count.tsx";
import { ModalDialog } from "~/components/ui/modal-dialog.tsx";
import { SearchInput } from "~/components/ui/search-input.tsx";
import { ShellBar } from "~/components/ui/shell.tsx";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group.tsx";
import { EMPTY } from "~/lib/empty-messages.ts";
import { illustrationUrlFor } from "~/lib/illustrations.ts";
import {
	exceptionFor,
	type SpeciesException,
	type SpeciesFilterRow,
	type SpeciesOutcome,
} from "~/lib/species-filter-data.ts";
import { speciesFuse } from "~/lib/species-fuse.ts";
import { useAnnounceChange } from "~/lib/use-announce-change.ts";
import { cn } from "~/lib/utils.ts";
import { OFF_CLASS } from "./species-filter-steps.tsx";

export type ExceptionViewRow = SpeciesFilterRow & { outcome: SpeciesOutcome };

/** null clears the exception, so the filters decide again. */
export type SetException = (
	row: ExceptionViewRow,
	exception: SpeciesException | null,
) => void;

const RESULTS_SHOWN = 20;
// People are never saved, whatever their exception, so they aren't offered.
const HUMAN = "Homo sapiens";

/** Species heard here come first in a search, then those found here this week. */
function nearness(row: ExceptionViewRow): number {
	if (row.history.detections > 0) return 2;
	return row.week === "allowed" || row.week === "rare" ? 1 : 0;
}

/** What happens to a species this week, and why. */
export function outcomeText(
	outcome: SpeciesOutcome,
	groupLabel: (key: string) => string | null,
): string {
	switch (outcome.kind) {
		case "always":
			return "Always saved";
		case "never":
			return "Never saved";
		case "recorded":
			return "Saved this week";
		case "rare":
			return `Rare here this week, saved from ${Math.round(outcome.minimum * 100)}%`;
		case "away":
			return "Not saved, not found here this week";
		case "group-off":
			return `Not saved, ${groupLabel(outcome.group) ?? "its group"} ignored`;
		case "unknown":
			return "This week isn't worked out yet";
	}
}

function ExceptionToggle({
	row,
	onSet,
	className,
}: {
	row: ExceptionViewRow;
	onSet: SetException;
	className?: string;
}) {
	return (
		<ToggleGroup
			type="single"
			variant="outline"
			aria-label={`Exception for ${row.comName}`}
			className={className}
			value={exceptionFor(row) ?? ""}
			onValueChange={(next) => {
				if (next) onSet(row, next as SpeciesException);
			}}
		>
			<ToggleGroupItem value="always" className="flex-1">
				Always
			</ToggleGroupItem>
			<ToggleGroupItem value="never" className={cn("flex-1", OFF_CLASS)}>
				Never
			</ToggleGroupItem>
		</ToggleGroup>
	);
}

function RemoveButton({
	row,
	onSet,
	className,
}: {
	row: ExceptionViewRow;
	onSet: SetException;
	className?: string;
}) {
	return (
		<Button
			type="button"
			variant="outline"
			size="icon"
			icon={X}
			aria-label={`Remove the exception for ${row.comName}`}
			className={className}
			onClick={() => onSet(row, null)}
		/>
	);
}

/**
 * A search result and its exception. Narrow, the choice takes the line under
 * the name, so the name keeps the full width.
 */
function ResultRow({
	row,
	index,
	widest,
	status,
	onSet,
}: {
	row: ExceptionViewRow;
	/** Its number in the list, from 1. */
	index: number;
	widest: number;
	/** A third line: what happens to the species this week. */
	status: string;
	onSet: SetException;
}) {
	return (
		<li
			data-species={row.sciName}
			className="flex flex-wrap items-center @md:gap-x-3 gap-x-2 gap-y-2 px-page py-1.75 [&+&]:border-t"
		>
			<IndexDot index={index} widest={widest} />
			<SpeciesThumbnail
				imageUrl={illustrationUrlFor(row.sciName)}
				comName={row.comName}
				sciName={row.sciName}
			/>
			<div className="min-w-0 flex-1">
				<div className="truncate font-medium">{row.comName}</div>
				<em className="block truncate text-bark text-xs">{row.sciName}</em>
				<p className="m-0 text-muted-foreground text-xs">{status}</p>
			</div>
			<ExceptionToggle
				row={row}
				onSet={onSet}
				className="@max-md:order-last @md:w-40 w-full"
			/>
			<RemoveButton
				row={row}
				onSet={onSet}
				className={exceptionFor(row) ? undefined : "invisible"}
			/>
		</li>
	);
}

// Every row is the same height, whatever the names: they're cut off, never
// wrapped. A phone draws the choice smaller to leave them more room; only a
// very narrow screen gives it its own line. Two columns where there's room, so
// a long list stays short.
const LIST_CLASS =
	"-mx-page -mb-page m-0 list-none p-0 outline-none focus-visible:outline-none @[58rem]:grid @[58rem]:grid-flow-col @[58rem]:grid-cols-2 @[58rem]:grid-rows-[repeat(var(--rows),auto)]";
const LIST_ROW_CLASS =
	"flex min-w-0 items-center gap-1.5 px-page py-1.75 @max-[19rem]:flex-wrap @xl:gap-2";

function ExceptionRow({
	row,
	onSet,
	className,
}: {
	row: ExceptionViewRow;
	onSet: SetException;
	className?: string;
}) {
	return (
		<li data-species={row.sciName} className={cn(LIST_ROW_CLASS, className)}>
			<SpeciesThumbnail
				imageUrl={illustrationUrlFor(row.sciName)}
				comName={row.comName}
				sciName={row.sciName}
			/>
			<div className="min-w-0 flex-1">
				<div
					title={row.comName}
					className="truncate font-medium @max-xl:text-sm"
				>
					{row.comName}
				</div>
				<em title={row.sciName} className="block truncate text-bark text-xs">
					{row.sciName}
				</em>
			</div>
			<ExceptionToggle
				row={row}
				onSet={onSet}
				className="@max-[19rem]:order-last @max-[19rem]:w-full @xl:w-40 shrink-0 @max-xl:*:px-2 @max-xl:*:text-xs"
			/>
			<RemoveButton row={row} onSet={onSet} />
		</li>
	);
}

/** The species with an exception, by name, and a way to add one. */
export function ExceptionsCard({
	rows,
	onAdd,
	onSet,
}: {
	/** Every species the model knows; null while loading. */
	rows: readonly ExceptionViewRow[] | null;
	onAdd: () => void;
	onSet: SetException;
}) {
	const list = useRef<HTMLUListElement>(null);
	const add = useRef<HTMLButtonElement>(null);
	const set = (rows ?? [])
		.filter((row) => exceptionFor(row) !== null)
		.sort((a, b) => a.comName.localeCompare(b.comName));
	const half = Math.ceil(set.length / 2);
	return (
		<Card
			as="section"
			aria-busy={rows === null}
			aria-label="Exceptions"
			// How many there are isn't known yet, so it waits as all that's left of
			// the page.
			className={cn(
				"@container",
				rows === null ? "flex min-h-48 flex-1 flex-col" : "shrink-0",
			)}
		>
			<CardHeader title="Exceptions">
				{set.length > 0 ? <Count>{set.length}</Count> : null}
				<Button
					ref={add}
					type="button"
					variant="outline"
					size="sm"
					icon={Plus}
					inert={rows === null}
					className="ml-auto"
					onClick={onAdd}
				>
					Add a species
				</Button>
			</CardHeader>
			{rows === null ? (
				<ShellBar className="mt-page flex-1 rounded-md" />
			) : set.length === 0 ? (
				<EmptyNote>{EMPTY.station.exceptions}</EmptyNote>
			) : (
				<ul
					ref={list}
					tabIndex={-1}
					aria-label="Exceptions"
					className={LIST_CLASS}
					style={{ "--rows": half } as CSSProperties}
				>
					{set.map((row, position) => (
						<ExceptionRow
							key={row.sciName}
							row={row}
							className={cn(
								position > 0 && "border-t",
								position === half && "@[58rem]:border-t-0",
								position < half && "@[58rem]:border-r",
							)}
							onSet={(target, exception) => {
								// The row is about to go, and its button with it; the last
								// takes the list too.
								if (exception === null) {
									(set.length > 1 ? list : add).current?.focus();
								}
								onSet(target, exception);
							}}
						/>
					))}
					{/* An odd list's right column is one row short: an empty row closes it off. */}
					{set.length > 1 && set.length % 2 === 1 ? (
						<li aria-hidden="true" className="@[58rem]:block hidden border-t" />
					) : null}
				</ul>
			)}
		</Card>
	);
}

function DoneButton({ onClose }: { onClose: () => void }) {
	return (
		<div className={MODAL_ACTIONS_CLASS}>
			<Button
				type="button"
				variant="outline"
				size="lg"
				icon={Check}
				onClick={onClose}
			>
				Done
			</Button>
		</div>
	);
}

/** Search every species; Always or Never saves at once and the dialog stays for the next. */
export function AddExceptionDialog({
	rows,
	groupLabel,
	onSet,
	onClose,
}: {
	rows: readonly ExceptionViewRow[];
	groupLabel: (key: string) => string | null;
	onSet: SetException;
	onClose: () => void;
}) {
	const [query, setQuery] = useState("");
	const search = query.trim();
	const fuse = useMemo(
		() => speciesFuse(rows.filter((row) => row.sciName !== HUMAN)),
		[rows],
	);
	const found = useMemo(
		() =>
			search
				? fuse
						.search(search)
						.map((result) => result.item)
						.sort((a, b) => nearness(b) - nearness(a))
				: [],
		[fuse, search],
	);
	useAnnounceChange(search ? `${found.length} species` : null);
	return (
		<ModalDialog title="Add a species" className="max-w-xl" onClose={onClose}>
			<SearchInput
				aria-label="Search every species"
				placeholder="Search…"
				className="flex-none"
				value={query}
				onChange={(event) => setQuery(event.target.value)}
				onClear={() => setQuery("")}
			/>
			{/* A fixed height, so the search box stays put as the results change. */}
			<div className="@container -mx-page h-[min(24rem,45vh)] overflow-y-auto border-y">
				{found.length > 0 ? (
					<ul className="m-0 list-none p-0">
						{found.slice(0, RESULTS_SHOWN).map((row, position) => (
							<ResultRow
								key={row.sciName}
								row={row}
								index={position + 1}
								widest={RESULTS_SHOWN}
								status={outcomeText(row.outcome, groupLabel)}
								onSet={onSet}
							/>
						))}
					</ul>
				) : (
					<p className="m-0 p-page text-muted-foreground text-sm">
						{search
							? EMPTY.filter.speciesFilterSearch
							: "Every species the station can recognize, by common or scientific name."}
					</p>
				)}
				{found.length > RESULTS_SHOWN ? (
					<p className="m-0 border-t p-page text-muted-foreground text-sm">
						{(found.length - RESULTS_SHOWN).toLocaleString()} more match.
					</p>
				) : null}
			</div>
			<DoneButton onClose={onClose} />
		</ModalDialog>
	);
}
