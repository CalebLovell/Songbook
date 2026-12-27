import { Link } from "@tanstack/react-router";
import { ArrowLeft, Check, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CardHeader } from "~/components/card-header.tsx";
import {
	attemptLabel,
	ChoiceThumbnail,
} from "~/components/learn/choice-thumbnail.tsx";
import { RecordingButton } from "~/components/recording-button.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { formatDateTime } from "~/lib/date-format.ts";
import type { GameProgress } from "~/lib/learn-progress.ts";
import { type LearnQuestion, scoreRound } from "~/lib/learn-round.ts";

export function LearnResults({
	questions,
	results,
	onPlayAgain,
	onChooseBirds,
	isDealing,
	takeFocus,
}: {
	questions: LearnQuestion[];
	results: GameProgress["results"];
	onPlayAgain: () => void;
	onChooseBirds: () => void;
	isDealing: boolean;
	takeFocus: boolean;
}) {
	const { firstTry } = scoreRound(results);
	const card = useRef<HTMLElement>(null);
	const [shouldTakeFocus] = useState(takeFocus);
	useEffect(() => {
		if (shouldTakeFocus) card.current?.focus();
	}, [shouldTakeFocus]);

	return (
		<Card
			as="section"
			ref={card}
			tabIndex={-1}
			aria-label="Round results"
			className="@container flex animate-rise-in flex-col gap-page outline-none focus-visible:outline-none"
		>
			<CardHeader title="Round complete" />

			<h3 className="font-bold text-xl leading-tight">
				{firstTry === questions.length
					? `All ${firstTry} on the first try`
					: `${firstTry} of ${questions.length} on the first try`}
			</h3>

			<ol className="-mx-page border-t">
				{questions.map((question, position) => {
					const attempts = results[position]?.attempts;
					const answer = question.choices.find(
						(choice) => choice.sciName === question.answerSciName,
					);
					if (!attempts || !answer) return null;

					return (
						<li
							key={question.id}
							className="flex items-center gap-4 px-page py-1.75 odd:bg-meadow max-[400px]:gap-2"
						>
							<ChoiceThumbnail choice={answer} />
							<div className="min-w-0 flex-1">
								<Link
									to="/birds/$comName"
									params={{ comName: answer.speciesSlug }}
									className="block max-w-fit truncate font-medium no-underline hover:underline"
								>
									{answer.comName}
								</Link>
								<div className="truncate text-muted-foreground text-xs">
									{attemptLabel(attempts)} ·{" "}
									{formatDateTime(question.detectedAt)}
								</div>
							</div>
							{attempts === 1 ? (
								<Check
									aria-label="Right first try"
									className="size-4 shrink-0 text-moss"
								/>
							) : (
								<X
									aria-label="Missed at first"
									className="size-4 shrink-0 text-clay"
								/>
							)}
							<RecordingButton
								audioUrl={question.audioUrl}
								speciesName={answer.comName}
								labelClassName="@min-[26rem]:inline hidden"
								className="@min-[26rem]:w-auto w-6 @min-[26rem]:px-2.5 px-0"
							/>
						</li>
					);
				})}
			</ol>

			<div className="-mx-page -mt-page -mb-page flex flex-wrap items-center justify-end gap-page border-t px-page py-3">
				<Button
					variant="outline"
					size="default"
					icon={ArrowLeft}
					onClick={onChooseBirds}
				>
					Choose birds
				</Button>
				<Button
					size="default"
					icon={RotateCcw}
					loading={isDealing}
					onClick={onPlayAgain}
				>
					Play again
				</Button>
			</div>
		</Card>
	);
}
