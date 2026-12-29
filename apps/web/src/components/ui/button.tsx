import * as React from "react";
import { Slot } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../../lib/utils";

const buttonVariants = cva("btn inline-flex items-center justify-center disabled:opacity-50 [&_svg]:shrink-0", {
  variants: {
    variant: { primary: "btn--primary", ghost: "btn--ghost", danger: "btn--danger", icon: "btn--icon" },
    size: { sm: "btn--sm" },
  },
  defaultVariants: { variant: "ghost" },
});
export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  icon?: React.ReactNode;
  ariaLabel?: string;
}
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type = "button", icon, ariaLabel, children, ...props }, ref) => {
    const Comp = asChild ? Slot.Root : "button";
    return (
      <Comp
        ref={ref}
        type={type}
        aria-label={ariaLabel}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      >
        {asChild ? (
          children
        ) : (
          <>
            {variant === "primary" ? <span className="btn-ic">{icon ?? "+"}</span> : icon}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = "Button";
