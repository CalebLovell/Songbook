/** Shared by the demo station's server guard (start.ts) and the client. */
export const DEMO_READ_ONLY_MESSAGE =
	"This is a demo station with sample data, so changes aren't saved.";

let refusedAt = 0;

/** A change was just refused because this is the demo. */
export function noteDemoRefusal() {
	refusedAt = Date.now();
}

/** True for a moment after a refusal, so the action's own "Something went
 * wrong" toast stays quiet and only the demo notice shows. */
export function demoJustRefused(): boolean {
	return Date.now() - refusedAt < 3000;
}

export function isDemoRefusal(error: unknown): boolean {
	return error instanceof Error && error.message === DEMO_READ_ONLY_MESSAGE;
}
