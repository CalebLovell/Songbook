import { Maximize } from "lucide-react";

import { enterFullScreen } from "~/components/display-mode.tsx";
import { HEADER_PILL_CLASS } from "~/components/ui/button.tsx";
import { ButtonLink } from "~/components/ui/button-link.tsx";
import { cn } from "~/lib/utils.ts";

export function DisplayLink({
	shape = "pill",
	className,
}: {
	shape?: "pill" | "plain";
	className?: string;
}) {
	return (
		<ButtonLink
			to="/display"
			variant="outline"
			size={shape === "pill" ? "lg" : "default"}
			icon={Maximize}
			onClick={enterFullScreen}
			className={cn(shape === "pill" && HEADER_PILL_CLASS, className)}
		>
			Display
		</ButtonLink>
	);
}
