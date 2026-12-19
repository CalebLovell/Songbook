import type { TooltipContentProps } from "recharts";

import { plural } from "~/lib/number-format.ts";

export function ChartValueTooltip({
	active,
	label,
	payload,
	formatLabel,
	unit = "detection",
	units,
}: TooltipContentProps & {
	formatLabel?: (label: unknown) => string;
	/** What one of the values is, singular. */
	unit?: string;
	/** The plural, when adding an s is wrong. */
	units?: string;
}) {
	const raw = payload?.[0]?.value;
	const value = Number(raw);
	const shown = active && raw != null && !Number.isNaN(value);

	const bucket = formatLabel ? formatLabel(label) : String(label ?? "");
	return (
		<div
			aria-hidden
			className={
				shown
					? "block rounded-sm border border-line bg-paper-raised px-2 py-1 text-[13px] text-ink"
					: undefined
			}
		>
			{shown && (
				<>
					<span className="font-semibold">{bucket}</span>
					{` — ${value.toLocaleString()} ${plural(value, unit, units)}`}
				</>
			)}
		</div>
	);
}
