import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/design-system/utils"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "inline-flex min-w-0 shrink-0 items-center justify-center rounded-md font-medium whitespace-nowrap transition-colors motion-reduce:transition-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline:
          "border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost:
          "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
        selected: "bg-accent text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      layout: {
        inline: "",
        icon: "",
        stacked: "flex-col",
      },
    },
    defaultVariants: {
      variant: "default",
      layout: "inline",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "md",
  layout = "inline",
  asChild = false,
  type = "button",
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    size?: "sm" | "md" | "lg"
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-ui-button=""
      data-variant={variant}
      data-size={size}
      data-layout={layout}
      type={asChild ? undefined : type}
      className={cn(buttonVariants({ variant, layout }), className)}
      {...props}
    />
  )
}

export { Button, buttonVariants }
