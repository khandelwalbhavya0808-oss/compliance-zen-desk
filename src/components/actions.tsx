import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

type Variant = "primary" | "secondary" | "approve" | "quiet" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-espresso text-primary-foreground hover:bg-ink disabled:hover:bg-espresso",
  secondary: "border border-border bg-card text-foreground hover:bg-accent disabled:hover:bg-card",
  approve: "bg-sage text-sage-foreground hover:bg-sage/90 disabled:hover:bg-sage",
  quiet: "text-muted-foreground hover:bg-accent hover:text-foreground",
  danger: "border border-terracotta/40 bg-terracotta/10 text-terracotta hover:bg-terracotta/15",
};

export interface ActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  loading?: boolean;
  icon?: ReactNode;
}

export function ActionButton({
  variant = "secondary",
  loading = false,
  icon,
  children,
  className,
  disabled,
  ...props
}: ActionButtonProps) {
  return (
    <button
      {...props}
      disabled={disabled || loading}
      aria-busy={loading}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        "disabled:cursor-not-allowed disabled:opacity-55",
        VARIANTS[variant],
        className,
      )}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function TextInput({
  label,
  hint,
  error,
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  return (
    <label className="block">
      <span className="label-caps">{label}</span>
      <input
        {...props}
        aria-invalid={error ? true : undefined}
        className={cn(
          "mt-1.5 w-full rounded-md border bg-card px-3 py-2 text-sm text-foreground outline-none transition-colors",
          "placeholder:text-muted-foreground focus:border-terracotta",
          error ? "border-terracotta" : "border-border",
          className,
        )}
      />
      {hint && !error && <span className="mt-1.5 block text-xs text-muted-foreground">{hint}</span>}
      {error && <span className="mt-1.5 block text-xs text-terracotta">{error}</span>}
    </label>
  );
}

export function SelectInput({
  label,
  error,
  children,
  className,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string }) {
  return (
    <label className="block">
      <span className="label-caps">{label}</span>
      <select
        {...props}
        className={cn(
          "mt-1.5 w-full rounded-md border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-terracotta",
          error ? "border-terracotta" : "border-border",
          className,
        )}
      >
        {children}
      </select>
      {error && <span className="mt-1.5 block text-xs text-terracotta">{error}</span>}
    </label>
  );
}

export function TextareaInput({
  label,
  hint,
  error,
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  hint?: string;
  error?: string;
}) {
  return (
    <label className="block">
      <span className="label-caps">{label}</span>
      <textarea
        {...props}
        className={cn(
          "mt-1.5 w-full rounded-md border bg-card px-3 py-2 text-sm leading-relaxed text-foreground outline-none focus:border-terracotta",
          error ? "border-terracotta" : "border-border",
          className,
        )}
      />
      {hint && !error && <span className="mt-1.5 block text-xs text-muted-foreground">{hint}</span>}
      {error && <span className="mt-1.5 block text-xs text-terracotta">{error}</span>}
    </label>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "border-sage bg-sage" : "border-border bg-muted",
      )}
    >
      <span
        className={cn(
          "absolute top-[3px] h-[18px] w-[18px] rounded-full bg-card transition-transform",
          checked ? "translate-x-[22px]" : "translate-x-[3px]",
        )}
      />
    </button>
  );
}
