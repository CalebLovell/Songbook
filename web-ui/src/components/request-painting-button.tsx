import { useMutation } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, Paintbrush } from "lucide-react";

import { Button } from "~/components/ui/button.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import { canRequestPainting } from "~/lib/painting-eligibility.ts";
import { requestPaintingFn } from "~/lib/painting-requests.ts";

export function RequestPaintingButton({
	comName,
	sciName,
}: {
	comName: string;
	sciName: string | null;
}) {
	const { unlocked } = useRouteContext({ from: "__root__" }).auth;
	const requestPainting = useServerFn(requestPaintingFn);
	const request = useMutation({
		mutationFn: (species: { comName: string; sciName: string }) =>
			requestPainting({ data: species }),
		onSuccess: () => toast.success("Request sent."),
		onError: (cause) => {
			console.error(cause);
			toast.error("Something went wrong. Try again.");
		},
	});
	if (!unlocked || !sciName || !canRequestPainting(sciName)) return null;
	if (request.isSuccess) {
		return (
			<Button variant="outline" size="sm" icon={Check} disabled>
				Requested
			</Button>
		);
	}
	return (
		<Button
			variant="outline"
			size="sm"
			icon={Paintbrush}
			disabled={request.isPending}
			aria-label={`Request a painting of the ${comName}`}
			onClick={() => request.mutate({ comName, sciName })}
		>
			{request.isPending ? "Requesting…" : "Request painting"}
		</Button>
	);
}
