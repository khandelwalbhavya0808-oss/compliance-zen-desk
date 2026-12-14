import { createFileRoute } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { PageHeader, PermissionHint, RequirePermission } from "@/components/app-shell";
import { ActionButton, SelectInput, TextInput, Toggle } from "@/components/actions";
import {
  AsyncSection,
  DefinitionRow,
  EmptyState,
  FormNotice,
  Panel,
  PanelBody,
} from "@/components/panels";
import { CountryTag, InlineNote, MonitoringTag, RoleTag } from "@/components/status";
import { formatDate } from "@/lib/format";
import { RelativeTime } from "@/components/time";
import {
  useInviteUser,
  useNotificationSettings,
  useOrganization,
  organizationQueryOptions,
  useSession,
  useSetNotificationPreference,
  useTeam,
  useUpdateOrganization,
  useUpdateUserRole,
} from "@/lib/api";
import {
  NOTIFICATION_TYPE_DESCRIPTIONS,
  NOTIFICATION_TYPE_LABELS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  ROLES,
  type NotificationType,
  type Role,
} from "@/shared/types";
import { can } from "@/shared/permissions";

export const Route = createFileRoute("/app/settings")({
  loader: ({ context }) => context.queryClient.ensureQueryData(organizationQueryOptions()),
  head: () => ({
    meta: [
      { title: "Settings — Kindred" },
      {
        name: "description",
        content: "Organisation, users and roles, coverage and notification preferences.",
      },
    ],
  }),
  component: SettingsPage,
});

const TABS = ["Organisation", "Users & roles", "Coverage", "Notifications"] as const;

function SettingsPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Organisation");

  return (
    <>
      <PageHeader eyebrow="Configuration" title="Settings" />

      <div className="px-5 py-8 sm:px-8">
        <div className="flex flex-wrap gap-2 border-b border-border pb-4">
          {TABS.map((option) => (
            <button
              key={option}
              onClick={() => setTab(option)}
              className={
                "rounded-md px-3 py-1.5 text-sm transition-colors " +
                (tab === option
                  ? "bg-espresso text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent")
              }
            >
              {option}
            </button>
          ))}
        </div>

        <div className="mt-6 max-w-4xl space-y-6">
          {tab === "Organisation" && <OrganisationTab />}
          {tab === "Users & roles" && <TeamTab />}
          {tab === "Coverage" && <CoverageTab />}
          {tab === "Notifications" && <NotificationsTab />}
        </div>
      </div>
    </>
  );
}

function OrganisationTab() {
  const query = useOrganization();
  const update = useUpdateOrganization();
  const [form, setForm] = useState<{ name: string; headquarters: string } | null>(null);

  const organization = query.data?.organization;
  const values = form ?? {
    name: organization?.name ?? "",
    headquarters: organization?.headquarters ?? "",
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    update.mutate(values, {
      onSuccess: () => {
        setForm(null);
        toast.success("Organisation updated");
      },
      onError: (error) => toast.error(error.message),
    });
  }

  return (
    <AsyncSection query={query} empty={null}>
      {(data) => (
        <>
          <Panel title="Company information">
            <RequirePermission
              permission="organization:update"
              fallback={
                <PanelBody>
                  <dl className="grid gap-4 sm:grid-cols-2">
                    <DefinitionRow label="Legal name" value={data.organization.name} />
                    <DefinitionRow
                      label="Headquarters"
                      value={data.organization.headquarters ?? "—"}
                    />
                    <DefinitionRow
                      label="Employees covered"
                      value={String(data.organization.employeeCount)}
                    />
                    <DefinitionRow
                      label="Contracts tracked"
                      value={String(data.organization.contractCount)}
                    />
                  </dl>
                  <div className="mt-4">
                    <PermissionHint>
                      Only an Admin or Owner can change these details.
                    </PermissionHint>
                  </div>
                </PanelBody>
              }
            >
              <form onSubmit={submit}>
                <PanelBody className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextInput
                      label="Legal name"
                      value={values.name}
                      onChange={(event) => setForm({ ...values, name: event.target.value })}
                    />
                    <TextInput
                      label="Headquarters"
                      value={values.headquarters}
                      onChange={(event) => setForm({ ...values, headquarters: event.target.value })}
                    />
                  </div>
                  <dl className="grid gap-4 border-t border-border pt-4 sm:grid-cols-3">
                    <DefinitionRow
                      label="Employees covered"
                      value={String(data.organization.employeeCount)}
                    />
                    <DefinitionRow
                      label="Contracts tracked"
                      value={String(data.organization.contractCount)}
                    />
                    <DefinitionRow
                      label="Created"
                      value={formatDate(data.organization.createdAt)}
                    />
                  </dl>
                  <FormNotice error={update.error} />
                  <ActionButton
                    type="submit"
                    variant="primary"
                    loading={update.isPending}
                    disabled={form === null}
                  >
                    Save changes
                  </ActionButton>
                </PanelBody>
              </form>
            </RequirePermission>
          </Panel>

          <Panel title="Employing entities" className="mt-6">
            {data.entities.length === 0 ? (
              <EmptyState
                title="No entities recorded"
                description="Entities are the legal employers of record."
              />
            ) : (
              <ul className="divide-y divide-border">
                {data.entities.map((entity) => (
                  <li
                    key={entity.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                  >
                    <span className="text-sm font-medium text-ink">{entity.name}</span>
                    <span className="flex items-center gap-4">
                      <CountryTag code={entity.countryCode} name={entity.countryName} />
                      <span className="text-xs text-muted-foreground">
                        {entity.employeeCount} employee{entity.employeeCount === 1 ? "" : "s"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </AsyncSection>
  );
}

function TeamTab() {
  const query = useTeam();
  const session = useSession();
  const invite = useInviteUser();
  const updateRole = useUpdateUserRole();

  const [form, setForm] = useState({ name: "", email: "", role: "hr" as Role });
  const currentRole = session.data?.authenticated ? session.data.user.role : "viewer";
  const canManage = can(currentRole, "users:update_role");

  function submit(event: FormEvent) {
    event.preventDefault();
    invite.mutate(form, {
      onSuccess: () => {
        toast.success(`${form.name} invited`, {
          description: "They can sign in with a magic link sent to that address.",
        });
        setForm({ name: "", email: "", role: "hr" });
      },
      onError: (error) => toast.error(error.message),
    });
  }

  return (
    <>
      <Panel title="People with access">
        <AsyncSection
          query={query}
          isEmpty={(data) => data.length === 0}
          empty={<EmptyState title="No users yet" />}
        >
          {(members) => (
            <ul className="divide-y divide-border">
              {members.map((member) => (
                <li
                  key={member.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-ink">
                      {member.name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {member.email}
                    </span>
                  </span>
                  <span className="flex items-center gap-4">
                    <span className="text-xs text-muted-foreground">
                      {member.status === "invited" ? (
                        "Invited"
                      ) : (
                        <>
                          Active <RelativeTime value={member.lastActiveAt} />
                        </>
                      )}
                    </span>
                    {canManage ? (
                      <select
                        value={member.role}
                        disabled={updateRole.isPending}
                        onChange={(event) =>
                          updateRole.mutate(
                            { userId: member.id, role: event.target.value },
                            {
                              onSuccess: () =>
                                toast.success(`${member.name} is now ${event.target.value}`),
                              onError: (error) => toast.error(error.message),
                            },
                          )
                        }
                        className="rounded-md border border-border bg-card px-2 py-1 text-xs outline-none focus:border-terracotta"
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>
                            {ROLE_LABELS[role]}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <RoleTag role={ROLE_LABELS[member.role]} />
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </AsyncSection>

        <PanelBody className="border-t border-border">
          <p className="label-caps">What each role can do</p>
          <dl className="mt-3 space-y-2">
            {ROLES.map((role) => (
              <div key={role} className="flex flex-wrap gap-x-3 text-sm">
                <dt className="w-20 shrink-0 font-medium text-ink">{ROLE_LABELS[role]}</dt>
                <dd className="flex-1 text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</dd>
              </div>
            ))}
          </dl>
        </PanelBody>
      </Panel>

      <RequirePermission
        permission="users:invite"
        fallback={
          <div className="mt-6">
            <PermissionHint>
              Only an Admin or Owner can invite colleagues or change roles.
            </PermissionHint>
          </div>
        }
      >
        <Panel title="Invite a colleague" className="mt-6">
          <form onSubmit={submit}>
            <PanelBody className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <TextInput
                  label="Name"
                  required
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
                <TextInput
                  label="Work email"
                  type="email"
                  required
                  value={form.email}
                  onChange={(event) => setForm({ ...form, email: event.target.value })}
                />
                <SelectInput
                  label="Role"
                  value={form.role}
                  onChange={(event) => setForm({ ...form, role: event.target.value as Role })}
                >
                  {ROLES.filter((role) => role !== "owner").map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </SelectInput>
              </div>
              <FormNotice error={invite.error} />
              <ActionButton type="submit" variant="primary" loading={invite.isPending}>
                Send invitation
              </ActionButton>
            </PanelBody>
          </form>
        </Panel>
      </RequirePermission>
    </>
  );
}

function CoverageTab() {
  const query = useOrganization();

  return (
    <AsyncSection query={query} empty={null}>
      {(data) => (
        <Panel
          title="Countries you employ in"
          description="Monitoring is active where Kindred has a rule pack. Everywhere else, contracts are stored and versioned but no regulations are checked."
        >
          {data.coverage.length === 0 ? (
            <EmptyState title="No employees recorded yet" />
          ) : (
            <ul className="divide-y divide-border">
              {data.coverage.map((country) => (
                <li
                  key={country.code}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <span>
                    <CountryTag code={country.code} name={country.name} />
                    <span className="mt-0.5 block">
                      <MonitoringTag monitored={country.monitored} />
                    </span>
                  </span>
                  <span className="text-right text-xs text-muted-foreground">
                    <span className="block">
                      {country.employees} employee{country.employees === 1 ? "" : "s"} ·{" "}
                      {country.contracts} contract
                      {country.contracts === 1 ? "" : "s"}
                    </span>
                    <span className="block">
                      {country.changes} tracked change{country.changes === 1 ? "" : "s"}
                      {country.openIssues > 0 && (
                        <span className="ml-2 font-semibold text-terracotta">
                          {country.openIssues} open
                        </span>
                      )}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </AsyncSection>
  );
}

function NotificationsTab() {
  const query = useNotificationSettings();
  const setPreference = useSetNotificationPreference();

  return (
    <AsyncSection query={query} empty={null}>
      {(data) => (
        <>
          <Panel
            title="What you are told about"
            description="These preferences apply to your account only."
          >
            <ul className="divide-y divide-border">
              {data.preferences.map((preference) => (
                <li
                  key={preference.type}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink">
                      {NOTIFICATION_TYPE_LABELS[preference.type as NotificationType]}
                    </span>
                    <span className="block text-xs leading-relaxed text-muted-foreground">
                      {NOTIFICATION_TYPE_DESCRIPTIONS[preference.type as NotificationType]}
                    </span>
                  </span>
                  <span className="flex items-center gap-5">
                    <span className="flex items-center gap-2">
                      <span className="label-caps">In app</span>
                      <Toggle
                        label={`In-app for ${preference.type}`}
                        checked={preference.inAppEnabled}
                        disabled={setPreference.isPending}
                        onChange={(value) =>
                          setPreference.mutate({ type: preference.type, inAppEnabled: value })
                        }
                      />
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="label-caps">Email</span>
                      <Toggle
                        label={`Email for ${preference.type}`}
                        checked={preference.emailEnabled}
                        disabled={setPreference.isPending}
                        onChange={(value) =>
                          setPreference.mutate({ type: preference.type, emailEnabled: value })
                        }
                      />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel
            title="Email delivery"
            description="Every message is written to an outbox before it is sent, so a delivery failure is visible rather than lost."
            className="mt-6"
          >
            {data.outbox.length === 0 ? (
              <PanelBody>
                <InlineNote>
                  No email has been queued yet. Without a configured mail provider the outbox is the
                  delivery target — set EMAIL_WEBHOOK_URL to hand messages to a real provider.
                </InlineNote>
              </PanelBody>
            ) : (
              <ul className="divide-y divide-border">
                {data.outbox.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-foreground">
                        {entry.subject}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {entry.toEmail}
                      </span>
                    </span>
                    <span className="text-right text-xs">
                      <span
                        className={
                          entry.status === "failed"
                            ? "font-semibold text-terracotta"
                            : entry.status === "sent"
                              ? "font-semibold text-sage"
                              : "text-muted-foreground"
                        }
                      >
                        {entry.status}
                      </span>
                      <span className="block text-muted-foreground">
                        via {entry.provider} · <RelativeTime value={entry.createdAt} />
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </AsyncSection>
  );
}
