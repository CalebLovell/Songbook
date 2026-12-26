import { useMutation } from "@tanstack/react-query";
import {
	Check,
	ChevronDown,
	CircleAlert,
	ListFilter,
	type LucideIcon,
	Power,
	PowerOff,
	RotateCcw,
	SlidersHorizontal,
	Trash2,
	X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CardHeader } from "~/components/card-header.tsx";
import { EmptyNote } from "~/components/empty-state.tsx";
import { PageHeaderCard } from "~/components/page-header-card.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { ConfirmDialog } from "~/components/ui/confirm-dialog.tsx";
import { IconSelect } from "~/components/ui/icon-select.tsx";
import { Kicker } from "~/components/ui/kicker.tsx";
import { PageWrap } from "~/components/ui/page-wrap.tsx";
import { DebouncedSearchInput } from "~/components/ui/search-input.tsx";
import { SelectionBar } from "~/components/ui/selection-bar.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group.tsx";
import { EMPTY } from "~/lib/empty-messages.ts";
import { illustrationUrlFor } from "~/lib/illustrations.ts";
import { PAGE_HEADERS } from "~/lib/page-headers.ts";
import {
	enabledGroupsWith,
	type SpeciesFilterPageData,
	type SpeciesFilterSaveInput,
	type SpeciesGroupState,
	type SpeciesShowFilter,
	type SpeciesStatus,
	speciesFilterInputWithStatus,
	speciesFilterResetInput,
	speciesMatchesShow,
	speciesOutcome,
	speciesStatusFor,
	type UnresolvedEntry,
	unresolvedEntriesLeft,
} from "~/lib/species-filter-data.ts";
import {
	nextSpeciesFilterSort,
	type SpeciesFilterTab,
	type SpeciesFilterWorkspaceSearch,
} from "~/lib/species-filter-workspace.ts";
import { speciesFuse } from "~/lib/species-fuse.ts";
import { useAnnounceChange } from "~/lib/use-announce-change.ts";
import { errorMessage } from "~/lib/utils.ts";
import { FiltersInfo, UnmatchedEntriesInfo } from "./species-filter-info.tsx";
import { LocationInsights, RareInsights } from "./species-filter-insights.tsx";
import {
	CHECK_TITLES,
	CheckCard,
	ListTools,
	type SpeciesCheck,
} from "./species-filter-overview.tsx";
import {
	outcomePresentation,
	SPECIES_FILTER_PAGE_SIZE,
	SpeciesFilterSortMenu,
	SpeciesFilterTable,
	type SpeciesFilterViewRow,
	sortSpeciesFilterRows,
} from "./species-filter-table.tsx";
import {
	type GroupPicture,
	SpeciesGroupsCard,
} from "./species-groups-card.tsx";

const TOOLBAR_CLASS =
	"flex @min-[38rem]:flex-row flex-col @min-[38rem]:items-center @min-[38rem]:justify-between gap-page";
// Search takes the row; sort and Show wrap under it on a phone.
const SEARCH_ROW_CLASS =
	"flex min-w-0 shrink-0 flex-wrap items-center gap-page [&>:first-child]:flex-[1_1_14rem]";

// Full names, and the short ones a phone shows so all four fit on one line.
const TAB_LABELS: Record<SpeciesFilterTab, [string, string]> = {
	groups: ["Groups", "Groups"],
	location: ["Location", "Location"],
	rare: ["Rare", "Rare"],
	exceptions: ["Exceptions", "Exceptions"],
};

const SHOW_OPTIONS: { value: SpeciesShowFilter; label: string }[] = [
	{ value: "saved", label: "Saved this week" },
	{ value: "all", label: "All species" },
	{ value: "not-saved", label: "Not saved" },
	{ value: "rare", label: "Rare here" },
	{ value: "exceptions", label: "Exceptions" },
];
const TABLE_CARD_CLASS =
	"@container flex min-h-80 flex-col overflow-hidden [--card-edge:min(var(--page-gap),0.75rem)]";

const SKELETON_PAGE_COUNT = 130;

type PageAdapters = {
	search: SpeciesFilterWorkspaceSearch;
	onSearchChange: (search: SpeciesFilterWorkspaceSearch) => void;
	onSave?: (input: SpeciesFilterSaveInput) => Promise<{ revision: string }>;
	onCommitted?: () => void | Promise<void>;
};

type ProposedDialog =
	| {
			kind: "status";
			input: SpeciesFilterSaveInput;
			label: string;
			count: number;
			onlyThese: boolean;
	  }
	| {
			kind: "group";
			input: SpeciesFilterSaveInput;
			label: string;
			species: number;
			on: boolean;
	  }
	| {
			kind: "check";
			input: SpeciesFilterSaveInput;
			check: SpeciesCheck;
			on: boolean;
			rareMinimum: number;
	  }
	| { kind: "import"; input: SpeciesFilterSaveInput }
	| {
			kind: "remove-unresolved";
			input: SpeciesFilterSaveInput;
			raw: string;
	  }
	| { kind: "reset"; input: SpeciesFilterSaveInput };

type CommitMessages = {
	success: string;
	failure: string;
	destructive?: boolean;
	/** Turning something off: a red confirm button without the warning sign. */
	turnsOff?: boolean;
};

export function dialogContent(dialog: ProposedDialog): {
	title: string;
	description: string;
	confirmIcon: LucideIcon;
	confirmLabel: string;
	clearSelection: boolean;
	messages: CommitMessages;
} {
	switch (dialog.kind) {
		case "status":
			return {
				title: dialog.onlyThese
					? `Save only ${dialog.count === 1 ? "this species" : `these ${dialog.count} species`}?`
					: `Set ${dialog.count} species to ${dialog.label}?`,
				description: dialog.onlyThese
					? "The station stops saving every other species, except ones set to Only these or Always detect. Back to Automatic undoes it."
					: "The selected species will use this status immediately.",
				confirmIcon: Check,
				confirmLabel: `Apply ${dialog.label}`,
				clearSelection: true,
				messages: {
					success: `Set ${dialog.count} species to ${dialog.label}.`,
					failure: "Species statuses could not be saved.",
				},
			};
		case "group":
			return dialog.on
				? {
						title: `Turn on ${dialog.label}?`,
						description: `Detections of its ${dialog.species.toLocaleString()} species are kept from now on, except species with their own status.`,
						confirmIcon: Power,
						confirmLabel: "Turn on",
						clearSelection: false,
						messages: {
							success: `Turned on ${dialog.label}.`,
							failure: "The species group could not be changed.",
						},
					}
				: {
						title: `Turn off ${dialog.label}?`,
						description: `Detections of its ${dialog.species.toLocaleString()} species are ignored from now on, except species with their own status.`,
						confirmIcon: PowerOff,
						confirmLabel: "Turn off",
						clearSelection: false,
						messages: {
							success: `Turned off ${dialog.label}.`,
							failure: "The species group could not be changed.",
							turnsOff: true,
						},
					};
		case "check":
			return checkDialogContent(dialog);
		case "import":
			return {
				title: "Import these species lists?",
				description:
					"The imported statuses will replace the current lists immediately.",
				confirmIcon: Check,
				confirmLabel: "Import lists",
				clearSelection: true,
				messages: {
					success: "Imported the species lists.",
					failure: "Species lists could not be imported.",
				},
			};
		case "remove-unresolved":
			return {
				title: "Remove this unmatched entry?",
				description: `${dialog.raw} will be removed from its species list immediately.`,
				confirmIcon: Trash2,
				confirmLabel: "Remove entry",
				clearSelection: false,
				messages: {
					success: `Removed ${dialog.raw}.`,
					failure: "The unmatched entry could not be removed.",
					destructive: true,
				},
			};
		case "reset":
			return {
				title: "Reset all filters?",
				description:
					"This immediately clears every exception, returns the species groups to their defaults, and turns Location and Rare species back on. This action cannot be undone.",
				confirmIcon: RotateCcw,
				confirmLabel: "Reset all filters",
				clearSelection: true,
				messages: {
					success: "Reset the filters.",
					failure: "The filters could not be reset.",
					destructive: true,
				},
			};
	}
}

function checkDialogContent(
	dialog: Extract<ProposedDialog, { kind: "check" }>,
): ReturnType<typeof dialogContent> {
	const title = CHECK_TITLES[dialog.check];
	const percent = `${Math.round(dialog.rareMinimum * 100)}%`;
	const descriptions: Record<SpeciesCheck, [on: string, off: string]> = {
		location: [
			"From now on only species found near the station this week are kept, except species set to Always.",
			"From now on species from anywhere in the world are kept, with many more false alarms.",
		],
		rare: [
			`From now on a species that's unusual here this week is kept only at ${percent} or more, except species set to Always.`,
			"From now on a species that's unusual here this week is kept at the usual score.",
		],
	};
	const [onText, offText] = descriptions[dialog.check];
	return {
		title: `Turn ${dialog.on ? "on" : "off"} ${title}?`,
		description: dialog.on ? onText : offText,
		confirmIcon: dialog.on ? Power : PowerOff,
		confirmLabel: dialog.on ? "Turn on" : "Turn off",
		clearSelection: false,
		messages: {
			success: `Turned ${dialog.on ? "on" : "off"} ${title}.`,
			failure: `${title} could not be changed.`,
			turnsOff: !dialog.on,
		},
	};
}

const BULK_STATUS_ACTIONS: Array<{
	status: SpeciesStatus;
	label: string;
	className: string;
}> = [
	{
		status: "automatic",
		label: "Automatic",
		className: "text-muted-foreground hover:bg-muted",
	},
	{
		status: "custom",
		label: "Only these",
		className:
			"text-moss hover:bg-[color-mix(in_oklab,var(--sage)_35%,var(--paper-raised))]",
	},
	{
		status: "always",
		label: "Always detect",
		className:
			"text-bark hover:bg-[color-mix(in_oklab,var(--sand)_30%,var(--paper-raised))]",
	},
	{
		status: "never",
		label: "Never detect",
		className:
			"text-destructive hover:bg-[color-mix(in_oklab,var(--clay)_15%,var(--paper-raised))]",
	},
];

export function SpeciesSelectionBar({
	count,
	onClear,
	onStatus,
}: {
	count: number;
	onClear: () => void;
	onStatus: (status: SpeciesStatus) => void;
}) {
	return (
		<SelectionBar
			label="Set selected species status"
			count={count}
			onClear={onClear}
			className="min-w-0"
		>
			{BULK_STATUS_ACTIONS.map((action) => (
				<button
					key={action.status}
					type="button"
					aria-label={`Set selected species to ${action.label}`}
					onClick={() => onStatus(action.status)}
					className={`flex @max-[50rem]:hidden items-center justify-center whitespace-nowrap border-input border-l px-3 ${action.className}`}
				>
					{action.label}
				</button>
			))}
			<span className="relative flex @min-[50rem]:hidden min-w-0 border-input border-l">
				<select
					aria-label="Status for selected species"
					value=""
					onChange={(event) => onStatus(event.target.value as SpeciesStatus)}
					className="w-full min-w-0 cursor-pointer appearance-none bg-transparent pr-7 pl-2 pointer-coarse:text-base text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none"
				>
					<option value="" disabled hidden>
						Status
					</option>
					{BULK_STATUS_ACTIONS.map((action) => (
						<option key={action.status} value={action.status}>
							{action.label}
						</option>
					))}
				</select>
				<ChevronDown
					aria-hidden="true"
					className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground"
				/>
			</span>
		</SelectionBar>
	);
}

function setFrom(
	data: SpeciesFilterPageData | undefined,
	key: "custom" | "excluded" | "whitelisted",
) {
	return new Set(
		(data?.rows ?? NO_ROWS)
			.filter((row) =>
				key === "custom" ? speciesStatusFor(row) === "custom" : row[key],
			)
			.map((row) => row.sciName),
	);
}

const NO_ROWS: SpeciesFilterPageData["rows"] = [];

const NO_GROUPS: SpeciesGroupState[] = [];

const NO_UNRESOLVED: SpeciesFilterPageData["unresolved"] = {
	custom: [],
	excluded: [],
	whitelisted: [],
};

function listsFrom(data: SpeciesFilterPageData | undefined) {
	return {
		locationFilter: data?.locationFilter ?? true,
		rareSpeciesCheck: data?.rareSpeciesCheck ?? true,
		revision: data?.revision ?? "",
		custom: setFrom(data, "custom"),
		excluded: setFrom(data, "excluded"),
		whitelisted: setFrom(data, "whitelisted"),
		removedUnresolved: [] as UnresolvedEntry[],
		groups: new Set(
			(data?.groups ?? NO_GROUPS)
				.filter((group) => group.enabled)
				.map((group) => group.key),
		),
	};
}

// A save that names its groups sets exactly those; null means each default.
function groupsAfter(
	current: Set<string>,
	input: SpeciesFilterSaveInput,
	definitions: readonly SpeciesGroupState[],
) {
	if (input.groups === undefined) return current;
	if (input.groups === null) {
		return new Set(
			definitions.filter((group) => group.default).map((group) => group.key),
		);
	}
	return new Set(input.groups);
}

export function SpeciesFilterPage({
	initialData,
	search,
	onSearchChange,
	onSave,
	onCommitted,
}: { initialData: SpeciesFilterPageData | undefined } & PageAdapters) {
	const loading = !initialData;
	const [lists, setLists] = useState(() => listsFrom(initialData));
	const [selected, setSelected] = useState(new Set<string>());
	const [dialog, setDialog] = useState<ProposedDialog | null>(null);
	const [wasLoading, setWasLoading] = useState(loading);
	if (loading !== wasLoading) {
		setWasLoading(loading);
		setLists(listsFrom(initialData));
		setSelected(new Set());
		setDialog(null);
	}
	const { custom, excluded, whitelisted, revision, removedUnresolved } = lists;
	const installed = initialData?.rows ?? NO_ROWS;
	const groupDefinitions = initialData?.groups ?? NO_GROUPS;
	const groups = useMemo(
		() =>
			groupDefinitions.map((group) => ({
				...group,
				enabled: lists.groups.has(group.key),
			})),
		[groupDefinitions, lists.groups],
	);
	const commitMutation = useMutation({
		mutationFn: ({
			save,
			input,
		}: {
			save: NonNullable<typeof onSave>;
			input: SpeciesFilterSaveInput;
			messages: CommitMessages;
			clearSelection: boolean;
		}) => save(input),
		onSuccess: async (result, { input, messages, clearSelection }) => {
			setLists((current) => ({
				locationFilter: input.locationFilter ?? current.locationFilter,
				rareSpeciesCheck: input.rareSpeciesCheck ?? current.rareSpeciesCheck,
				revision: result.revision,
				custom: new Set(input.custom),
				excluded: new Set(input.excluded),
				whitelisted: new Set(input.whitelisted),
				removedUnresolved: [
					...current.removedUnresolved,
					...input.removeUnresolved,
				],
				groups: groupsAfter(current.groups, input, groupDefinitions),
			}));
			if (clearSelection) setSelected(new Set());
			setDialog(null);
			await onCommitted?.();
			toast.success(messages.success);
		},
		onError: (error, { messages }) => {
			toast.error(errorMessage(error, messages.failure));
			setDialog(null);
		},
	});
	const proposed = dialog ? dialogContent(dialog) : null;

	const { locationFilter, rareSpeciesCheck } = lists;
	const rareMinimum = initialData?.rareMinimum ?? 0.85;
	const weekState = initialData?.week.state ?? "unknown";
	const viewRows = useMemo<SpeciesFilterViewRow[]>(() => {
		const labels = new Map(
			groupDefinitions.map((group) => [group.key, group.label]),
		);
		const context = {
			groupsOff: new Set(
				groupDefinitions
					.filter((group) => !lists.groups.has(group.key))
					.map((group) => group.key),
			),
			locationFilter,
			rareSpeciesCheck,
			rareMinimum,
			weekState,
		};
		const customMode = custom.size > 0;
		return installed.map((row) => {
			const membership = {
				custom: custom.has(row.sciName),
				excluded: excluded.has(row.sciName),
				whitelisted: whitelisted.has(row.sciName),
			};
			const outcome = speciesOutcome(
				{ ...membership, customMode, group: row.group, week: row.week },
				context,
			);
			return {
				...row,
				...membership,
				status: speciesStatusFor(membership),
				outcome,
				thisWeek: outcomePresentation(
					outcome,
					(key) => labels.get(key) ?? null,
				),
			};
		});
	}, [
		custom,
		excluded,
		groupDefinitions,
		installed,
		lists.groups,
		locationFilter,
		rareMinimum,
		rareSpeciesCheck,
		weekState,
		whitelisted,
	]);

	// A few paintings per group, the station's most heard first.
	const groupPictures = useMemo(() => {
		const byGroup = new Map<string, GroupPicture[]>();
		const heard = [...installed].sort(
			(a, b) => b.history.detections - a.history.detections,
		);
		for (const row of heard) {
			if (!row.group) continue;
			const list = byGroup.get(row.group) ?? [];
			if (list.length >= 3) continue;
			const imageUrl = illustrationUrlFor(row.sciName);
			if (!imageUrl) continue;
			list.push({ sciName: row.sciName, comName: row.comName, imageUrl });
			byGroup.set(row.group, list);
		}
		return byGroup;
	}, [installed]);
	const shown = useMemo(
		() =>
			viewRows.filter((row) =>
				speciesMatchesShow(row.outcome, row.status, search.show, row.week),
			),
		[search.show, viewRows],
	);
	const fuse = useMemo(() => speciesFuse(shown), [shown]);
	const searched = useMemo(() => {
		if (!search.query) return shown;
		return fuse.search(search.query).map((result) => result.item);
	}, [fuse, search.query, shown]);
	const sorted = useMemo(
		() => sortSpeciesFilterRows(searched, search.sort, search.direction),
		[searched, search.sort, search.direction],
	);
	const pageCount = loading
		? SKELETON_PAGE_COUNT
		: Math.max(1, Math.ceil(sorted.length / SPECIES_FILTER_PAGE_SIZE));
	const safePage = loading ? search.page : Math.min(search.page, pageCount);
	useAnnounceChange(
		loading ? null : `${sorted.length.toLocaleString()} species`,
	);
	const pagedRows = sorted.slice(
		(safePage - 1) * SPECIES_FILTER_PAGE_SIZE,
		safePage * SPECIES_FILTER_PAGE_SIZE,
	);
	useEffect(() => {
		if (search.page !== safePage) {
			onSearchChange({ ...search, page: safePage });
		}
	}, [onSearchChange, safePage, search]);
	const unresolved = unresolvedEntriesLeft(
		initialData?.unresolved ?? NO_UNRESOLVED,
		removedUnresolved,
	);

	function currentSaveInput(): SpeciesFilterSaveInput {
		return {
			revision,
			custom: [...custom],
			excluded: [...excluded],
			whitelisted: [...whitelisted],
			removeUnresolved: [],
		};
	}

	function proposeBulkStatus(status: SpeciesStatus) {
		const action = BULK_STATUS_ACTIONS.find((item) => item.status === status);
		if (!action || selected.size === 0) return;
		try {
			setDialog({
				kind: "status",
				input: speciesFilterInputWithStatus(
					currentSaveInput(),
					[...selected],
					status,
				),
				label: action.label,
				count: selected.size,
				onlyThese: status === "custom",
			});
		} catch (error) {
			toast.error(
				errorMessage(error, "Species statuses could not be changed."),
			);
		}
	}

	function proposeCheck(check: SpeciesCheck, on: boolean) {
		setDialog({
			kind: "check",
			input: {
				...currentSaveInput(),
				...(check === "location"
					? { locationFilter: on }
					: { rareSpeciesCheck: on }),
			},
			check,
			on,
			rareMinimum,
		});
	}

	function proposeGroup(group: SpeciesGroupState, on: boolean) {
		setDialog({
			kind: "group",
			input: {
				...currentSaveInput(),
				groups: enabledGroupsWith(groups, group.key, on),
			},
			label: group.label,
			species: group.species,
			on,
		});
	}

	function importLists(text: string) {
		try {
			const known = new Set(installed.map((row) => row.sciName));
			const normalizeImported = (value: unknown) => {
				if (typeof value !== "string") return null;
				const trimmed = value.trim();
				if (known.has(trimmed)) return trimmed;
				const separator = trimmed.indexOf("_");
				const scientific = separator > 0 ? trimmed.slice(0, separator) : "";
				return known.has(scientific) ? scientific : null;
			};
			const importedList = (value: unknown, current: Set<string>) =>
				new Set(
					Array.isArray(value)
						? value
								.map(normalizeImported)
								.filter((name): name is string => name !== null)
						: current,
				);
			const parsed = text.trimStart().startsWith("{")
				? (JSON.parse(text) as Record<string, unknown>)
				: { custom: text.split(/\r?\n/) };
			const imported = {
				custom: importedList(parsed.custom, custom),
				excluded: importedList(parsed.excluded, excluded),
				whitelisted: importedList(parsed.whitelisted, whitelisted),
			};
			for (const name of imported.excluded) {
				imported.custom.delete(name);
				imported.whitelisted.delete(name);
			}
			for (const name of imported.whitelisted) imported.custom.delete(name);
			setDialog({
				kind: "import",
				input: {
					revision,
					custom: [...imported.custom],
					excluded: [...imported.excluded],
					whitelisted: [...imported.whitelisted],
					removeUnresolved: [],
				},
			});
		} catch {
			toast.error("That file is not a valid species-list export.");
		}
	}

	function exportLists() {
		const blob = new Blob(
			[
				JSON.stringify(
					{
						custom: [...custom],
						excluded: [...excluded],
						whitelisted: [...whitelisted],
					},
					null,
					2,
				),
			],
			{ type: "application/json" },
		);
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = "songbook-species-lists.json";
		anchor.click();
		URL.revokeObjectURL(url);
	}

	const onExceptions = search.tab === "exceptions";

	function showSpecies(name: string) {
		setSelected(new Set());
		onSearchChange({
			...search,
			tab: "exceptions",
			show: "all",
			page: 1,
			query: name,
		});
	}

	function sortBy(sort: SpeciesFilterWorkspaceSearch["sort"]) {
		setSelected(new Set());
		onSearchChange(nextSpeciesFilterSort(search, sort));
	}

	return (
		<PageWrap className="flex h-full min-h-fit flex-col gap-page">
			<div className="@container shrink-0 space-y-page">
				<PageHeaderCard
					icon={SlidersHorizontal}
					title={PAGE_HEADERS.speciesFilter.title}
					description={PAGE_HEADERS.speciesFilter.description}
				/>

				<div data-layout="species-filter-toolbar" className={TOOLBAR_CLASS}>
					<div className="flex min-w-0 items-center gap-page">
						<SpeciesFilterTabs
							tab={search.tab}
							onTabChange={(tab) => {
								setSelected(new Set());
								onSearchChange({ ...search, tab });
							}}
						/>
						<FiltersInfo />
					</div>
					<ListTools
						lists={onExceptions}
						loading={loading}
						onImport={importLists}
						onExport={exportLists}
						onReset={() =>
							setDialog({
								kind: "reset",
								input: speciesFilterResetInput(revision),
							})
						}
					/>
				</div>
			</div>

			{search.tab === "location" || search.tab === "rare" ? (
				<CheckCard
					check={search.tab}
					on={
						loading
							? null
							: search.tab === "location"
								? locationFilter
								: rareSpeciesCheck
					}
					onCheck={proposeCheck}
				/>
			) : null}

			{search.tab === "location" ? (
				<LocationInsights
					week={initialData?.week ?? null}
					rows={viewRows}
					groups={groups}
					modelSpecies={initialData?.modelSpecies ?? null}
					onShowSpecies={showSpecies}
				/>
			) : null}

			{search.tab === "rare" ? (
				<RareInsights
					week={initialData?.week ?? null}
					rows={viewRows}
					groups={groups}
					minimum={initialData?.minimum ?? 0.7}
					rareMinimum={rareMinimum}
					onShowSpecies={showSpecies}
				/>
			) : null}

			{search.tab === "groups" ? (
				<SpeciesGroupsCard
					groups={loading ? null : groups}
					pictures={groupPictures}
					onToggle={proposeGroup}
				/>
			) : null}

			{onExceptions ? (
				<div inert={loading} className={SEARCH_ROW_CLASS}>
					<DebouncedSearchInput
						aria-label="Search installed species"
						placeholder="Search…"
						value={search.query ?? ""}
						onCommit={(value) =>
							onSearchChange({
								...search,
								page: 1,
								query: value.trim() || undefined,
							})
						}
					/>
					<SpeciesFilterSortMenu
						sort={search.sort}
						direction={search.direction}
						onSortChange={sortBy}
					/>
					<IconSelect
						icon={ListFilter}
						label="Show species"
						value={search.show}
						options={SHOW_OPTIONS}
						iconHiddenWhenNarrow
						onChange={(show) => {
							setSelected(new Set());
							onSearchChange({ ...search, page: 1, show });
						}}
					/>
				</div>
			) : null}

			{!onExceptions ? null : !loading && pagedRows.length === 0 ? (
				<Card as="section" aria-label="Installed species" className="shrink-0">
					<CardHeader title="Installed species" />
					<EmptyNote>{EMPTY.filter.speciesFilterSearch}</EmptyNote>
				</Card>
			) : (
				<Card
					as="section"
					aria-busy={loading}
					aria-label="Installed species"
					className={`${TABLE_CARD_CLASS} flex-1 pr-card-edge pb-0`}
				>
					<SpeciesFilterTable
						rows={loading ? null : pagedRows}
						page={safePage}
						pageCount={pageCount}
						selected={selected}
						sort={search.sort}
						direction={search.direction}
						onSortChange={sortBy}
						onSelectedChange={setSelected}
						onPageChange={(page) => {
							setSelected(new Set());
							onSearchChange({ ...search, page });
						}}
						actions={
							selected.size > 0 ? (
								<SpeciesSelectionBar
									count={selected.size}
									onClear={() => setSelected(new Set())}
									onStatus={proposeBulkStatus}
								/>
							) : null
						}
					/>
				</Card>
			)}

			{onExceptions && unresolved.length > 0 ? (
				<Card
					as="section"
					aria-label="Unmatched list entries"
					className="flex max-h-64 shrink-0 flex-col"
				>
					<div className="flex shrink-0 items-start gap-3">
						<CircleAlert className="mt-0.5 size-5 text-clay" />
						<div className="min-w-0 flex-1">
							<h2 className="font-semibold">Unmatched list entries</h2>
							<p className="mt-1 text-muted-foreground text-sm">
								Lines in the species lists that the installed model doesn't
								recognise. They have no effect on detection.
							</p>
						</div>
						<UnmatchedEntriesInfo />
					</div>
					<div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto">
						{unresolved.map(({ list, raw }) => (
							<div
								key={`${list}\0${raw}`}
								className="flex items-center justify-between gap-3 rounded-md border bg-card px-3 py-2"
							>
								<div>
									<Kicker as="span">{list}</Kicker>
									<code className="ml-2">{raw}</code>
								</div>
								<Button
									aria-label={`Remove ${raw}`}
									size="icon-xs"
									variant="ghost"
									onClick={() =>
										setDialog({
											kind: "remove-unresolved",
											raw,
											input: {
												...currentSaveInput(),
												removeUnresolved: [{ list, raw }],
											},
										})
									}
								>
									<X />
								</Button>
							</div>
						))}
					</div>
				</Card>
			) : null}

			{dialog && proposed ? (
				<ConfirmDialog
					title={proposed.title}
					description={proposed.description}
					confirmIcon={proposed.confirmIcon}
					confirmLabel={proposed.confirmLabel}
					destructive={proposed.messages.destructive}
					confirmTone={proposed.messages.turnsOff ? "destructive" : undefined}
					pending={commitMutation.isPending}
					onCancel={() => setDialog(null)}
					onConfirm={() => {
						if (!onSave) return;
						commitMutation.mutate({
							save: onSave,
							input: dialog.input,
							messages: proposed.messages,
							clearSelection: proposed.clearSelection,
						});
					}}
				/>
			) : null}
		</PageWrap>
	);
}

/** The four checks as a segmented control, in the order a sound passes them, kept in the URL. */
export function SpeciesFilterTabs({
	tab,
	onTabChange,
}: {
	tab: SpeciesFilterTab;
	onTabChange: (tab: SpeciesFilterTab) => void;
}) {
	return (
		<ToggleGroup
			type="single"
			variant="outline"
			aria-label="Filters view"
			className="@max-[38rem]:min-w-0 @max-[38rem]:flex-1 shrink-0"
			value={tab}
			onValueChange={(value) => {
				if (value && value !== tab) onTabChange(value as SpeciesFilterTab);
			}}
		>
			{(Object.keys(TAB_LABELS) as SpeciesFilterTab[]).map((key) => (
				<ToggleGroupItem
					key={key}
					value={key}
					aria-label={TAB_LABELS[key][0]}
					className="@max-[38rem]:flex-1 @max-[38rem]:px-2 px-3.5"
				>
					<span className="@max-[38rem]:hidden">{TAB_LABELS[key][0]}</span>
					<span aria-hidden="true" className="@min-[38rem]:hidden">
						{TAB_LABELS[key][1]}
					</span>
				</ToggleGroupItem>
			))}
		</ToggleGroup>
	);
}
