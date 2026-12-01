import { useMutation } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, Paintbrush, Send } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button.tsx";
import { ConfirmDialog } from "~/components/ui/confirm-dialog.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import { requestEveryPaintingFn } from "~/lib/painting-requests.ts";

export function RequestEveryPaintingButton({
	unpaintedCount,
}: {
	unpaintedCount: number | null;
}) {
	const { unlocked } = useRouteContext({ from: "__root__" }).auth;
	const [confirming, setConfirming] = useState(false);
	const requestEveryPainting = useServerFn(requestEveryPaintingFn);
	const request = useMutation({
		mutationFn: () => requestEveryPainting(),
		onSuccess: ({ failed }) => {
			setConfirming(false);
			if (failed > 0) toast.error("Some requests failed. Try again.");
			else toast.success("Requests sent.");
		},
		onError: (cause) => {
			console.error(cause);
			toast.error("Something went wrong. Try again.");
		},
	});
	if (!unlocked) return null;
	const done = request.isSuccess && request.data.failed === 0;

	return (
		<>
			<Button
				variant="outline"
				size="lg"
				icon={done ? Check : Paintbrush}
				disabled={done || !unpaintedCount}
				aria-label="Request paintings"
				title={titleFor(unpaintedCount, done)}
				className="shrink-0 max-sm:pointer-coarse:w-9 max-sm:w-8.5 max-sm:px-0"
				onClick={() => setConfirming(true)}
			>
				<span className="max-sm:sr-only">Request paintings</span>
			</Button>
			{confirming && unpaintedCount ? (
				<ConfirmDialog
					title="Request every missing painting?"
					description={describeRequests(unpaintedCount)}
					confirmIcon={Send}
					confirmLabel={request.isPending ? "Sending…" : "Send requests"}
					pending={request.isPending}
					onCancel={() => setConfirming(false)}
					onConfirm={() => request.mutate()}
				/>
			) : null}
		</>
	);
}

function titleFor(unpaintedCount: number | null, done: boolean): string {
	if (done) return "Paintings requested";
	if (unpaintedCount === 0) return "Every bird here has a painting";
	return "Request a painting of every bird here without one";
}

function describeRequests(unpaintedCount: number): string {
	return unpaintedCount === 1
		? "A request goes out for the one bird heard here that has no painting yet."
		: `A request goes out for each of the ${unpaintedCount.toLocaleString()} birds heard here that have no painting yet.`;
}
