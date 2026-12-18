import { z } from "zod";

/**
 * What a board without a browser is showing, and how a touch changes it. The
 * board keeps only the place's name and passes on each touch; the station
 * works out where it leads and draws it, so the layout lives here alone.
 */
export const DISPLAY_VIEWS = ["birds", "list", "activity"] as const;
export type DisplayView = (typeof DISPLAY_VIEWS)[number];

/** A view, how far down it is scrolled, and the bird opened from it, if any. */
export type DisplayPlace = {
	view: DisplayView;
	page: number;
	/** The bird's slug. */
	bird: string | null;
};

export const HOME: DisplayPlace = { view: "birds", page: 0, bird: null };

/** "birds", "list.2" or "list.2~northern-cardinal". */
export function placeName({ view, page, bird }: DisplayPlace): string {
	return `${view}${page > 0 ? `.${page}` : ""}${bird ? `~${bird}` : ""}`;
}

const PLACE = /^(birds|list|activity)(?:\.(\d{1,3}))?(?:~([a-z0-9-]{1,80}))?$/;

/** Anything unknown is home: a board can't be stranded by a name from an older release. */
export function placeFrom(name: string | undefined): DisplayPlace {
	const match = name ? PLACE.exec(name) : null;
	if (!match) return HOME;
	return {
		view: match[1] as DisplayView,
		page: Number(match[2] ?? 0),
		bird: match[3] ?? null,
	};
}

/** A touch, as the board reports it: a tap, or which way a finger swept. */
export type DisplayTouch =
	| { kind: "tap"; x: number; y: number }
	| { kind: "swipe"; toward: "left" | "right" | "up" | "down" }
	| { kind: "home" };

export const displayTouchSchema = z
	.string()
	.regex(/^(tap\.\d{1,4}\.\d{1,4}|left|right|up|down|home)$/)
	.transform((text): DisplayTouch => {
		if (text === "home") return { kind: "home" };
		if (!text.startsWith("tap")) {
			return {
				kind: "swipe",
				toward: text as "left" | "right" | "up" | "down",
			};
		}
		const [, x, y] = text.split(".");
		return { kind: "tap", x: Number(x), y: Number(y) };
	});

/** What a drawn screen knows about itself, for working out where a touch leads. */
export type DrawnPlace = {
	/** The place drawn: a page past the end shows the last, a bird gone shows its view. */
	place: DisplayPlace;
	pages: number;
	placeAt: (x: number, y: number) => DisplayPlace | null;
	/** A message in place of every view, such as No birds yet: nowhere to go from it. */
	alone?: boolean;
};

function stepView(place: DisplayPlace, by: number): DisplayPlace {
	const index = DISPLAY_VIEWS.indexOf(place.view) + by;
	const view =
		DISPLAY_VIEWS[Math.min(DISPLAY_VIEWS.length - 1, Math.max(0, index))];
	return view === place.view ? place : { view, page: 0, bird: null };
}

/** Where a sideways swipe leads: the next view, or back from a bird. */
export function swipedTo(
	place: DisplayPlace,
	toward: "left" | "right",
): DisplayPlace {
	if (place.bird) return { ...place, bird: null };
	// A finger sweeping left pulls in the view on the right, as on a phone.
	return stepView(place, toward === "left" ? 1 : -1);
}

export function touched(
	place: DisplayPlace,
	touch: DisplayTouch,
	drawn: DrawnPlace,
): DisplayPlace {
	if (touch.kind === "home") return HOME;
	if (touch.kind === "tap") return drawn.placeAt(touch.x, touch.y) ?? place;
	if (touch.toward === "left" || touch.toward === "right")
		return swipedTo(place, touch.toward);
	if (place.bird) return place;
	// A finger sweeping up scrolls further down the list.
	const page = place.page + (touch.toward === "up" ? 1 : -1);
	return { ...place, page: Math.min(drawn.pages - 1, Math.max(0, page)) };
}
