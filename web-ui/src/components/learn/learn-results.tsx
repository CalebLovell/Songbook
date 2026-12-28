import { Link } from "@tanstack/react-router";
import { ArrowLeft, Check, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CardHeader } from "~/components/card-header.tsx";
import { ChoiceThumbnail } from "~/components/learn/choice-thumbnail.tsx";
import { RecordingButton } from "~/components/recording-button.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { formatDateTime } from "~/lib/date-format.ts";
import { rightCount } from "~/lib/learn-progress.ts";
import type { LearnQuestion } from "~/lib/learn-round.ts";

export function LearnResults({
	questions,
	results,
	onPlayAgain,
	onChooseBirds,
	isDealing,
	takeFocus,
}: {
	questions: LearnQuestion[];
	results: boolean[];
	onPlayAgain: () => void;
	onChooseBirds: () => void;
	isDealing: boolean;
	takeFocus: boolean;
}) {
	const right = rightCount(results);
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
			aria-label="Quiz results"
			className="@container flex animate-rise-in flex-col gap-page outline-none focus-visible:outline-none"
		>
			<CardHeader title="Your score" />

			<h3 className="font-bold text-xl leading-tight">
				{right === questions.length
					? `All ${right} right`
					: `${right} of ${questions.length} right`}
			</h3>

			<ol className="-mx-page border-t">
				{questions.map((question, position) => {
					const isRight = results[position];
					const answer = question.choices.find(
						(choice) => choice.sciName === question.answerSciName,
					);
					if (!answer) return null;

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
									{formatDateTime(question.detectedAt)}
								</div>
							</div>
							{isRight ? (
								<Check
									aria-label="Right"
									className="size-4 shrink-0 text-moss"
								/>
							) : (
								<X aria-label="Missed" className="size-4 shrink-0 text-clay" />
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

			<div className="short:static sticky bottom-0 z-10 -mx-page -mt-page -mb-page flex flex-wrap items-center justify-end gap-page rounded-b-md border-t bg-paper-raised px-page py-3">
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
