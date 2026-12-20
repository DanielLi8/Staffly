import { cn } from "@/lib/utils";

/** A placeholder block in the shape of content that is still loading. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("rounded-md bg-neutral-200/70 animate-pulse motion-reduce:animate-none", className)} />;
}
