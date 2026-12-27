import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group.tsx";

// The pieces the Filters cards share: switch rows and the On/Off switch.

export const STEP_DESCRIPTION_CLASS = "m-0 text-muted-foreground text-sm";
/** One switch row: a name over a muted line, the switch at the end. Groups and checks share it. */
export const SWITCH_ROW_CLASS =
	"flex min-w-0 items-center gap-page px-page py-2 [&+&]:border-t";
// Off and Ignore are the same light red as Never, so a switched-off check reads as off at a glance.
export const OFF_CLASS =
	"data-[state=on]:bg-[color-mix(in_oklab,var(--clay)_20%,var(--paper-raised))] data-[state=on]:text-destructive";

/** A filter is on or off. A group isn't a filter but what one lets through, so it says what happens to it. */
const SWITCH_WORDS = {
	filter: ["On", "Off"],
	group: ["Keep", "Ignore"],
} as const;

/** Two joined segments; the second is drawn in light red while it's chosen. */
export function OnOffSwitch({
	labelId,
	on,
	kind = "filter",
	onChange,
}: {
	labelId?: string;
	kind?: keyof typeof SWITCH_WORDS;
	on: boolean;
	onChange?: (on: boolean) => void;
}) {
	const [onWord, offWord] = SWITCH_WORDS[kind];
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
			<ToggleGroupItem value="on">{onWord}</ToggleGroupItem>
			<ToggleGroupItem value="off" className={OFF_CLASS}>
				{offWord}
			</ToggleGroupItem>
		</ToggleGroup>
	);
}
