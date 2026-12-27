import { InfoTip } from "~/components/ui/info-tip.tsx";

export function FiltersInfo() {
	return (
		<InfoTip
			label="Filters"
			size="default"
			className="-ms-1.5 -me-1.5 min-[400px]:-me-1.5"
		>
			<p>Filters keep unwanted sounds from being saved.</p>
			<ul className="space-y-1">
				<li>
					<strong>Groups:</strong> removes whole groups, such as insects.
				</li>
				<li>
					<strong>Location:</strong> removes species not found nearby.
				</li>
				<li>
					<strong>Rare:</strong> removes weak matches of rare species.
				</li>
				<li>
					<strong>Exceptions:</strong> always removes or keeps chosen species.
				</li>
			</ul>
		</InfoTip>
	);
}

export function SpeciesStatusInfo() {
	return (
		<InfoTip label="Exceptions">
			<ul className="space-y-1">
				<li>
					<strong>This week:</strong> what happens to a species heard this week,
					after the Groups, Location and Rare filters and its exception.
				</li>
				<li>
					<strong>Automatic:</strong> no exception; the filters decide.
				</li>
				<li>
					<strong>Only these:</strong> once any species is set to this,{" "}
					<em>only</em> those species are saved, and everything else is ignored.
					Always species are added to that list automatically.
				</li>
				<li>
					<strong>Always detect:</strong> saved all year, whatever the filters
					say.
				</li>
				<li>
					<strong>Never detect:</strong> never saved.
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
