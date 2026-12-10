export type MeasureText = (text: string, size: number) => number;

const ELLIPSIS = "…";

export function fitSize(
	measure: MeasureText,
	texts: string[],
	maxWidth: number,
	largest: number,
	smallest: number,
): number {
	for (let size = largest; size > smallest; size -= 2) {
		if (texts.every((text) => measure(text, size) <= maxWidth)) return size;
	}
	return smallest;
}

export function truncate(
	measure: MeasureText,
	text: string,
	size: number,
	maxWidth: number,
): string {
	if (measure(text, size) <= maxWidth) return text;
	let end = text.length;
	while (
		end > 0 &&
		measure(`${text.slice(0, end).trimEnd()}${ELLIPSIS}`, size) > maxWidth
	) {
		end--;
	}
	return `${text.slice(0, end).trimEnd()}${ELLIPSIS}`;
}

export function wrapLines(
	measure: MeasureText,
	text: string,
	size: number,
	maxWidth: number,
	maxLines: number,
): string[] {
	const lines: string[] = [];
	for (const word of text.split(/\s+/).filter(Boolean)) {
		const last = lines.at(-1);
		if (last !== undefined && measure(`${last} ${word}`, size) <= maxWidth) {
			lines[lines.length - 1] = `${last} ${word}`;
		} else {
			lines.push(word);
		}
	}
	const kept = lines.slice(0, maxLines);
	if (lines.length > maxLines) {
		kept[maxLines - 1] = lines.slice(maxLines - 1).join(" ");
	}
	return kept.map((line) => truncate(measure, line, size, maxWidth));
}

export const NAME_SEPARATOR = " · ";

/**
 * Wraps a bird's name into at most `maxLines` lines, breaking at spaces or
 * after a hyphen. Returns null when the name can't fit whole: names are never
 * cut short.
 */
export function wrapName(
	measure: MeasureText,
	name: string,
	size: number,
	maxWidth: number,
	maxLines: number,
): string[] | null {
	const pieces = name
		.split(/\s+/)
		.filter(Boolean)
		.flatMap((word, wordIndex) =>
			word
				.split(/(?<=-)/)
				.map((text, i) => ({ text, spaced: wordIndex > 0 && i === 0 })),
		);
	const lines: string[] = [];
	let line = "";
	for (const { text, spaced } of pieces) {
		if (measure(text, size) > maxWidth) return null;
		const joined = line ? `${line}${spaced ? " " : ""}${text}` : text;
		if (!line || measure(joined, size) <= maxWidth) {
			line = joined;
		} else {
			lines.push(line);
			line = text;
		}
	}
	if (line) lines.push(line);
	return lines.length > maxLines ? null : lines;
}

/** Sets whole names into lines with a dot between them, never splitting one. */
export function flowNames(
	measure: MeasureText,
	names: string[],
	size: number,
	maxWidth: number,
): string[][] {
	const separator = measure(NAME_SEPARATOR, size);
	const lines: string[][] = [];
	let used = 0;
	for (const name of names) {
		const width = measure(name, size);
		const line = lines.at(-1);
		if (line && used + separator + width <= maxWidth) {
			line.push(name);
			used += separator + width;
		} else {
			lines.push([name]);
			used = width;
		}
	}
	return lines;
}
