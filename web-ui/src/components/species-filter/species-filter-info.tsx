import { InfoTip } from "~/components/ui/info-tip.tsx";

export function SpeciesStatusInfo() {
	return (
		<InfoTip label="Species overrides">
			<ul className="space-y-1">
				<li>
					<strong>This week:</strong> what happens to a species heard this week,
					after the location, rare species and group checks and its override.
				</li>
				<li>
					<strong>Automatic:</strong> no override; the checks decide.
				</li>
				<li>
					<strong>Custom:</strong> once any species is Custom, <em>only</em>{" "}
					Custom species are recorded, and everything else is ignored. Always
					species are added to that list automatically.
				</li>
				<li>
					<strong>Always detect:</strong> recorded all year, whatever the checks
					say.
				</li>
				<li>
					<strong>Never detect:</strong> never recorded.
				</li>
			</ul>
		</InfoTip>
	);
}

export function UnmatchedEntriesInfo() {
	return (
		<InfoTip label="Unmatched list entries" size="default">
			<p>
				Names in the species lists that the installed model doesn't recognise.
				They're usually left over from an older model, or come from a typo in a
				list that was imported or edited by hand. Removing them has no effect on
				detection.
			</p>
		</InfoTip>
	);
}
