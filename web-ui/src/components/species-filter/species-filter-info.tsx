import { InfoTip } from "~/components/ui/info-tip.tsx";

export function FiltersInfo() {
	return (
		<InfoTip label="Filters" size="control">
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
