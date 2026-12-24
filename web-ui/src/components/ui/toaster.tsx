import {
	AlertTriangle,
	CheckCircle2,
	CircleAlert,
	Info,
	LoaderCircle,
} from "lucide-react";
import { Toaster as Sonner, toast as sonnerToast } from "sonner";
import { CARD_CLASS } from "~/components/ui/card.tsx";
import { demoJustRefused } from "~/lib/demo.ts";
import { cn } from "~/lib/utils.ts";

// On the demo station a refused change already shows its own notice
// (start.ts), so the action's generic error toast is held back.
export const toast = Object.assign(
	(...args: Parameters<typeof sonnerToast>) => sonnerToast(...args),
	sonnerToast,
	{
		error: (...args: Parameters<typeof sonnerToast.error>) =>
			demoJustRefused() ? 0 : sonnerToast.error(...args),
	},
);

export function Toaster() {
	return (
		<Sonner
			position="top-right"
			swipeDirections={["right"]}
			offset={16}
			mobileOffset={16}
			gap={8}
			visibleToasts={4}
			icons={{
				success: <CheckCircle2 className="size-4 text-moss" />,
				warning: <AlertTriangle className="size-4 text-bark" />,
				error: <CircleAlert className="size-4 text-destructive" />,
				info: <Info className="size-4 text-moss" />,
				loading: (
					<LoaderCircle className="size-4 animate-spin text-muted-foreground" />
				),
			}}
			toastOptions={{
				unstyled: true,
				classNames: {
					toast: cn(
						CARD_CLASS,
						"flex w-full items-start gap-2.5 p-3 text-sm shadow-[0_6px_20px_-8px_color-mix(in_oklab,var(--shade)_28%,transparent)] *:transition-opacity *:duration-200 data-[expanded=false]:data-[front=false]:*:opacity-0 data-[type=success]:border-toast-success-line data-[type=success]:[background:var(--toast-success-fill)] data-[type=warning]:border-toast-warning-line data-[type=warning]:[background:var(--toast-warning-fill)] data-[type=error]:border-toast-error-line data-[type=error]:[background:var(--toast-error-fill)]",
					),
					icon: "relative mt-px flex size-4 shrink-0 items-center justify-center",
					content: "min-w-0 grow space-y-0.5",
					title:
						"font-medium leading-snug text-foreground in-data-[type=error]:text-destructive in-data-[type=success]:text-moss in-data-[type=warning]:text-bark",
					description: "text-muted-foreground text-xs leading-relaxed",
					actionButton:
						"ml-2 shrink-0 self-center rounded-md bg-primary px-2 py-1 font-medium text-primary-foreground text-xs",
				},
			}}
		/>
	);
}
