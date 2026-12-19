import type { ReactNode } from "react";

import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group.tsx";

// The pieces every Overview card shares: a heading, switch rows and the On/Off switch.

export const STEP_DESCRIPTION_CLASS = "m-0 text-muted-foreground text-sm";
/** One switch row: a name over a muted line, the switch at the end. Groups and checks share it. */
export const SWITCH_ROW_CLASS =
	"flex min-w-0 items-center gap-page px-page py-2.5 [&+&]:border-t";
// Off is the table's Never red, so a switched-off check reads as off at a glance.
export const OFF_CLASS =
	"data-[state=on]:bg-[color-mix(in_oklab,var(--clay)_20%,var(--paper-raised))] data-[state=on]:text-destructive";

/** A card's title (an h2) and one muted line under it. */
export function SectionHeading({
	title,
	titleId,
	description,
	action,
}: {
	title: string;
	titleId: string;
	description: ReactNode;
	action?: ReactNode;
}) {
	return (
		<div className="flex flex-wrap items-center gap-page">
			<div className="min-w-0 flex-1 basis-60">
				<h2 id={titleId} className="m-0 font-semibold text-base">
					{title}
				</h2>
				{description}
			</div>
			{action ? <div className="ml-auto max-w-full">{action}</div> : null}
		</div>
	);
}

/** On/Off as two joined segments; Off is drawn in light red while it's chosen. */
export function OnOffSwitch({
	labelId,
	on,
	onChange,
}: {
	labelId?: string;
	on: boolean;
	onChange?: (on: boolean) => void;
}) {
	return (
		<ToggleGroup
			type="single"
			variant="outline"
			aria-labelledby={labelId}
			className="shrink-0"
			value={on ? "on" : "off"}
			onValueChange={(next) => {
				if (next && next !== (on ? "on" : "off")) onChange?.(next === "on");
			}}
		>
			<ToggleGroupItem value="on">On</ToggleGroupItem>
			<ToggleGroupItem value="off" className={OFF_CLASS}>
				Off
			</ToggleGroupItem>
		</ToggleGroup>
	);
}
