import * as React from "react"
import { cn } from "@/design-system/utils"
import { fieldStyle } from "@/design-system/fields"

function Textarea({ className, variant = "default", ...props }: React.ComponentProps<"textarea"> & {
  variant?: "default" | "embedded"
}) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        fieldStyle,
        "px-3 py-2 text-base",
        variant === "embedded" && "resize-none border-0 bg-transparent shadow-none focus-visible:outline-offset-0",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
