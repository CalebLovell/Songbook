import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, Trophy, X } from "lucide-react";
import {
	type Ref,
	useCallback,
	useEffect,
	useImperativeHandle,
	useRef,
} from "react";
import { flushSync } from "react-dom";
import { CardHeader } from "~/components/card-header.tsx";
import {
	attemptLabel,
	ChoiceThumbnail,
} from "~/components/learn/choice-thumbnail.tsx";
import { RecordingButton } from "~/components/recording-button.tsx";
import { SpeciesImage } from "~/components/species-image.tsx";
import {
	type ClipPlayerHandle,
	SpectrogramPlayer,
} from "~/components/spectrogram-player.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { Kicker } from "~/components/ui/kicker.tsx";
import { announce } from "~/lib/announce.ts";
import {
	type GameProgress,
	progressAfterAdvance,
	progressAfterCheck,
	progressAfterPick,
} from "~/lib/learn-progress.ts";
import {
	type LearnChoice,
	type LearnQuestion,
	type LearnRound,
	type QuestionResult,
	scoreRound,
} from "~/lib/learn-round.ts";
import { scrollPageToTop } from "~/lib/scroll-page.ts";
import { fetchAudioBlob } from "~/lib/use-playable-audio.ts";
import { cn } from "~/lib/utils.ts";

const QUIZ_GRID_CLASS =
	"grid grid-cols-[minmax(0,1fr)] @3xl/quiz:grid-cols-[minmax(0,1fr)_24rem] @7xl/quiz:grid-cols-[minmax(914px,1fr)_minmax(20rem,38rem)] items-start gap-page";
const GAME_CARD_CLASS = "@container/game flex min-w-0 flex-col gap-page";
const PLOT_CLASS =
	"h-[clamp(9rem,min(14cqw,30vh),20rem)] max-sm:h-16 short:h-16";
const CHOICES_CLASS =
	"grid min-w-0 grid-cols-2 @min-[30rem]/game:grid-cols-4 gap-page";
const CHOICE_CLASS =
	"relative flex min-w-0 flex-col items-center gap-2 rounded-md border px-2 py-3 text-center max-sm:gap-1 max-sm:py-2";
// Sticks to the foot of the page, so Check is in reach on a short screen.
const ANSWER_BAR_CLASS =
	"-mx-page -mb-page sticky short:static bottom-0 z-10 flex flex-wrap items-center gap-x-page gap-y-3 rounded-b-md border-t px-page py-3";
const RAIL_CLASS = "@3xl/quiz:flex hidden flex-col";
const RAIL_HEADER_CLASS =
	"-mx-page -mt-page flex min-h-11.25 items-center justify-between gap-2 border-b px-page";
const RAIL_ROW_CLASS = "flex min-h-13.75 items-center gap-3 px-page py-1.75";
const RAIL_FOOTER_CLASS =
	"-mx-page mt-auto -mb-page flex items-baseline justify-between gap-2 border-t px-page py-3";
const TEXT_ENTRY_SELECTOR = "input, textarea, select, [contenteditable='true']";
const CONTROL_SELECTOR = `a[href], button, [role='slider'], ${TEXT_ENTRY_SELECTOR}`;
const DIALOG_SELECTOR = "[role='dialog'], [role='alertdialog']";

export function LearnGame({
	round,
	progress,
	onProgressChange,
	onLeave,
	playerRef,
}: {
	round: LearnRound;
	progress: GameProgress;
	onProgressChange: (progress: GameProgress) => void;
	onLeave: () => void;
	playerRef?: Ref<ClipPlayerHandle>;
}) {
	const player = useRef<ClipPlayerHandle>(null);
	useImperativeHandle(playerRef, () => ({
		play: () => player.current?.play(),
	}));
	const playButton = useRef<HTMLButtonElement>(null);
	const actionButton = useRef<HTMLButtonElement>(null);
	const card = useRef<HTMLElement>(null);

	const { picked, results } = progress;
	const isChecked = progress.phase === "checked";
	const current = progress.queue[0] ?? 0;
	const question = round.questions[current];
	const tries = results[current]?.attempts ?? 0;
	const isRight = picked === question?.answerSciName;
	const isRetry = tries > (isChecked ? 1 : 0);
	const isLast = isChecked && isRight && progress.queue.length === 1;
	const score = scoreRound(results);

	const upNext = round.questions[progress.queue[1] ?? -1]?.audioUrl;
	useEffect(() => {
		if (upNext) fetchAudioBlob(upNext).catch(() => {});
	}, [upNext]);

	const pick = useCallback(
		(choice: LearnChoice) =>
			onProgressChange(progressAfterPick(progress, choice.sciName)),
		[progress, onProgressChange],
	);

	const act = useCallback(() => {
		if (!question) return;
		if (progress.phase === "picking") {
			const next = progressAfterCheck(progress, question.answerSciName);
			if (next === progress) return;
			const answer = nameOf(question, question.answerSciName);
			announce(
				next.results[current]?.isNamed
					? `Correct: ${answer}.`
					: `Not the ${nameOf(question, progress.picked)}. That was the ${answer}.`,
			);
			flushSync(() => onProgressChange(next));
			actionButton.current?.focus({ preventScroll: true });
			revealFoot(card.current);
			return;
		}
		// The next clip has to start inside this tap, or iPhones keep it silent.
		flushSync(() => onProgressChange(progressAfterAdvance(progress)));
		scrollPageToTop();
		player.current?.play();
		playButton.current?.focus({ preventScroll: true });
	}, [question, progress, current, onProgressChange]);

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent) {
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			const target = event.target instanceof Element ? event.target : null;
			if (target?.closest(DIALOG_SELECTOR)) return;
			if (event.key === "Enter") {
				if (!target?.closest(CONTROL_SELECTOR)) act();
				return;
			}
			if (target?.closest(TEXT_ENTRY_SELECTOR)) return;
			const choice = question?.choices[Number(event.key) - 1];
			if (!choice || isChecked) return;
			flushSync(() => pick(choice));
			announce(`${choice.comName} picked.`);
			actionButton.current?.focus();
		}

		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [question, isChecked, pick, act]);

	if (!question) return null;

	return (
		<div className="@container/quiz">
			<div className={QUIZ_GRID_CLASS}>
				<Card
					as="section"
					ref={card}
					aria-label="Bird call quiz"
					className={GAME_CARD_CLASS}
				>
					<CardHeader
						title={`Bird ${current + 1} of ${round.questions.length}${isRetry ? ", again" : ""}`}
					>
						<Button
							variant="ghost"
							size="icon-sm"
							icon={X}
							onClick={onLeave}
							aria-label="Leave the round"
							title="Leave the round"
							className="-me-1.5 text-muted-foreground"
						/>
					</CardHeader>

					<div className="@3xl/quiz:hidden">
						<ProgressTrack results={results} current={current} />
					</div>

					<h3 className="font-bold text-xl leading-tight">
						Which bird is this?
					</h3>

					<fieldset className="min-w-0">
						<legend className="sr-only">Listening prompt</legend>
						<SpectrogramPlayer
							key={`${question.id}-${isChecked ? tries - 1 : tries}`}
							audioUrl={question.audioUrl}
							playButtonRef={playButton}
							handleRef={player}
							isPrompt
							className={PLOT_CLASS}
						/>
					</fieldset>

					<fieldset className={CHOICES_CLASS}>
						<legend className="sr-only">Bird choices</legend>
						{question.choices.map((choice, index) => (
							<ChoiceButton
								key={choice.sciName}
								choice={choice}
								shortcut={index + 1}
								state={choiceState(choice, question, picked, isChecked)}
								onSelect={() => pick(choice)}
							/>
						))}
					</fieldset>

					<div
						className={cn(
							ANSWER_BAR_CLASS,
							!isChecked
								? "bg-paper-raised"
								: isRight
									? "border-toast-success-line bg-toast-success-fill"
									: "border-toast-error-line bg-toast-error-fill",
						)}
					>
						<div className="min-w-0 flex-1 text-sm">
							{isChecked ? (
								<Verdict question={question} isRight={isRight} />
							) : (
								<p className="text-muted-foreground">
									{picked
										? `Your pick: ${nameOf(question, picked)}`
										: "Listen, then pick a bird."}
								</p>
							)}
						</div>
						<Button
							ref={actionButton}
							size="default"
							icon={isLast ? Trophy : isChecked ? ArrowRight : Check}
							iconPosition={isChecked && !isLast ? "end" : "start"}
							onClick={act}
							disabled={picked === null}
							className="ml-auto"
						>
							{isLast ? "See your score" : isChecked ? "Next bird" : "Check"}
						</Button>
						{isChecked && !isRight ? (
							<ComparePicks question={question} picked={picked} />
						) : null}
					</div>
				</Card>

				<RoundRail
					questions={round.questions}
					results={results}
					current={current}
					score={score.firstTry}
				/>
			</div>
		</div>
	);
}

/** The verdict makes the bar taller, so lift the answers clear of it on a short screen. */
function revealFoot(card: HTMLElement | null) {
	const page = card?.closest("main");
	if (!card || !page) return;
	const hidden =
		card.getBoundingClientRect().bottom - page.getBoundingClientRect().bottom;
	if (hidden > 0) page.scrollBy({ top: hidden });
}

function nameOf(question: LearnQuestion, sciName: string | null): string {
	return (
		question.choices.find((choice) => choice.sciName === sciName)?.comName ?? ""
	);
}

function Verdict({
	question,
	isRight,
}: {
	question: LearnQuestion;
	isRight: boolean;
}) {
	const answer = nameOf(question, question.answerSciName);
	return isRight ? (
		<>
			<p className="font-semibold text-base text-moss">That's it!</p>
			<p>{answer}</p>
		</>
	) : (
		<>
			<p className="font-semibold text-base text-clay">Not quite</p>
			<p>That was the {answer}.</p>
		</>
	);
}

/** The answer's clip and the wrong pick's, to hear the difference. */
function ComparePicks({
	question,
	picked,
}: {
	question: LearnQuestion;
	picked: string | null;
}) {
	const birds = [question.answerSciName, picked].flatMap(
		(sciName) =>
			question.choices.find((choice) => choice.sciName === sciName) ?? [],
	);
	return (
		<div className="flex basis-full flex-wrap items-center gap-2">
			{birds.map((bird) => (
				<RecordingButton
					key={bird.sciName}
					audioUrl={bird.audioUrl}
					speciesName={bird.comName}
					label={bird.comName}
					size="sm"
				/>
			))}
		</div>
	);
}

function RoundRail({
	questions,
	results,
	current,
	score,
}: {
	questions: LearnQuestion[];
	results: GameProgress["results"];
	current: number;
	score: number;
}) {
	const list = useRef<HTMLOListElement>(null);
	useEffect(() => {
		const row = list.current?.children[current];
		if (!list.current || !(row instanceof HTMLElement)) return;
		const { scrollTop, clientHeight } = list.current;
		if (row.offsetTop < scrollTop) {
			list.current.scrollTop = row.offsetTop;
		} else if (row.offsetTop + row.offsetHeight > scrollTop + clientHeight) {
			list.current.scrollTop = row.offsetTop + row.offsetHeight - clientHeight;
		}
	}, [current]);

	return (
		<Card
			as="aside"
			aria-label="This round"
			className={`${RAIL_CLASS} relative self-stretch`}
		>
			<div className="absolute inset-0 flex flex-col p-page">
				<div data-slot="card-header" className={RAIL_HEADER_CLASS}>
					<Kicker as="h2">This round</Kicker>
				</div>

				<ol
					ref={list}
					// biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and before any answer nothing in it takes focus
					tabIndex={0}
					aria-label="This round"
					className="relative -mx-page min-h-0 flex-1 divide-y overflow-y-auto"
				>
					{questions.map((question, position) => {
						const result = results[position] ?? null;
						const answer = question.choices.find(
							(choice) => choice.sciName === question.answerSciName,
						);
						const isCurrent = position === current;

						return (
							<li
								key={question.id}
								aria-current={isCurrent ? "step" : undefined}
								className={`${RAIL_ROW_CLASS} ${isCurrent ? "bg-row-selected" : ""}`}
							>
								<RailDot
									position={position}
									attempts={result?.attempts ?? null}
								/>
								{result?.isNamed && answer ? (
									<AnsweredRailRow
										answer={answer}
										attempts={result.attempts}
										question={question}
									/>
								) : isCurrent ? (
									<>
										<span
											aria-hidden="true"
											className={`flex size-10 shrink-0 items-center justify-center rounded-md border border-line border-dashed text-muted-foreground text-sm`}
										>
											?
										</span>
										<span className="text-sm italic">Mystery bird</span>
									</>
								) : (
									<span className="text-muted-foreground text-sm">
										{result ? "Coming back" : "—"}
									</span>
								)}
							</li>
						);
					})}
				</ol>

				<div className={RAIL_FOOTER_CLASS}>
					<span className="text-muted-foreground text-sm">Score</span>
					<span className="font-semibold text-xl tabular-nums leading-none">
						{score}
						<span className="ml-1 font-normal text-muted-foreground text-sm">
							of {questions.length}
						</span>
					</span>
				</div>
			</div>
		</Card>
	);
}

function AnsweredRailRow({
	answer,
	attempts,
	question,
}: {
	answer: LearnChoice;
	attempts: number;
	question: LearnQuestion;
}) {
	return (
		<>
			<ChoiceThumbnail choice={answer} />

			<div className="min-w-0 flex-1">
				<Link
					to="/birds/$comName"
					params={{ comName: answer.speciesSlug }}
					className="block min-w-0 max-w-fit truncate font-medium text-sm no-underline hover:underline"
				>
					{answer.comName}
				</Link>
				<div className="truncate text-bark text-xs italic">
					{answer.sciName}
				</div>
			</div>

			<div className="shrink-0 text-muted-foreground text-xs tabular-nums">
				{attemptLabel(attempts)}
			</div>

			<RecordingButton
				audioUrl={question.audioUrl}
				speciesName={answer.comName}
				iconOnly
			/>
		</>
	);
}

function RailDot({
	position,
	attempts,
}: {
	position: number;
	attempts: number | null;
}) {
	const color =
		attempts === null
			? "bg-muted text-muted-foreground"
			: attempts === 1
				? "bg-toast-success-fill font-semibold text-moss"
				: "bg-toast-error-fill font-semibold text-clay";
	const label = String(position + 1);

	return (
		<span
			className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] tabular-nums ${color}`}
		>
			<span style={{ transform: `translateY(${digitNudge(label)}px)` }}>
				{label}
			</span>
		</span>
	);
}

function digitNudge(label: string) {
	const top = /[68]/.test(label) ? 9 : 6;
	const bottom = /[34579]/.test(label) ? 2 : 0;
	return (top - bottom) / 2 - 3.75;
}

function ProgressTrack({
	results,
	current,
}: {
	results: GameProgress["results"];
	current: number;
}) {
	return (
		<div aria-hidden="true" className="flex gap-1">
			{results.map((result, position) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: pips are positional
					key={position}
					className="h-1.5 flex-1 rounded-full border border-line"
					style={{ background: pipColor(result, position === current) }}
				/>
			))}
		</div>
	);
}

function pipColor(result: QuestionResult | null, isCurrent: boolean): string {
	if (result?.isNamed && result.attempts === 1) return "var(--moss)";
	if (result) return "var(--sand)";
	return isCurrent ? "var(--track)" : "transparent";
}

type ChoiceState = "open" | "picked" | "correct" | "wrong" | "muted";

function choiceState(
	choice: LearnChoice,
	question: LearnQuestion,
	picked: string | null,
	isChecked: boolean,
): ChoiceState {
	const isPicked = choice.sciName === picked;
	if (!isChecked) return isPicked ? "picked" : "open";
	if (choice.sciName === question.answerSciName) return "correct";
	return isPicked ? "wrong" : "muted";
}

const CHOICE_STYLES: Record<ChoiceState, string> = {
	open: "border-line bg-paper-raised hover:border-hover-line hover:bg-meadow",
	picked: "border-moss bg-row-selected",
	correct: "cursor-default border-moss bg-toast-success-fill",
	wrong: "cursor-default border-clay bg-toast-error-fill",
	muted: "cursor-default border-line bg-paper-raised opacity-50",
};

function ChoiceButton({
	choice,
	shortcut,
	state,
	onSelect,
}: {
	choice: LearnChoice;
	shortcut: number;
	state: ChoiceState;
	onSelect: () => void;
}) {
	const isOpen = state === "open" || state === "picked";
	return (
		<button
			type="button"
			onClick={onSelect}
			aria-pressed={isOpen ? state === "picked" : undefined}
			aria-disabled={isOpen ? undefined : true}
			className={`${CHOICE_CLASS} ${CHOICE_STYLES[state]}`}
		>
			<span
				aria-hidden="true"
				className="absolute top-2 left-2 pointer-coarse:hidden text-muted-foreground text-xs tabular-nums"
			>
				{shortcut}
			</span>
			<span className="flex h-20 short:h-14 w-full items-center justify-center max-sm:h-14">
				<SpeciesImage
					imageUrl={choice.imageUrl}
					sciName={choice.sciName}
					alt=""
					glyphClassName="size-10"
				/>
			</span>
			<span className="flex min-h-[2lh] w-full items-center justify-center font-medium leading-snug">
				<span className="line-clamp-2">{choice.comName}</span>
			</span>
			{state === "correct" ? (
				<span className="absolute top-2 right-2">
					<Check aria-hidden="true" className="size-4 text-moss" />
					<span className="sr-only">Correct</span>
				</span>
			) : state === "wrong" ? (
				<span className="absolute top-2 right-2">
					<X aria-hidden="true" className="size-4 text-clay" />
					<span className="sr-only">Not this one</span>
				</span>
			) : null}
		</button>
	);
}
