export const DETECTION_WINDOW_SECONDS = 3;
export const DEFAULT_EXTRACTION_SECONDS = 6;

const CENTRED_TOLERANCE_SECONDS = 0.25;
const SMALLEST_MARK_SECONDS = 0.3;
const MERGE_GAP_SECONDS = 0.1;
const LABEL_MIN_FRACTION = 0.3;
const OVERLAP_EPSILON = 0.001;

export const MAX_MARK_ROWS = 3;

export type ClipWindow = {
	comName: string;
	offsetSeconds: number;
};

export type ClipMark = {
	comName: string;
	start: number;
	end: number;
	primary: boolean;
	row: number;
	labelSide: "left" | "right";
	labelReach: number;
};

type Span = { comName: string; start: number; end: number; primary: boolean };

export function clipReachSeconds(extractionSeconds: number): number {
	return (extractionSeconds + DETECTION_WINDOW_SECONDS) / 2;
}

export function placeClipMarks({
	comName,
	windows,
	extractionSeconds,
	durationSeconds,
}: {
	comName: string;
	windows: ClipWindow[];
	extractionSeconds: number;
	durationSeconds: number;
}): ClipMark[] {
	if (!(durationSeconds > 0)) return [];
	const centred =
		Math.abs(durationSeconds - extractionSeconds) <= CENTRED_TOLERANCE_SECONDS;
	const spans = centred
		? centredSpans(comName, windows, durationSeconds)
		: [{ comName, start: 0, end: durationSeconds, primary: true }];
	return stackLabels(mergeSameSpecies(spans), durationSeconds);
}

function centredSpans(
	comName: string,
	windows: ClipWindow[],
	durationSeconds: number,
): Span[] {
	const lead = (durationSeconds - DETECTION_WINDOW_SECONDS) / 2;
	const spans: Span[] = [];
	for (const window of [{ comName, offsetSeconds: 0 }, ...windows]) {
		const start = Math.max(0, lead + window.offsetSeconds);
		const end = Math.min(
			durationSeconds,
			lead + window.offsetSeconds + DETECTION_WINDOW_SECONDS,
		);
		if (end - start < SMALLEST_MARK_SECONDS) continue;
		spans.push({
			comName: window.comName,
			start,
			end,
			primary: window.comName === comName,
		});
	}
	return spans;
}

function mergeSameSpecies(spans: Span[]): Span[] {
	const bySpecies = new Map<string, Span[]>();
	for (const span of spans) {
		const list = bySpecies.get(span.comName) ?? [];
		list.push(span);
		bySpecies.set(span.comName, list);
	}
	const merged: Span[] = [];
	for (const list of bySpecies.values()) {
		list.sort((a, b) => a.start - b.start);
		let current = { ...list[0] };
		for (const span of list.slice(1)) {
			if (span.start <= current.end + MERGE_GAP_SECONDS) {
				current.end = Math.max(current.end, span.end);
			} else {
				merged.push(current);
				current = { ...span };
			}
		}
		merged.push(current);
	}
	return merged;
}

function stackLabels(spans: Span[], durationSeconds: number): ClipMark[] {
	const ordered = [...spans].sort(
		(a, b) => Number(b.primary) - Number(a.primary) || a.start - b.start,
	);
	const taken: [number, number][][] = [];
	const marks: ClipMark[] = [];
	for (const span of ordered) {
		const from = span.start / durationSeconds;
		const to = span.end / durationSeconds;
		const labelSide = from + to > 1 && from > 0 ? "right" : "left";
		const reach = Math.max(to - from, LABEL_MIN_FRACTION);
		const extent: [number, number] =
			labelSide === "left" ? [from, from + reach] : [to - reach, to];
		const row = [...Array(MAX_MARK_ROWS).keys()].find(
			(index) => !(taken[index] ?? []).some((used) => overlaps(used, extent)),
		);
		if (row === undefined) continue;
		taken[row] = [...(taken[row] ?? []), extent];
		marks.push({ ...span, row, labelSide, labelReach: reach });
	}
	return marks;
}

function overlaps(a: [number, number], b: [number, number]): boolean {
	return a[0] < b[1] - OVERLAP_EPSILON && b[0] < a[1] - OVERLAP_EPSILON;
}
