import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { SearchCheck } from "lucide-react";
import { PageHeaderCard } from "~/components/page-header-card.tsx";
import { ReviewWorkflow } from "~/components/review/review-workflow.tsx";
import { PageWrap } from "~/components/ui/page-wrap.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import { pageHead } from "~/lib/link-preview.ts";
import { PAGE_HEADERS } from "~/lib/page-headers.ts";
import { PAGE_QUERY, prefetchInBrowser } from "~/lib/query-client.ts";
import { requireUnlocked } from "~/lib/require-unlocked.ts";
import {
	confirmReviewDetection,
	deleteReviewDetection,
	getReviewPage,
	getReviewSpecies,
	markReviewDetectionUnsure,
	recategorizeReviewDetection,
} from "~/lib/review.ts";
import {
	REVIEW_OUTCOMES,
	type ReviewChange,
	type ReviewSearch,
	reviewSearchSchema,
} from "~/lib/review-data.ts";
import { useSkeletonMinimum } from "~/lib/use-skeleton-minimum.ts";

const reviewQuery = (data: ReviewSearch) =>
	queryOptions({
		...PAGE_QUERY,
		queryKey: ["review", data],
		queryFn: () => getReviewPage({ data }),
	});

const reviewSpeciesQuery = queryOptions({
	...PAGE_QUERY,
	staleTime: Number.POSITIVE_INFINITY,
	queryKey: ["review-species"],
	queryFn: () => getReviewSpecies(),
});

export const Route = createFileRoute("/review")({
	head: () => pageHead("Verify birds"),
	validateSearch: reviewSearchSchema,
	beforeLoad: ({ context, location }) =>
		requireUnlocked(context.auth, location),
	loaderDeps: ({ search }) => search,
	loader: ({ context, deps }) => {
		prefetchInBrowser(context.queryClient, reviewQuery(deps));
		prefetchInBrowser(context.queryClient, reviewSpeciesQuery);
	},
	component: Review,
});

function Review() {
	const search = Route.useSearch();
	const queue = useQuery(reviewQuery(search));
	const page = useSkeletonMinimum(queue.data);
	const { data: species } = useQuery(reviewSpeciesQuery);
	const navigate = Route.useNavigate();
	const queryClient = useQueryClient();
	const correct = useServerFn(confirmReviewDetection),
		markUnsure = useServerFn(markReviewDetectionUnsure),
		recategorize = useServerFn(recategorizeReviewDetection),
		remove = useServerFn(deleteReviewDetection);
	const change = useMutation({
		mutationFn: async (work: ReviewChange) => {
			const data = { rowId: work.rowId };
			if (work.kind === "correct") await correct({ data });
			else if (work.kind === "unsure") await markUnsure({ data });
			else if (work.kind === "delete") await remove({ data });
			else await recategorize({ data: { ...data, ...work.species } });
		},
		onSuccess: (_, work) => toast.success(REVIEW_OUTCOMES[work.kind]),
		onError: () => toast.error("Something went wrong. Try again."),
		onSettled: () => queryClient.invalidateQueries(),
	});
	return (
		<PageWrap className="space-y-page">
			<PageHeaderCard
				icon={SearchCheck}
				title={PAGE_HEADERS.review.title}
				description={PAGE_HEADERS.review.description}
			/>
			<ReviewWorkflow
				page={page ?? null}
				pageNumber={search.page}
				species={species}
				busy={change.isPending || queue.isFetching}
				onChange={(work) => change.mutateAsync(work).catch(() => {})}
				onPageChange={(next) => navigate({ search: { ...search, page: next } })}
			/>
		</PageWrap>
	);
}
