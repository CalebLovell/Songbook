import { ArrowUpRight, Sparkles } from "lucide-react";

const WAITLIST_URL = "https://songbook.kit.com/71019f7efa";
// The clips are other people's recordings, most under CC BY, which asks for credit.
const CREDITS_URL =
	"https://github.com/CalebLovell/Songbook/blob/main/demo/CREDITS.md";

/** Only on the public demo, where nothing can be changed: the card says so
 * and points at getting a station of your own. */
export function DemoCard() {
	return (
		<section
			aria-label="Demo station"
			className="grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-3 rounded-md border bg-card py-2.5 pr-2 pl-2.5"
		>
			<div className="flex size-9 items-center justify-center rounded-full bg-icon-well text-moss">
				<Sparkles aria-hidden="true" className="size-4.5" />
			</div>
			<div className="flex min-w-0 flex-col gap-0.5">
				<p className="m-0 truncate font-semibold text-[0.875rem] text-ink leading-tight">
					Demo station
				</p>
				<p className="m-0 truncate text-muted-foreground text-xs leading-snug">
					<a
						href={CREDITS_URL}
						target="_blank"
						rel="noreferrer"
						className="text-moss no-underline underline-offset-2 hover:text-ink hover:underline"
					>
						Recording credits
					</a>
				</p>
			</div>
			<a
				href={WAITLIST_URL}
				target="_blank"
				rel="noreferrer"
				className="flex pointer-coarse:size-9 size-8.5 items-center justify-center rounded-md text-[color-mix(in_oklab,var(--ink)_70%,var(--moss)_30%)] hover:bg-meadow hover:text-ink"
				aria-label="Get a station of your own"
				title="Get a station of your own"
			>
				<ArrowUpRight aria-hidden="true" className="size-4.5" />
			</a>
		</section>
	);
}
