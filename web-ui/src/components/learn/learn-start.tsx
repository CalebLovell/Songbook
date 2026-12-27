import { Check, Play, RotateCcw } from "lucide-react";

import { CardHeader } from "~/components/card-header.tsx";
import { SpeciesImage } from "~/components/species-image.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { Count } from "~/components/ui/count.tsx";
import { InfoTip } from "~/components/ui/info-tip.tsx";
import { ShellBar, ShellSized, ShellText } from "~/components/ui/shell.tsx";
import type { LearnRoundData, PoolPicture } from "~/lib/learn.ts";
import {
	LEARN_POOL_LABELS,
	LEARN_POOLS,
	type LearnPool,
	learnPoolDescriptions,
} from "~/lib/learn-pools.ts";
import type { GameProgress } from "~/lib/learn-progress.ts";
import {
	CHOICES_PER_QUESTION,
	QUESTIONS_PER_ROUND,
	scoreRound,
} from "~/lib/learn-round.ts";

const ROW_CLASS = "flex min-h-13.75 items-center gap-3 px-page py-1.75";
const PICTURES_CLASS = "flex shrink-0 items-center gap-1 @max-sm:gap-0";
const PICTURE_CLASS =
	"flex size-10 @max-sm:size-8 items-center justify-center dark:[filter:drop-shadow(0_0_0.5px_white)_brightness(1.2)]";
const FOOTER_CLASS =
	"-mx-page -mb-page flex flex-wrap items-center gap-page border-t px-page py-3";
const SETTLING_NOTICE =
	"This station is new, so Common, Uncommon and Rare will shift as more birds are heard.";

type StartData = Pick<
	LearnRoundData,
	"poolCounts" | "poolPictures" | "thresholds" | "isSettling"
>;

/** Which birds to play with, then Start. `data` is null while loading. */
export function LearnStartCard({
	data,
	pool,
	onPoolChange,
	unfinished,
	isDealing,
	onStart,
	onContinue,
}: {
	data: StartData | null;
	pool: LearnPool | undefined;
	onPoolChange: (pool: LearnPool) => void;
	unfinished: GameProgress | null;
	isDealing: boolean;
	onStart: () => void;
	onContinue: () => void;
}) {
	const descriptions = data ? learnPoolDescriptions(data.thresholds) : null;
	// A new station can't play any pool yet, so none may look chosen.
	const canPlay = data !== null && data.poolCounts.all >= CHOICES_PER_QUESTION;
	return (
		<Card
			as="section"
			aria-busy={data === null}
			aria-label="New round"
			className="@container flex flex-col"
		>
			<CardHeader title="Choose your birds">
				<InfoTip label="Bird quiz" size="default">
					<p>
						A round plays up to {QUESTIONS_PER_ROUND} calls recorded by this
						station. Listen, pick the bird you hear, then press Check.
					</p>
					<p>
						A bird you miss comes back at the end of the round. Naming it on the
						first try scores a point.
					</p>
					<p>
						On a keyboard, keys 1 to {CHOICES_PER_QUESTION} pick a bird and
						Enter checks it.
					</p>
				</InfoTip>
			</CardHeader>

			<div
				role="radiogroup"
				aria-label="Which birds"
				className="-mx-page divide-y"
			>
				{LEARN_POOLS.map((option) =>
					data && descriptions ? (
						<PoolRow
							key={option}
							pool={option}
							description={descriptions[option]}
							count={data.poolCounts[option]}
							pictures={data.poolPictures[option]}
							isChosen={option === pool && canPlay}
							hasPictures={data.poolPictures.all.length > 0}
							onChoose={() => onPoolChange(option)}
						/>
					) : (
						<div key={option} className={ROW_CLASS}>
							<ShellBar className="h-10 @max-sm:w-24 w-32 rounded-md" />
							<span className="min-w-0 flex-1">
								<ShellText barClassName="w-24" />
								<ShellText className="text-sm" barClassName="w-40" />
							</span>
						</div>
					),
				)}
			</div>

			<div className={FOOTER_CLASS}>
				{data && pool ? (
					<>
						<p className="min-w-40 flex-1 text-muted-foreground text-sm">
							{unfinished
								? `${scoreRound(unfinished.results).named} of ${unfinished.results.length} named so far.`
								: roundLine(data, pool)}
						</p>
						<div className="ml-auto flex items-center gap-page">
							{unfinished ? (
								<>
									<Button
										variant="outline"
										size="default"
										icon={RotateCcw}
										loading={isDealing}
										onClick={onStart}
									>
										Start over
									</Button>
									<Button size="default" icon={Play} onClick={onContinue}>
										Continue
									</Button>
								</>
							) : (
								<Button
									size="default"
									icon={Play}
									loading={isDealing}
									disabled={data.poolCounts[pool] < CHOICES_PER_QUESTION}
									onClick={onStart}
								>
									Start
								</Button>
							)}
						</div>
					</>
				) : (
					<div className="ml-auto">
						<ShellSized className="rounded-md">
							<Button size="default" icon={Play} disabled>
								Start
							</Button>
						</ShellSized>
					</div>
				)}
			</div>
		</Card>
	);
}

function roundLine(data: StartData, pool: LearnPool): string {
	const playable = data.poolCounts.all;
	if (playable < CHOICES_PER_QUESTION) {
		return `The quiz opens once this station has recordings of ${CHOICES_PER_QUESTION} species. It has ${playable === 0 ? "none" : playable} so far.`;
	}
	const count = data.poolCounts[pool];
	if (count < CHOICES_PER_QUESTION) {
		return `Pick a group with at least ${CHOICES_PER_QUESTION} species.`;
	}
	const calls = `${Math.min(count, QUESTIONS_PER_ROUND)} calls in a round.`;
	return data.isSettling ? `${calls} ${SETTLING_NOTICE}` : calls;
}

function PoolRow({
	pool,
	description,
	count,
	pictures,
	isChosen,
	hasPictures,
	onChoose,
}: {
	pool: LearnPool;
	description: string;
	count: number;
	pictures: PoolPicture[];
	isChosen: boolean;
	hasPictures: boolean;
	onChoose: () => void;
}) {
	const isTooSmall = count < CHOICES_PER_QUESTION;
	return (
		<label
			className={`${ROW_CLASS} transition-colors has-focus-visible:outline-2 has-focus-visible:outline-focus-ring has-focus-visible:-outline-offset-2 ${
				isChosen
					? "bg-row-selected"
					: isTooSmall
						? "opacity-60"
						: "cursor-pointer hover:bg-meadow"
			}`}
		>
			<input
				type="radio"
				name="learn-pool"
				className="sr-only"
				checked={isChosen}
				disabled={isTooSmall && !isChosen}
				onChange={onChoose}
			/>
			{hasPictures ? (
				<span aria-hidden="true" className={PICTURES_CLASS}>
					{[0, 1, 2].map((slot) => {
						const bird = pictures[slot];
						return (
							<span key={slot} className={PICTURE_CLASS}>
								{bird ? (
									<SpeciesImage
										imageUrl={bird.imageUrl}
										sciName={bird.sciName}
										alt=""
										title={bird.comName}
										glyphClassName="size-5"
										cropToPainting
									/>
								) : null}
							</span>
						);
					})}
				</span>
			) : null}
			<span className="min-w-0 flex-1">
				<span className="flex items-baseline gap-2">
					<span className="font-semibold">{LEARN_POOL_LABELS[pool]}</span>
					<span className="whitespace-nowrap text-muted-foreground text-sm">
						<Count>{count.toLocaleString("en-US")}</Count> species
					</span>
				</span>
				<span className="block text-muted-foreground text-sm">
					{isTooSmall && count > 0
						? `Needs ${CHOICES_PER_QUESTION} species to play`
						: description}
				</span>
			</span>
			<Check
				aria-hidden="true"
				className={`size-4 shrink-0 text-moss ${isChosen ? "" : "invisible"}`}
			/>
		</label>
	);
}
