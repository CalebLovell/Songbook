export type GameProgress = {
	phase: "picking" | "checked" | "finished";
	/** The question on screen. */
	index: number;
	picked: string | null;
	/** Whether each bird asked so far was named. Every bird gets one try. */
	results: boolean[];
};

export const FRESH_PROGRESS: GameProgress = {
	phase: "picking",
	index: 0,
	picked: null,
	results: [],
};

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
	if (progress.phase !== "picking" || progress.picked === null) return progress;
	return {
		...progress,
		phase: "checked",
		results: [...progress.results, progress.picked === answer],
	};
}

export function progressAfterAdvance(
	progress: GameProgress,
	questionCount: number,
): GameProgress {
	if (progress.phase !== "checked") return progress;
	if (progress.index + 1 >= questionCount) {
		return { ...progress, phase: "finished" };
	}
	return {
		...progress,
		phase: "picking",
		index: progress.index + 1,
		picked: null,
	};
}

export function rightCount(results: boolean[]): number {
	return results.filter(Boolean).length;
}
