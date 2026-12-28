import {
	keepPreviousData,
	queryOptions,
	useQuery,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Lightbulb } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { z } from "zod";
import { LearnGame } from "~/components/learn/learn-game.tsx";
import { LearnResults } from "~/components/learn/learn-results.tsx";
import { LearnStartCard } from "~/components/learn/learn-start.tsx";
import { PageHeaderCard } from "~/components/page-header-card.tsx";
import type { ClipPlayerHandle } from "~/components/spectrogram-player.tsx";
import { PageWrap } from "~/components/ui/page-wrap.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import { getLearnRound } from "~/lib/learn.ts";
import { LEARN_POOLS, type LearnPool } from "~/lib/learn-pools.ts";
import { FRESH_PROGRESS, type GameProgress } from "~/lib/learn-progress.ts";
import {
	forgetGame,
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

type PoolGame = { pool: LearnPool; game: SavedGame | null };

function Learn() {
	const { pool: chosenPool } = Route.useSearch();
	const navigate = Route.useNavigate();
	const player = useRef<ClipPlayerHandle>(null);

	const roundQuery = useQuery({
		...learnRoundQuery(chosenPool),
		placeholderData: keepPreviousData,
	});
	const shown = useSkeletonMinimum(roundQuery.data) ?? null;
	const dealt = roundQuery.isPlaceholderData ? undefined : roundQuery.data;

	const [held, setHeld] = useState<PoolGame | null>(null);
	const [isPlaying, setIsPlaying] = useState(false);
	const [isDealing, setIsDealing] = useState(false);
	const [hasJustFinished, setHasJustFinished] = useState(false);
	if (dealt && held?.pool !== dealt.pool) {
		setHeld({
			pool: dealt.pool,
			game: loadResumableGame(dealt.pool, dealt.round),
		});
		setIsPlaying(false);
	}
	const pool = chosenPool ?? roundQuery.data?.pool;
	const game = held && held.pool === pool ? held.game : null;
	const isFinished = game?.progress.phase === "finished";

	const { refetch } = roundQuery;
	const onProgressChange = useCallback(
		(progress: GameProgress) => {
			if (!held?.game) return;
			const next = { ...held.game, progress };
			saveGame(held.pool, next);
			setHeld({ pool: held.pool, game: next });
			if (progress.phase === "finished") {
				setHasJustFinished(true);
				// Dealt ahead, so Play again starts inside its own tap.
				refetch();
			}
		},
		[held, refetch],
	);

	const startRound = async () => {
		let next = dealt;
		if (!next || next.round.id === game?.round.id) {
			setIsDealing(true);
			next = (await refetch()).data;
			setIsDealing(false);
		}
		if (!next || next.round.id === game?.round.id) {
			toast.error("A new quiz couldn't start.", {
				description: "Please try again.",
			});
			return;
		}
		const { round } = next;
		if (round.questions.length === 0) return;
		const fresh = { round, progress: FRESH_PROGRESS };
		saveGame(next.pool, fresh);
		play({ pool: next.pool, game: fresh });
	};

	// The first clip has to start inside the tap, or iPhones keep it silent.
	const play = (next: PoolGame | null) => {
		flushSync(() => {
			setHeld(next);
			setHasJustFinished(false);
			setIsPlaying(true);
		});
		scrollPageToTop();
		player.current?.play();
	};

	const isAsking = isPlaying && game !== null && !isFinished;

	return (
		<PageWrap className="space-y-page">
			{/* On a phone the question needs the room; the title stays for screen readers. */}
			<div className={isAsking ? "short:sr-only max-md:sr-only" : undefined}>
				<PageHeaderCard
					icon={Lightbulb}
					title={PAGE_HEADERS.learn.title}
					description={PAGE_HEADERS.learn.description}
				/>
			</div>

			{game && isFinished ? (
				<LearnResults
					key={game.round.id}
					questions={game.round.questions}
					results={game.progress.results}
					onPlayAgain={startRound}
					onChooseBirds={() => {
						if (held) {
							forgetGame(held.pool);
							setHeld({ pool: held.pool, game: null });
						}
						setIsPlaying(false);
					}}
					isDealing={isDealing}
					takeFocus={hasJustFinished}
				/>
			) : isAsking ? (
				<LearnGame
					key={game.round.id}
					round={game.round}
					progress={game.progress}
					onProgressChange={onProgressChange}
					onLeave={() => setIsPlaying(false)}
					playerRef={player}
				/>
			) : (
				<LearnStartCard
					data={shown}
					pool={pool}
					onPoolChange={(value) => {
						navigate({
							search: (previous) => ({ ...previous, pool: value }),
							replace: true,
							resetScroll: false,
						});
					}}
					unfinished={game?.progress ?? null}
					unfinishedTotal={game?.round.questions.length ?? 0}
					isDealing={isDealing || !dealt}
					onStart={startRound}
					onContinue={() => play(held)}
				/>
			)}
		</PageWrap>
	);
}
