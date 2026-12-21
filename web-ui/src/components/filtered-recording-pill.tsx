import { MicOff } from "lucide-react";

import { Hint } from "~/components/ui/hint.tsx";
import { EMPTY } from "~/lib/empty-messages.ts";

export const FILTERED_LABEL = "Filtered";

export function FilteredRecordingPill({
	className = "",
}: {
	className?: string;
}) {
	return (
		<Hint content={EMPTY.window.birdRecordingFiltered}>
			<span
				className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-icon-well px-2.5 font-semibold text-muted-foreground text-xs leading-none max-sm:h-7 ${className}`}
			>
				<MicOff className="size-3" aria-hidden="true" />
				{FILTERED_LABEL}
				<span className="sr-only">: {EMPTY.window.birdRecordingFiltered}</span>
			</span>
		</Hint>
	);
}
