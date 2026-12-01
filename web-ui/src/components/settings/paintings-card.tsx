import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Paintbrush, Send } from "lucide-react";
import { useState } from "react";

import { CardHeader } from "~/components/card-header.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { ConfirmDialog } from "~/components/ui/confirm-dialog.tsx";
import { ShellSized, ShellText } from "~/components/ui/shell.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import {
	requestEveryPaintingFn,
	unpaintedCountQuery,
} from "~/lib/painting-requests.ts";
import { PAGE_QUERY } from "~/lib/query-client.ts";
import { useSkeletonMinimum } from "~/lib/use-skeleton-minimum.ts";

const HEADING_ID = "paintings-heading";
const SAMPLE_SUMMARY = "12 birds heard here have no painting yet.";

export function PaintingsCard() {
	const unpaintedCount = useSkeletonMinimum(
		useQuery({ ...PAGE_QUERY, ...unpaintedCountQuery }).data,
	);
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
	const done = request.isSuccess && request.data.failed === 0;
	const button = (
		<Button
			type="button"
			variant="outline"
			size="default"
			icon={done ? Check : Paintbrush}
			disabled={done || !unpaintedCount}
			onClick={() => setConfirming(true)}
		>
			{done ? "Requested" : "Request paintings"}
		</Button>
	);

	return (
		<Card as="section" aria-labelledby={HEADING_ID}>
			<CardHeader as="h2" titleId={HEADING_ID} title="Paintings" />
			<div className="flex flex-wrap items-center justify-between gap-page pt-page">
				{unpaintedCount === undefined ? (
					<>
						<ShellText strut={SAMPLE_SUMMARY} className="text-sm" />
						<ShellSized>{button}</ShellSized>
					</>
				) : (
					<>
						<p className="text-muted-foreground text-sm">
							{summaryFor(unpaintedCount)}
						</p>
						{button}
					</>
				)}
			</div>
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
		</Card>
	);
}

function summaryFor(unpaintedCount: number): string {
	if (unpaintedCount === 0) return "Every bird heard here has a painting.";
	if (unpaintedCount === 1) return "1 bird heard here has no painting yet.";
	return `${unpaintedCount.toLocaleString()} birds heard here have no painting yet.`;
}

function describeRequests(unpaintedCount: number): string {
	return unpaintedCount === 1
		? "A request goes out for the one bird heard here that has no painting yet."
		: `A request goes out for each of the ${unpaintedCount.toLocaleString()} birds heard here that have no painting yet.`;
}
