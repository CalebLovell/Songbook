import {
	keepPreviousData,
	queryOptions,
	useQuery,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Lightbulb, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { z } from "zod";
import {
	LearnGame,
	LearnGameEmpty,
	LearnGameSkeleton,
} from "~/components/learn/learn-game.tsx";
import { LearnPoolSelector } from "~/components/learn/learn-layout.tsx";
import { LearnResults } from "~/components/learn/learn-results.tsx";
import { PageHeaderCard } from "~/components/page-header-card.tsx";
import type { ClipPlayerHandle } from "~/components/spectrogram-player.tsx";
import { ConfirmDialog } from "~/components/ui/confirm-dialog.tsx";
import { PageWrap } from "~/components/ui/page-wrap.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import { EMPTY } from "~/lib/empty-messages.ts";
import { getLearnRound } from "~/lib/learn.ts";
import { LEARN_POOLS, type LearnPool } from "~/lib/learn-pools.ts";
import { FRESH_PROGRESS, type GameProgress } from "~/lib/learn-progress.ts";
import { CHOICES_PER_QUESTION, type LearnRound } from "~/lib/learn-round.ts";
import {
	loadResumableGame,
	type SavedGame,
	saveGame,
} from "~/lib/learn-saved-game.ts";
import { pageHead } from "~/lib/link-preview.ts";
import { PAGE_HEADERS } from "~/lib/page-headers.ts";
import { PAGE_QUERY, prefetchInBrowser } from "~/lib/query-client.ts";
import { scrollPageToTop } from "~/lib/scroll-page.ts";
import { useSkeletonMinimum } from "~/lib/use-skeleton-minimum.ts";

const learnSearchSchema = z.object({
	pool: z.enum(LEARN_POOLS).optional().catch(undefined),
});

const learnRoundQuery = (pool: LearnPool | undefined) =>
	queryOptions({
		...PAGE_QUERY,
		queryKey: ["learn-round", pool ?? "default"],
		queryFn: () => getLearnRound({ data: pool ?? null }),
	});

export const Route = createFileRoute("/learn")({
	head: () =>
		pageHead(
			"Learn",
			"Learn the birds at this station by ear, using their own recordings.",
		),
	validateSearch: learnSearchSchema,
	loaderDeps: ({ search }) => ({ pool: search.pool }),
	loader: ({ context, deps }) => {
		prefetchInBrowser(context.queryClient, learnRoundQuery(deps.pool));
	},
	component: Learn,
});

const SETTLING_NOTICE =
	"This station is new, so Common, Uncommon and Rare will shift as more birds are heard.";

type PoolGame = { pool: LearnPool; game: SavedGame | null };

function newGame(round: LearnRound): SavedGame | null {
	return round.questions.length > 0
		? { round, progress: FRESH_PROGRESS }
		: null;
}

function Learn() {
	const { pool: chosenPool } = Route.useSearch();
	const navigate = Route.useNavigate();
	const player = useRef<ClipPlayerHandle>(null);

	const roundQuery = useQuery({
		...learnRoundQuery(chosenPool),
		placeholderData: keepPreviousData,
	});
	const latest = roundQuery.isPlaceholderData ? undefined : roundQuery.data;
	const dealt = useSkeletonMinimum(latest);

	// Each pool's game is saved as it is played, so its tab picks up where it was left.
	const [held, setHeld] = useState<PoolGame | null>(null);
	const [isDealing, setIsDealing] = useState(false);
	const [isConfirmingRestart, setIsConfirmingRestart] = useState(false);
	const [hasJustFinished, setHasJustFinished] = useState(false);
	if (dealt && held?.pool !== dealt.pool) {
		setHeld({
			pool: dealt.pool,
			game: loadResumableGame(dealt.pool, dealt.round) ?? newGame(dealt.round),
		});
		setHasJustFinished(false);
	}
	useEffect(() => {
		if (held?.game) saveGame(held.pool, held.game);
	}, [held]);
	const pool = chosenPool ?? roundQuery.data?.pool;
	const shown = dealt && held?.pool === dealt.pool ? held : null;
	const game = shown?.game ?? null;
	const isFinished = game?.progress.phase === "finished";
	const poolCounts = roundQuery.data?.poolCounts ?? null;
	const notice = roundQuery.data?.isSettling ? SETTLING_NOTICE : undefined;

	const { refetch } = roundQuery;
	const onProgressChange = useCallback(
		(progress: GameProgress) => {
			if (!held?.game) return;
			const next = { ...held.game, progress };
			setHeld({ pool: held.pool, game: next });
			if (progress.phase === "finished") {
				setHasJustFinished(true);
				scrollPageToTop();
				// Dealt ahead, so Play again starts inside its own tap.
				refetch();
			}
		},
		[held, refetch],
	);

	const startOver = async () => {
		let next = latest;
		if (!next || next.round.id === game?.round.id) {
			setIsDealing(true);
			next = (await refetch()).data;
			setIsDealing(false);
		}
		const fresh = next ? newGame(next.round) : null;
		if (!next || !fresh || fresh.round.id === game?.round.id) {
			toast.error("A new round couldn't be dealt.", {
				description: "Please try again.",
			});
			return;
		}
		const restarted = { pool: next.pool, game: fresh };
		// The first clip has to start inside the tap, or iPhones keep it silent.
		flushSync(() => {
			setHeld(restarted);
			setHasJustFinished(false);
		});
		scrollPageToTop();
		player.current?.play();
	};

	return (
		<PageWrap>
			<PageHeaderCard
				icon={Lightbulb}
				title={PAGE_HEADERS.learn.title}
				description={PAGE_HEADERS.learn.description}
			/>

			<LearnPoolSelector
				pool={pool}
				poolCounts={poolCounts}
				onPoolChange={(value) => {
					navigate({
						search: (previous) => ({ ...previous, pool: value }),
						replace: true,
						resetScroll: false,
					});
				}}
				onRestart={
					!game
						? undefined
						: isFinished
							? startOver
							: () => setIsConfirmingRestart(true)
				}
			/>

			<div className="mt-page w-full">
				{!shown ? (
					<LearnGameSkeleton />
				) : !game ? (
					<LearnGameEmpty
						notice={notice}
						message={emptyMessage(poolCounts?.all ?? 0)}
					/>
				) : isFinished ? (
					<LearnResults
						key={game.round.id}
						questions={game.round.questions}
						results={game.progress.results}
						onPlayAgain={startOver}
						isDealing={isDealing}
						takeFocus={hasJustFinished}
					/>
				) : (
					<LearnGame
						key={game.round.id}
						round={game.round}
						progress={game.progress}
						onProgressChange={onProgressChange}
						notice={notice}
						isPaused={isConfirmingRestart}
						playerRef={player}
					/>
				)}
			</div>

			{isConfirmingRestart ? (
				<ConfirmDialog
					title="Restart the round?"
					description="This round's answers and score are lost, and a new set of calls is dealt."
					confirmIcon={RotateCcw}
					confirmLabel="Restart"
					destructive
					onCancel={() => setIsConfirmingRestart(false)}
					onConfirm={() => {
						setIsConfirmingRestart(false);
						startOver();
					}}
				/>
			) : null}
		</PageWrap>
	);
}

function emptyMessage(playable: number): string {
	if (playable >= CHOICES_PER_QUESTION) return EMPTY.filter.learnPool;
	return `The quiz opens once this station has recordings of ${CHOICES_PER_QUESTION} species. It has ${playable === 0 ? "none" : playable} so far.`;
}
