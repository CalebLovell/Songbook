import { MAIN_CONTENT_ID } from "~/lib/main-content.ts";

/** Back to the top of `main`, the only scroller, when a view is swapped in place. */
export function scrollPageToTop() {
	document.getElementById(MAIN_CONTENT_ID)?.scrollTo({ top: 0 });
}
