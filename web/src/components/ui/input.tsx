import * as React from "react"
import { cn } from "@/design-system/utils"
import { fieldStyle } from "@/design-system/fields"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        fieldStyle,
        "h-(--control-md) px-3 text-base md:text-sm",
        className
      )}
      {...props}
    />
  )
}

export { Input }
