import { createElement, type ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const typography = cva("wrap-anywhere", {
  variants: {
    variant: {
      body: "text-base",
      title: "text-xl font-semibold tracking-tight",
      section: "text-sm font-semibold",
      detail: "text-sm",
      caption: "text-xs font-medium",
      trace: "font-mono text-xs",
      brand: "font-mono text-sm font-semibold tracking-tight",
    },
    tone: {
      default: "text-foreground",
      muted: "text-muted-foreground",
      danger: "text-destructive",
    },
  },
  defaultVariants: { variant: "body" },
});

export function Text<Tag extends "p" | "span" | "h1" | "h2" = "p">({
  as, variant, tone, className, ...props
}: { as?: Tag } & VariantProps<typeof typography> & ComponentProps<NoInfer<Tag>>) {
  return createElement(as ?? "p", { ...props, className: cn(typography({ variant, tone }), className) });
}
