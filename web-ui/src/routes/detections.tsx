import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import type { RowSelectionState } from "@tanstack/react-table";
import { AudioWaveform, FileDown, X } from "lucide-react";
import { useCallback, useDeferredValue, useState } from "react";
import { CardHeader } from "~/components/card-header.tsx";
import { DeleteDetectionsDialog } from "~/components/detections/delete-detections-dialog.tsx";
import {
	DetectionsFilters,
	DetectionsTable,
} from "~/components/detections/detections-table.tsx";
import { EmptyNote } from "~/components/empty-state.tsx";
import { PageHeaderCard } from "~/components/page-header-card.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { PageWrap } from "~/components/ui/page-wrap.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import { detectionExportUrl } from "~/lib/data-backup-format.ts";
import {
	type DetectionWorkspaceSearch,
	detectionWorkspaceSearchSchema,
	hasActiveFilters,
} from "~/lib/detection-workspace.ts";
import { deleteDetections, getDetectionsPage } from "~/lib/detections.ts";
import { EMPTY } from "~/lib/empty-messages.ts";
import { pageHead } from "~/lib/link-preview.ts";
import { plural } from "~/lib/number-format.ts";
import { PAGE_HEADERS } from "~/lib/page-headers.ts";
import { PAGE_QUERY, prefetchInBrowser } from "~/lib/query-client.ts";
import { requireUnlocked } from "~/lib/require-unlocked.ts";
import { useSkeletonMinimum } from "~/lib/use-skeleton-minimum.ts";

const detectionsQuery = (data: DetectionWorkspaceSearch) =>
	queryOptions({
		...PAGE_QUERY,
		queryKey: ["detections", data],
		queryFn: () => getDetectionsPage({ data }),
	});

export const Route = createFileRoute("/detections")({
	head: () =>
		pageHead(
			"Detections",
			"Every detection this station has logged, searchable, with recordings.",
		),
	validateSearch: detectionWorkspaceSearchSchema,
	beforeLoad: ({ context, location }) =>
		requireUnlocked(context.auth, location),
	loaderDeps: ({ search }) => search,
	loader: ({ context, deps }) => {
		prefetchInBrowser(context.queryClient, detectionsQuery(deps));
	},
	component: Detections,
});

const TABLE_CARD_CLASS =
	"flex min-h-80 flex-col overflow-hidden [--card-edge:min(var(--page-gap),0.75rem)]";

const IGNORE_SELECTION_CHANGE = () => {};
const NO_SELECTION: RowSelectionState = {};

function Detections() {
	const search = Route.useSearch();
	const shownSearch = useDeferredValue(search);
	const page = useDeferredValue(
		useSkeletonMinimum(useQuery(detectionsQuery(search)).data),
	);
	const navigate = Route.useNavigate();
	const queryClient = useQueryClient();
	const runDeletion = useServerFn(deleteDetections);
	const [rowSelection, setRowSelection] = useState(NO_SELECTION);
	const [deleteOpen, setDeleteOpen] = useState(false);
	const selectedRowIds = Object.entries(rowSelection)
		.filter(([, isSelected]) => isSelected)
		.map(([rowId]) => Number(rowId));
	const selectedCount = selectedRowIds.length;
	const isFiltered = hasActiveFilters(search);

	const deletion = useMutation({
		mutationFn: (rowIds: number[]) => runDeletion({ data: { rowIds } }),
		onSuccess: async (result) => {
			setDeleteOpen(false);
			setRowSelection(NO_SELECTION);
			const deleted = `Deleted ${result.deletedRecords} ${plural(result.deletedRecords, "detection")}.`;
			if (result.failedFiles > 0) {
				toast.warning(deleted, {
					description: `${result.failedFiles} audio ${plural(result.failedFiles, "file")} could not be removed.`,
				});
			} else {
				toast.success(deleted);
			}

			if (search.page > 1 && selectedCount === page?.rows.length) {
				navigate({
					search: { ...search, page: search.page - 1 },
					replace: true,
				});
			}

			await queryClient.invalidateQueries();
		},
		onError: () => {
			toast.error("Unable to delete the selected detections.", {
				description: "Please try again.",
			});
		},
	});
	const isDeleting = deletion.isPending;
	const confirmDeletion = () => deletion.mutate(selectedRowIds);
	const changeTableSearch = useCallback(
		(nextSearch: DetectionWorkspaceSearch) =>
			navigate({ search: nextSearch, replace: true }),
		[navigate],
	);
	const openDeleteDialog = useCallback(() => setDeleteOpen(true), []);

	return (
		<PageWrap className="flex h-full min-h-fit flex-col gap-page">
			<div className="shrink-0 space-y-page">
				<PageHeaderCard
					icon={AudioWaveform}
					title={PAGE_HEADERS.detections.title}
					description={PAGE_HEADERS.detections.description}
				/>

				<DetectionsFilters
					search={search}
					onSearchChange={(nextSearch) => {
						setRowSelection(NO_SELECTION);
						navigate({ search: nextSearch, replace: true });
					}}
					tools={
						<Button
							asChild
							variant="outline"
							size="lg"
							icon={FileDown}
							className="shrink-0"
						>
							<a
								href={detectionExportUrl({
									from: search.from,
									to: search.to,
									q: search.species,
								})}
								download
								title={
									isFiltered
										? "Every detection matching these filters, on every page"
										: "Every detection this station has logged"
								}
							>
								Download
							</a>
						</Button>
					}
				/>
			</div>

			{page?.total === 0 ? (
				<Card as="section" aria-label="Detection results" className="shrink-0">
					<CardHeader title="Detections" />
					<EmptyNote>
						{isFiltered
							? EMPTY.filter.detectionsFilters
							: EMPTY.station.detections}
					</EmptyNote>
					{isFiltered ? (
						<Button
							variant="outline"
							size="sm"
							icon={X}
							className="mt-page"
							onClick={() =>
								navigate({
									search: {
										...search,
										page: 1,
										species: undefined,
										from: undefined,
										to: undefined,
									},
									replace: true,
								})
							}
						>
							Clear filters
						</Button>
					) : null}
				</Card>
			) : (
				<Card
					as="section"
					aria-busy={!page || undefined}
					aria-label="Detection results"
					className={`${TABLE_CARD_CLASS} flex-1 pr-card-edge pb-0`}
				>
					<DetectionsTable
						page={page ?? null}
						search={shownSearch}
						onSearchChange={changeTableSearch}
						rowSelection={rowSelection}
						onRowSelectionChange={
							page ? setRowSelection : IGNORE_SELECTION_CHANGE
						}
						canDelete
						canListen
						onDeleteSelected={openDeleteDialog}
					/>
				</Card>
			)}

			{deleteOpen ? (
				<DeleteDetectionsDialog
					count={selectedCount}
					pending={isDeleting}
					onCancel={() => setDeleteOpen(false)}
					onConfirm={confirmDeletion}
				/>
			) : null}
		</PageWrap>
	);
}
