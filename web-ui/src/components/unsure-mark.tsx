import { CircleHelp } from "lucide-react";

import { GlyphChip } from "~/components/glyph-chip.tsx";
import { UNSURE_NOTE } from "~/lib/review-data.ts";

export function UnsureMark({
	tooltip = UNSURE_NOTE,
	className = "",
}: {
	tooltip?: string;
	className?: string;
}) {
	return (
		<GlyphChip
			icon={CircleHelp}
			label={`Not sure: ${tooltip}`}
			tooltip={tooltip}
			className={`border border-toast-warning-line bg-toast-warning-fill text-bark ${className}`}
		/>
	);
}
