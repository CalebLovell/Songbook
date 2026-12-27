import { useMutation } from "@tanstack/react-query";
import {
	Ban,
	Check,
	type LucideIcon,
	Power,
	PowerOff,
	RotateCcw,
	SlidersHorizontal,
} from "lucide-react";
import { useMemo, useState } from "react";
import { PageHeaderCard } from "~/components/page-header-card.tsx";
import { ConfirmDialog } from "~/components/ui/confirm-dialog.tsx";
import { PageWrap } from "~/components/ui/page-wrap.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import { groupPictures } from "~/lib/group-pictures.ts";
import { PAGE_HEADERS } from "~/lib/page-headers.ts";
import {
	enabledGroupsWith,
	type SpeciesException,
	type SpeciesFilterPageData,
	type SpeciesFilterSaveInput,
	type SpeciesGroupState,
	speciesFilterResetInput,
	speciesOutcome,
	withException,
} from "~/lib/species-filter-data.ts";
import { errorMessage } from "~/lib/utils.ts";
import {
	AddExceptionDialog,
	ExceptionsCard,
	type ExceptionViewRow,
} from "./species-exceptions.tsx";
import { FiltersInfo } from "./species-filter-info.tsx";
import {
	CHECK_TITLES,
	CheckCards,
	ResetFiltersButton,
	type SpeciesCheck,
} from "./species-filter-overview.tsx";
import { SpeciesGroupsCard } from "./species-groups-card.tsx";

type PageAdapters = {
	onSave?: (input: SpeciesFilterSaveInput) => Promise<{ revision: string }>;
	onCommitted?: () => void | Promise<void>;
};

type ProposedDialog =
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
	messages: CommitMessages;
} {
	switch (dialog.kind) {
		case "group":
			return dialog.on
				? {
						title: `Keep ${dialog.label}?`,
						description: `Detections of its ${dialog.species.toLocaleString()} species are kept from now on, except species with an exception.`,
						confirmIcon: Check,
						confirmLabel: "Keep",
						messages: {
							success: `${dialog.label}: detections are kept.`,
							failure: "The species group could not be changed.",
						},
					}
				: {
						title: `Ignore ${dialog.label}?`,
						description: `Detections of its ${dialog.species.toLocaleString()} species are ignored from now on, except species with an exception.`,
						confirmIcon: Ban,
						confirmLabel: "Ignore",
						messages: {
							success: `${dialog.label}: detections are ignored.`,
							failure: "The species group could not be changed.",
							turnsOff: true,
						},
					};
		case "check":
			return checkDialogContent(dialog);
		case "reset":
			return {
				title: "Reset all filters?",
				description:
					"This immediately clears every exception, returns the species groups to their defaults, and turns Location and Rare species back on. This action cannot be undone.",
				confirmIcon: RotateCcw,
				confirmLabel: "Reset all filters",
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
		messages: {
			success: `Turned ${dialog.on ? "on" : "off"} ${title}.`,
			failure: `${title} could not be changed.`,
			turnsOff: !dialog.on,
		},
	};
}

function namesWith(
	data: SpeciesFilterPageData | undefined,
	key: "excluded" | "whitelisted",
) {
	return new Set(
		(data?.rows ?? NO_ROWS).filter((row) => row[key]).map((row) => row.sciName),
	);
}

const NO_ROWS: SpeciesFilterPageData["rows"] = [];

const NO_GROUPS: SpeciesGroupState[] = [];

function listsFrom(data: SpeciesFilterPageData | undefined) {
	return {
		locationFilter: data?.locationFilter ?? true,
		rareSpeciesCheck: data?.rareSpeciesCheck ?? true,
		revision: data?.revision ?? "",
		excluded: namesWith(data, "excluded"),
		whitelisted: namesWith(data, "whitelisted"),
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
	onSave,
	onCommitted,
}: { initialData: SpeciesFilterPageData | undefined } & PageAdapters) {
	const loading = !initialData;
	const [lists, setLists] = useState(() => listsFrom(initialData));
	const [adding, setAdding] = useState(false);
	const [dialog, setDialog] = useState<ProposedDialog | null>(null);
	const [wasLoading, setWasLoading] = useState(loading);
	if (loading !== wasLoading) {
		setWasLoading(loading);
		setLists(listsFrom(initialData));
		setDialog(null);
	}
	const { excluded, whitelisted, revision } = lists;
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
		}) => save(input),
		onSuccess: async (result, { input, messages }) => {
			setLists((current) => ({
				locationFilter: input.locationFilter ?? current.locationFilter,
				rareSpeciesCheck: input.rareSpeciesCheck ?? current.rareSpeciesCheck,
				revision: result.revision,
				excluded: new Set(input.excluded),
				whitelisted: new Set(input.whitelisted),
				groups: groupsAfter(current.groups, input, groupDefinitions),
			}));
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
	const weekState = initialData?.week ?? "unknown";
	const groupLabel = (key: string) =>
		groupDefinitions.find((group) => group.key === key)?.label ?? null;
	const viewRows = useMemo<ExceptionViewRow[]>(() => {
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
		return installed.map((row) => {
			const membership = {
				excluded: excluded.has(row.sciName),
				whitelisted: whitelisted.has(row.sciName),
			};
			return {
				...row,
				...membership,
				outcome: speciesOutcome(
					{ ...membership, group: row.group, week: row.week },
					context,
				),
			};
		});
	}, [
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

	const pictures = useMemo(() => groupPictures(installed), [installed]);

	function currentSaveInput(): SpeciesFilterSaveInput {
		return {
			revision,
			excluded: [...excluded],
			whitelisted: [...whitelisted],
		};
	}

	// One species is easily set back, so this saves without asking first.
	function setException(
		row: ExceptionViewRow,
		exception: SpeciesException | null,
	) {
		if (!onSave || commitMutation.isPending) return;
		commitMutation.mutate({
			save: onSave,
			input: withException(currentSaveInput(), row.sciName, exception),
			messages: {
				success: exception
					? `${row.comName} is ${exception} saved.`
					: `Removed the exception for ${row.comName}.`,
				failure: "The exception could not be saved.",
			},
		});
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

	return (
		<PageWrap className="space-y-page">
			<PageHeaderCard
				icon={SlidersHorizontal}
				title={PAGE_HEADERS.speciesFilter.title}
				description={PAGE_HEADERS.speciesFilter.description}
				stackAction
				action={
					<div className="flex shrink-0 items-center gap-page max-md:w-full md:self-center">
						<ResetFiltersButton
							loading={loading}
							onReset={() =>
								setDialog({
									kind: "reset",
									input: speciesFilterResetInput(revision),
								})
							}
						/>
						<FiltersInfo />
					</div>
				}
			/>

			<SpeciesGroupsCard
				groups={loading ? null : groups}
				pictures={pictures}
				onToggle={proposeGroup}
			/>

			<CheckCards
				on={
					loading ? null : { location: locationFilter, rare: rareSpeciesCheck }
				}
				onCheck={proposeCheck}
			/>

			<ExceptionsCard
				rows={loading ? null : viewRows}
				onAdd={() => setAdding(true)}
				onSet={setException}
			/>

			{adding ? (
				<AddExceptionDialog
					rows={viewRows}
					groupLabel={groupLabel}
					onSet={setException}
					onClose={() => setAdding(false)}
				/>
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
						});
					}}
				/>
			) : null}
		</PageWrap>
	);
}
