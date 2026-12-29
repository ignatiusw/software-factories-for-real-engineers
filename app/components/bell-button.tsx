import type { ComponentProps } from "react";
import { Bell } from "lucide-react";
import { cn } from "~/lib/utils";

export const COULD_NOT_LOAD = "Notifications couldn't load. Try again later.";

/** The bell itself. Looks the same whether or not Knock has loaded. */
export function BellButton({
  newCount = 0,
  className,
  ...props
}: ComponentProps<"button"> & { newCount?: number }) {
  return (
    <button
      type="button"
      aria-label={
        newCount > 0 ? `Notifications, ${newCount} new` : "Notifications"
      }
      aria-haspopup="dialog"
      className={cn(
        "relative shrink-0 rounded-md p-1.5 transition-colors enabled:hover:bg-accent enabled:hover:text-accent-foreground",
        className
      )}
      {...props}
    >
      <Bell className="size-5" />
      {newCount > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">
          {newCount > 9 ? "9+" : newCount}
        </span>
      )}
    </button>
  );
}
