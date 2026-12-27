import type { QuestionResult } from "~/lib/learn-round.ts";

export type GameProgress = {
	phase: "picking" | "checked" | "finished";
	/** Questions left to ask, the one on screen first. A missed one goes to the back. */
	queue: number[];
	picked: string | null;
	/** By question: null until its first check. */
	results: (QuestionResult | null)[];
};

export function freshProgress(questionCount: number): GameProgress {
	return {
		phase: "picking",
		queue: Array.from({ length: questionCount }, (_, index) => index),
		picked: null,
		results: Array.from({ length: questionCount }, () => null),
	};
}

export function progressAfterPick(
	progress: GameProgress,
	picked: string,
): GameProgress {
	if (progress.phase !== "picking" || progress.picked === picked) {
		return progress;
	}
	return { ...progress, picked };
}

export function progressAfterCheck(
	progress: GameProgress,
	answer: string,
): GameProgress {
	const [current] = progress.queue;
	if (
		progress.phase !== "picking" ||
		progress.picked === null ||
		current === undefined
	) {
		return progress;
	}
	return {
		...progress,
		phase: "checked",
		results: progress.results.map((result, question) =>
			question === current
				? {
						attempts: (result?.attempts ?? 0) + 1,
						isNamed: progress.picked === answer,
					}
				: result,
		),
	};
}

export function progressAfterAdvance(progress: GameProgress): GameProgress {
	const [current, ...rest] = progress.queue;
	if (progress.phase !== "checked" || current === undefined) return progress;

	const queue = progress.results[current]?.isNamed ? rest : [...rest, current];
	return {
		...progress,
		phase: queue.length === 0 ? "finished" : "picking",
		queue,
		picked: null,
	};
}
