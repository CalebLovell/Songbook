import {
	type ReactNode,
	startTransition,
	useEffect,
	useRef,
	useState,
} from "react";

import { DEMO_BUILD } from "~/lib/demo-build.ts";

// A card gets its turn this close to the screen, or after this long anywhere.
const NEAR = "200px";
const ANYWHERE_MS = 10_000;

type Card = { show: () => void };

const waiting: Card[] = [];
let showing: Card | null = null;
let settled = !DEMO_BUILD;

function showNext() {
	showing = waiting.shift() ?? null;
	if (!showing) {
		settled = true;
		return;
	}
	const { show } = showing;
	setTimeout(() => startTransition(show));
}

/**
 * In the demo, while it first opens, shows heavy cards one after another, those near
 * the screen first, so a phone can still scroll and tap. After that it
 * does nothing.
 */
export function InTurn({
	fallback,
	children,
}: {
	fallback: ReactNode;
	children: ReactNode;
}) {
	const [shown, setShown] = useState(settled);
	const marker = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		const stand = marker.current?.nextElementSibling;
		if (shown || !stand) return;
		const card: Card = { show: () => setShown(true) };
		const queue = () => {
			stopWaiting();
			waiting.push(card);
			if (!showing) showNext();
		};
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) queue();
			},
			{ rootMargin: NEAR },
		);
		const timer = setTimeout(queue, ANYWHERE_MS);
		const stopWaiting = () => {
			observer.disconnect();
			clearTimeout(timer);
		};
		observer.observe(stand);
		return () => {
			stopWaiting();
			// Runs once the card is on the page, or gone before its turn.
			if (showing === card) showNext();
			else if (waiting.includes(card)) waiting.splice(waiting.indexOf(card), 1);
		};
	}, [shown]);

	if (shown) return children;
	return (
		<>
			<span ref={marker} hidden />
			{fallback}
		</>
	);
}
