import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import {
  Bell,
  FileText,
  History,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Radar,
  Scale,
  Settings,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { initials } from "@/lib/format";
import { useSession, useSignOut } from "@/lib/api";
import { ActionButton } from "@/components/actions";
import { DemoTag } from "@/components/status";
import { ROLE_LABELS } from "@/shared/types";
import { can, type Permission } from "@/shared/permissions";

const NAV = [
  {
    to: "/app",
    label: "Overview",
    icon: LayoutDashboard,
    exact: true,
    permission: "organization:read",
  },
  {
    to: "/app/changes",
    label: "Legal changes",
    icon: Scale,
    exact: false,
    permission: "regulatory:read",
  },
  {
    to: "/app/issues",
    label: "Review queue",
    icon: ListChecks,
    exact: false,
    permission: "issues:read",
  },
  {
    to: "/app/contracts",
    label: "Contracts",
    icon: FileText,
    exact: false,
    permission: "contracts:read",
  },
  {
    to: "/app/employees",
    label: "Employees",
    icon: Users,
    exact: false,
    permission: "employees:read",
  },
  {
    to: "/app/monitoring",
    label: "Monitoring",
    icon: Radar,
    exact: false,
    permission: "regulatory:read",
  },
  { to: "/app/audit", label: "Audit trail", icon: History, exact: false, permission: "audit:read" },
  {
    to: "/app/settings",
    label: "Settings",
    icon: Settings,
    exact: false,
    permission: "organization:read",
  },
] as const satisfies ReadonlyArray<{
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  exact: boolean;
  permission: Permission;
}>;

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();
  const session = useSession();
  const signOut = useSignOut({
    onSuccess: () => {
      toast.success("Signed out");
      void navigate({ to: "/sign-in" });
    },
  });

  const user = session.data?.authenticated ? session.data.user : undefined;
  const organization = session.data?.authenticated ? session.data.organization : undefined;
  const unread = session.data?.authenticated ? session.data.unreadNotifications : 0;
  const visibleNav = NAV.filter((item) => (user ? can(user.role, item.permission) : false));

  const sidebar = (
    <div className="flex h-full flex-col border-r border-border bg-sidebar">
      <div className="flex items-center justify-between px-5 py-5">
        <Link to="/" className="font-display text-lg tracking-tight text-ink">
          Kindred<span className="text-terracotta">.</span>
        </Link>
        <button className="lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="px-5 pb-4">
        <div className="rounded-md border border-border bg-card px-3 py-2.5">
          <p className="label-caps">Organisation</p>
          <p className="mt-1 truncate text-sm font-medium text-ink">{organization?.name ?? "—"}</p>
          <p className="text-xs text-muted-foreground">
            {organization
              ? `${organization.entityCount} ${organization.entityCount === 1 ? "entity" : "entities"} · ${organization.countryCount} ${organization.countryCount === 1 ? "country" : "countries"}`
              : "—"}
          </p>
          {organization?.isDemo && (
            <div className="mt-2">
              <DemoTag />
            </div>
          )}
        </div>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3">
        {visibleNav.map((item) => {
          const active = item.exact ? pathname === item.to : pathname.startsWith(item.to);
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setOpen(false)}
              className={cn(
                "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                active
                  ? "bg-accent font-medium text-espresso"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              <Icon className={cn("h-4 w-4", active ? "text-terracotta" : "")} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="space-y-3 border-t border-border px-5 py-4">
        <Link
          to="/app/notifications"
          onClick={() => setOpen(false)}
          className="flex items-center justify-between rounded-md px-1 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <span className="flex items-center gap-3">
            <Bell className="h-4 w-4" />
            Notifications
          </span>
          {unread > 0 && (
            <span className="rounded-full bg-terracotta px-1.5 py-0.5 text-[10px] font-semibold text-terracotta-foreground">
              {unread}
            </span>
          )}
        </Link>

        <div className="flex items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-espresso text-xs font-semibold text-primary-foreground">
            {user ? initials(user.name) : "—"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-ink">{user?.name ?? "—"}</p>
            <p className="text-xs text-muted-foreground">{user ? ROLE_LABELS[user.role] : ""}</p>
          </div>
          <button
            onClick={() => signOut.mutate()}
            aria-label="Sign out"
            title="Sign out"
            className="text-muted-foreground transition-colors hover:text-terracotta"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <div className="flex items-center justify-between border-b border-border bg-sidebar px-4 py-3 lg:hidden">
        <Link to="/" className="font-display text-base text-ink">
          Kindred<span className="text-terracotta">.</span>
        </Link>
        <button onClick={() => setOpen(true)} aria-label="Open menu">
          <Menu className="h-5 w-5" />
        </button>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            className="absolute inset-0 bg-ink/30"
            onClick={() => setOpen(false)}
            aria-label="Close menu overlay"
          />
          <div className="absolute inset-y-0 left-0 w-72">{sidebar}</div>
        </div>
      )}

      <div className="lg:grid lg:grid-cols-[16rem_1fr]">
        <aside className="sticky top-0 hidden h-screen lg:block">{sidebar}</aside>
        <main className="min-w-0">{children}</main>
      </div>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  back,
}: {
  eyebrow?: string | undefined;
  title: string;
  description?: string | undefined;
  actions?: ReactNode | undefined;
  back?: { to: string; label: string } | undefined;
}) {
  return (
    <div className="border-b border-border bg-card px-5 py-7 sm:px-8">
      {back && (
        <Link
          to={back.to}
          className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-terracotta"
        >
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          {eyebrow && <p className="label-caps">{eyebrow}</p>}
          <h1 className="mt-1.5 font-display text-2xl text-ink sm:text-[1.75rem]">{title}</h1>
          {description && (
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * Labels a sample record — the guided first run's employee, contract and the
 * issues raised on them — so nobody mistakes it for their own staff. Inside the
 * demo organisation everything is sample data and the sidebar already says so,
 * so the per-record label is left out there.
 */
export function SampleTag({ sample }: { sample: boolean }) {
  const session = useSession();
  const demoOrganization = session.data?.authenticated && session.data.organization?.isDemo;
  if (!sample || demoOrganization) return null;
  return <DemoTag />;
}

/** Renders children only when the signed-in role holds the permission. */
export function RequirePermission({
  permission,
  fallback = null,
  children,
}: {
  permission: Permission;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const session = useSession();
  if (!session.data?.authenticated) return <>{fallback}</>;
  return can(session.data.user.role, permission) ? <>{children}</> : <>{fallback}</>;
}

export function PermissionHint({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-border bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}

export { ActionButton };
