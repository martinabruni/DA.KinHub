import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "./utils";

const flow = cva("flex min-w-0", {
  variants: {
    direction: { stack: "flex-col", row: "flex-row" },
    gap: { none: "gap-0", xs: "gap-1", sm: "gap-2", md: "gap-3", lg: "gap-4", xl: "gap-6" },
    align: { start: "items-start", center: "items-center", end: "items-end", stretch: "items-stretch" },
    justify: { between: "justify-between", center: "justify-center" },
  },
  defaultVariants: { direction: "stack", gap: "md" },
});

export function Flow({
  asChild = false, direction, gap, align, justify, className, ...props
}: ComponentProps<"div"> & VariantProps<typeof flow> & { asChild?: boolean }) {
  const Component = asChild ? Slot.Root : "div";
  return <Component className={cn(flow({ direction, gap, align, justify }), className)} {...props} />;
}
