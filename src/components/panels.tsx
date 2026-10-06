import type { ReactNode } from "react";
import { AlertCircle, Inbox, Loader2, Lock } from "lucide-react";

import { cn } from "@/lib/utils";
import { ApiRequestError } from "@/lib/api";

export function Panel({
  title,
  description,
  action,
  children,
  className,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("overflow-hidden rounded-lg border border-border bg-card", className)}>
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary/60 px-5 py-3">
          <div>
            {title && (
              <h2 className="font-display text-sm font-semibold tracking-wide text-ink">{title}</h2>
            )}
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PanelBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("px-5 py-5", className)}>{children}</div>;
}

export function DefinitionRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium text-ink">{value}</dd>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon: Icon = Inbox,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: typeof Inbox;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <Icon className="h-6 w-6 text-muted-foreground" />
      <p className="mt-3 font-display text-base text-ink">{title}</p>
      {description && (
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">
          {description}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2.5 px-6 py-14 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      {label}…
    </div>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <ul className="divide-y divide-border" aria-hidden>
      {Array.from({ length: rows }).map((_, index) => (
        <li key={index} className="flex items-center gap-4 px-5 py-4">
          <span className="h-8 w-8 animate-pulse rounded-full bg-muted" />
          <span className="flex-1 space-y-2">
            <span className="block h-3 w-1/3 animate-pulse rounded bg-muted" />
            <span className="block h-3 w-2/3 animate-pulse rounded bg-muted/70" />
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Error surface. A permission failure reads differently from a broken request —
 * one is an answer, the other is a fault — so they are rendered differently.
 */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const api = error instanceof ApiRequestError ? error : undefined;
  const forbidden = api?.code === "forbidden" || api?.code === "unauthenticated";

  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {forbidden ? (
        <Lock className="h-6 w-6 text-muted-foreground" />
      ) : (
        <AlertCircle className="h-6 w-6 text-terracotta" />
      )}
      <p className="mt-3 font-display text-base text-ink">
        {forbidden ? "You do not have access to this" : "This didn't load"}
      </p>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">
        {api?.message ?? "Something went wrong. Try again in a moment."}
      </p>
      {onRetry && !forbidden && (
        <button
          onClick={onRetry}
          className="mt-5 rounded-md border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
        >
          Try again
        </button>
      )}
    </div>
  );
}

/**
 * One place that decides between loading, error, empty and content — so every
 * list in the product behaves the same way.
 */
export function AsyncSection<T>({
  query,
  empty,
  children,
  isEmpty,
  loadingLabel,
}: {
  query: { data: T | undefined; isPending: boolean; error: unknown; refetch: () => void };
  empty: ReactNode;
  children: (data: T) => ReactNode;
  isEmpty?: (data: T) => boolean;
  loadingLabel?: string;
}) {
  if (query.isPending) return <LoadingState {...(loadingLabel ? { label: loadingLabel } : {})} />;
  if (query.error || query.data === undefined) {
    return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  }
  if (isEmpty?.(query.data)) return <>{empty}</>;
  return <>{children(query.data)}</>;
}

export function StatTile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string | undefined;
  tone?: "sage" | "terracotta" | "ochre" | undefined;
}) {
  const color =
    tone === "sage"
      ? "text-sage"
      : tone === "terracotta"
        ? "text-terracotta"
        : tone === "ochre"
          ? "text-ochre"
          : "text-ink";
  return (
    <div className="bg-card px-6 py-6">
      <p className="label-caps">{label}</p>
      <p className={cn("mt-2 font-display text-4xl", color)}>{value}</p>
      {sub && <p className="mt-1.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1.5 text-xs text-terracotta">{message}</p>;
}

export function FormNotice({ error }: { error: unknown }) {
  if (!error) return null;
  const message =
    error instanceof ApiRequestError ? error.message : "Something went wrong. Try again.";
  return (
    <p className="flex items-start gap-2 rounded-md border border-terracotta/30 bg-terracotta/10 px-3.5 py-2.5 text-sm text-terracotta">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      {message}
    </p>
  );
}
