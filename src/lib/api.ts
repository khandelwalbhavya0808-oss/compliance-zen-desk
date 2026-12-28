/**
 * Client data layer.
 *
 * Every screen reads through these hooks; none of them holds its own copy of
 * server state. The envelope from the server is unwrapped here into either data
 * or a typed `ApiRequestError`, so components can branch on `error.code`
 * ("forbidden", "workflow_state", "validation_failed") instead of matching on
 * message strings.
 *
 * Each read is published twice: as a `*QueryOptions` factory that route loaders
 * prefetch during server rendering, and as a hook the component uses. That is
 * what makes a workspace page arrive with its data already in the markup rather
 * than showing a spinner after hydration.
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions,
} from "@tanstack/react-query";

import type { ApiError, ApiResponse } from "@/shared/api";
import { rejectedInputFields } from "@/shared/validation";
import {
  getDemoAccess,
  getSession,
  signInFn,
  signOutFn,
  signUpFn,
  requestMagicLinkFn,
} from "@/api/auth";
import {
  createEmployeeFn,
  deleteEmployeeFn,
  getCountryDirectory,
  getEmployeeFn,
  getOrganizationFn,
  getOverview,
  getTeam,
  inviteUserFn,
  listAuditFn,
  listEmployeesFn,
  listEntitiesFn,
  markEmployeeLeftFn,
  reinstateEmployeeFn,
  updateOrganizationFn,
  updateUserRoleFn,
} from "@/api/workspace";
import {
  addContractVersionFn,
  downloadDocumentFn,
  getContractFn,
  getUploadConstraints,
  getVersionFn,
  listContractsFn,
  listUncontractedEmployeesFn,
  uploadContractFn,
} from "@/api/contracts";
import {
  analyzeIssueFn,
  dismissIssueFn,
  getChangeFn,
  getIssueFn,
  getMonitoringStatusFn,
  listChangesFn,
  listIssuesFn,
  openReviewFn,
  runMonitoringFn,
  submitReviewFn,
} from "@/api/compliance";
import {
  getNotificationSettingsFn,
  listNotificationsFn,
  markNotificationReadFn,
  setNotificationPreferenceFn,
} from "@/api/notifications";
import { createSampleContractFn, removeSampleDataFn } from "@/api/onboarding";

export class ApiRequestError extends Error {
  readonly code: ApiError["code"];
  readonly status: number;
  readonly fields: ApiError["fields"];
  readonly details: ApiError["details"];

  constructor(error: ApiError) {
    super(error.message);
    this.name = "ApiRequestError";
    this.code = error.code;
    this.status = error.status;
    this.fields = error.fields;
    this.details = error.details;
  }

  /** Field-level messages keyed by form field name, for inline validation. */
  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    // Keep the first problem per field: validators report in rule order, so the
    // most basic one (e.g. "too short") comes before stricter follow-ups.
    for (const field of this.fields ?? []) out[field.path] ??= field.message;
    return out;
  }
}

export function unwrap<T>(response: ApiResponse<T>): T {
  if (response.ok) return response.data;
  throw new ApiRequestError(response.error);
}

/**
 * Input validators run before a server function's handler, so a rejected input
 * never reaches the envelope: it arrives as a thrown error carrying the zod
 * issue list. This turns it into the same `validation_failed` error the handler
 * would have produced, with field messages for the form.
 */
function validationError(error: unknown): ApiRequestError | undefined {
  const fields = rejectedInputFields(error);
  if (!fields) return undefined;
  return new ApiRequestError({
    code: "validation_failed",
    status: 422,
    message: "Some fields need attention.",
    fields,
  });
}

/** Calls a server function and unwraps its envelope, normalising rejected input. */
export async function call<T>(request: Promise<ApiResponse<T>>): Promise<T> {
  let response: ApiResponse<T>;
  try {
    response = await request;
  } catch (error) {
    throw validationError(error) ?? error;
  }
  return unwrap(response);
}

export const queryKeys = {
  session: ["session"] as const,
  demoAccess: ["demo-access"] as const,
  overview: ["overview"] as const,
  organization: ["organization"] as const,
  team: ["team"] as const,
  countries: ["countries"] as const,
  entities: ["entities"] as const,
  employees: (filters: unknown) => ["employees", filters] as const,
  employee: (id: string) => ["employee", id] as const,
  contracts: (filters: unknown) => ["contracts", filters] as const,
  contract: (id: string) => ["contract", id] as const,
  contractVersion: (id: string) => ["contract-version", id] as const,
  uncontracted: ["uncontracted-employees"] as const,
  uploadConstraints: ["upload-constraints"] as const,
  changes: (filters: unknown) => ["changes", filters] as const,
  change: (id: string) => ["change", id] as const,
  issues: (filters: unknown) => ["issues", filters] as const,
  issue: (id: string) => ["issue", id] as const,
  monitoring: ["monitoring"] as const,
  notifications: (filters: unknown) => ["notifications", filters] as const,
  notificationSettings: ["notification-settings"] as const,
  audit: (filters: unknown) => ["audit", filters] as const,
};

/**
 * A decision anywhere in the compliance workflow moves numbers everywhere else —
 * approving one clause changes the contract, the issue, the regulation's status,
 * the dashboard and the audit trail. Rather than tracking that graph by hand, a
 * mutation invalidates the workspace.
 */
const WORKSPACE_KEYS = [
  "overview",
  "contracts",
  "contract",
  "contract-version",
  "issues",
  "issue",
  "changes",
  "change",
  "employees",
  "employee",
  "audit",
  "notifications",
  "monitoring",
  "session",
  "uncontracted-employees",
];

export function useInvalidateWorkspace() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of WORKSPACE_KEYS) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
}

/* ------------------------------------------------------------------ auth --- */

export const sessionQueryOptions = () => ({
  queryKey: queryKeys.session,
  queryFn: async () => call(getSession()),
  staleTime: 30_000,
});

export const demoAccessQueryOptions = () => ({
  queryKey: queryKeys.demoAccess,
  queryFn: async () => call(getDemoAccess()),
  staleTime: Infinity,
});

export function useSession() {
  return useQuery(sessionQueryOptions());
}

export function useDemoAccess() {
  return useQuery(demoAccessQueryOptions());
}

export function useSignIn(
  options?: UseMutationOptions<unknown, ApiRequestError, { email: string; password: string }>,
) {
  return useMutation({
    mutationFn: async (data: { email: string; password: string }) => call(signInFn({ data })),
    ...options,
  });
}

export function useSignUp(
  options?: UseMutationOptions<
    unknown,
    ApiRequestError,
    { organizationName: string; name: string; email: string; password: string }
  >,
) {
  return useMutation({
    mutationFn: async (data: {
      organizationName: string;
      name: string;
      email: string;
      password: string;
    }) => call(signUpFn({ data })),
    ...options,
  });
}

export function useMagicLink() {
  return useMutation({
    mutationFn: async (data: { email: string }) => call(requestMagicLinkFn({ data })),
  });
}

export function useSignOut(options?: UseMutationOptions<unknown, ApiRequestError, void>) {
  return useMutation({ mutationFn: async () => call(signOutFn()), ...options });
}

/* ------------------------------------------------------------- workspace --- */

export const overviewQueryOptions = () => ({
  queryKey: queryKeys.overview,
  queryFn: async () => call(getOverview()),
});

export const organizationQueryOptions = () => ({
  queryKey: queryKeys.organization,
  queryFn: async () => call(getOrganizationFn()),
});

export const teamQueryOptions = () => ({
  queryKey: queryKeys.team,
  queryFn: async () => call(getTeam()),
});

export const countryDirectoryQueryOptions = () => ({
  queryKey: queryKeys.countries,
  queryFn: async () => call(getCountryDirectory()),
  staleTime: 5 * 60_000,
});

export const entitiesQueryOptions = () => ({
  queryKey: queryKeys.entities,
  queryFn: async () => call(listEntitiesFn()),
});

export type EmployeeFilters = {
  search?: string;
  countryCode?: string;
  subdivisionCode?: string;
  includeLeft?: boolean;
};

export const employeesQueryOptions = (filters: EmployeeFilters = {}) => ({
  queryKey: queryKeys.employees(filters),
  queryFn: async () => call(listEmployeesFn({ data: filters })),
});

export const employeeQueryOptions = (employeeId: string) => ({
  queryKey: queryKeys.employee(employeeId),
  queryFn: async () => call(getEmployeeFn({ data: { employeeId } })),
});

export type AuditFilters = {
  entityType?: string;
  entityId?: string;
  limit?: number;
  offset?: number;
};

export const auditQueryOptions = (filters: AuditFilters = {}) => ({
  queryKey: queryKeys.audit(filters),
  queryFn: async () => call(listAuditFn({ data: filters })),
});

export function useOverview() {
  return useQuery(overviewQueryOptions());
}
export function useOrganization() {
  return useQuery(organizationQueryOptions());
}
export function useTeam() {
  return useQuery(teamQueryOptions());
}
export function useCountryDirectory() {
  return useQuery(countryDirectoryQueryOptions());
}
export function useEntities() {
  return useQuery(entitiesQueryOptions());
}
export function useEmployees(filters: EmployeeFilters = {}) {
  return useQuery(employeesQueryOptions(filters));
}
export function useEmployee(employeeId: string) {
  return useQuery(employeeQueryOptions(employeeId));
}
export function useAudit(filters: AuditFilters = {}) {
  return useQuery(auditQueryOptions(filters));
}

export function useCreateEmployee() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async (data: {
      name: string;
      jobTitle: string;
      countryCode: string;
      subdivisionCode: string | null;
      entityId: string | null;
      employmentType: "permanent" | "fixed_term" | "part_time" | "contractor";
      startDate: string | null;
    }) => call(createEmployeeFn({ data })),
    onSuccess: invalidate,
  });
}

export function useMarkEmployeeLeft() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async (data: { employeeId: string; leftOn: string; reason?: string }) =>
      call(markEmployeeLeftFn({ data })),
    onSuccess: invalidate,
  });
}

export function useReinstateEmployee() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async (data: { employeeId: string }) => call(reinstateEmployeeFn({ data })),
    onSuccess: invalidate,
  });
}

export function useDeleteEmployee() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async (data: { employeeId: string; confirmName: string; reason?: string }) =>
      call(deleteEmployeeFn({ data })),
    onSuccess: invalidate,
  });
}

/** Guided first run: one sample UK employee and contract, run through the real pipeline. */
export function useCreateSampleContract() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async () => call(createSampleContractFn()),
    onSuccess: invalidate,
  });
}

export function useRemoveSampleData() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async () => call(removeSampleDataFn()),
    onSuccess: invalidate,
  });
}

export function useUpdateOrganization() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { name?: string; headquarters?: string }) =>
      call(updateOrganizationFn({ data })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.organization });
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
  });
}

export function useInviteUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { name: string; email: string; role: string }) =>
      call(inviteUserFn({ data: data as never })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.team }),
  });
}

export function useUpdateUserRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { userId: string; role: string }) =>
      call(updateUserRoleFn({ data: data as never })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.team }),
  });
}

/* ------------------------------------------------------------- contracts --- */

export type ContractFilters = {
  search?: string;
  countryCode?: string;
  status?: "compliant" | "action_needed" | "in_review" | "draft" | "not_assessed" | "archived";
  employeeId?: string;
};

export const contractsQueryOptions = (filters: ContractFilters = {}) => ({
  queryKey: queryKeys.contracts(filters),
  queryFn: async () => call(listContractsFn({ data: filters })),
});

export const contractQueryOptions = (contractId: string) => ({
  queryKey: queryKeys.contract(contractId),
  queryFn: async () => call(getContractFn({ data: { contractId } })),
});

export const uncontractedEmployeesQueryOptions = () => ({
  queryKey: queryKeys.uncontracted,
  queryFn: async () => call(listUncontractedEmployeesFn()),
});

export const uploadConstraintsQueryOptions = () => ({
  queryKey: queryKeys.uploadConstraints,
  queryFn: async () => call(getUploadConstraints()),
  staleTime: 5 * 60_000,
});

export function useContracts(filters: ContractFilters = {}) {
  return useQuery(contractsQueryOptions(filters));
}
export function useContract(contractId: string) {
  return useQuery(contractQueryOptions(contractId));
}
export function useUncontractedEmployees() {
  return useQuery(uncontractedEmployeesQueryOptions());
}
export function useUploadConstraints() {
  return useQuery(uploadConstraintsQueryOptions());
}

export function useContractVersion(versionId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.contractVersion(versionId ?? "none"),
    queryFn: async () => call(getVersionFn({ data: { versionId: versionId ?? "" } })),
    enabled: Boolean(versionId),
  });
}

export function useUploadContract() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async (form: FormData) => call(uploadContractFn({ data: form })),
    onSuccess: invalidate,
  });
}

export function useAddContractVersion() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async (form: FormData) => call(addContractVersionFn({ data: form })),
    onSuccess: invalidate,
  });
}

/** Fetches the stored original and hands it to the browser as a download. */
export function useDownloadDocument() {
  return useMutation({
    mutationFn: async (documentId: string) => {
      const file = await call(downloadDocumentFn({ data: { documentId } }));
      const binary = atob(file.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);

      const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.filename;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      return file.filename;
    },
  });
}

/* ------------------------------------------------------------ compliance --- */

export type ChangeFilters = {
  status?: "detected" | "assessing" | "action_required" | "in_review" | "resolved" | "monitoring";
  countryCode?: string;
  relevantOnly?: boolean;
};

export type IssueFilters = {
  status?: string;
  changeId?: string;
  contractId?: string;
  employeeId?: string;
  openOnly?: boolean;
};

export const changesQueryOptions = (filters: ChangeFilters = {}) => ({
  queryKey: queryKeys.changes(filters),
  queryFn: async () => call(listChangesFn({ data: filters })),
});

export const changeQueryOptions = (changeId: string) => ({
  queryKey: queryKeys.change(changeId),
  queryFn: async () => call(getChangeFn({ data: { changeId } })),
});

export const issuesQueryOptions = (filters: IssueFilters = {}) => ({
  queryKey: queryKeys.issues(filters),
  queryFn: async () => call(listIssuesFn({ data: filters as never })),
});

export const issueQueryOptions = (issueId: string) => ({
  queryKey: queryKeys.issue(issueId),
  queryFn: async () => call(getIssueFn({ data: { issueId } })),
});

export const monitoringQueryOptions = () => ({
  queryKey: queryKeys.monitoring,
  queryFn: async () => call(getMonitoringStatusFn()),
});

export function useChanges(filters: ChangeFilters = {}) {
  return useQuery(changesQueryOptions(filters));
}
export function useChange(changeId: string) {
  return useQuery(changeQueryOptions(changeId));
}
export function useIssues(filters: IssueFilters = {}) {
  return useQuery(issuesQueryOptions(filters));
}
export function useIssue(issueId: string) {
  return useQuery(issueQueryOptions(issueId));
}
export function useMonitoringStatus() {
  return useQuery(monitoringQueryOptions());
}

export function useRunMonitoring() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async () => call(runMonitoringFn({ data: {} })),
    onSuccess: invalidate,
  });
}

export function useAnalyzeIssue() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async (issueId: string) => call(analyzeIssueFn({ data: { issueId } })),
    onSuccess: invalidate,
  });
}

export function useOpenReview() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async (issueId: string) => call(openReviewFn({ data: { issueId } })),
    onSuccess: invalidate,
  });
}

export function useSubmitReview() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async (data: {
      issueId: string;
      decision: "approved" | "rejected" | "changes_requested";
      comment?: string;
      editedText?: string;
    }) => call(submitReviewFn({ data })),
    onSuccess: invalidate,
  });
}

export function useDismissIssue() {
  const invalidate = useInvalidateWorkspace();
  return useMutation({
    mutationFn: async (data: { issueId: string; reason: string }) => call(dismissIssueFn({ data })),
    onSuccess: invalidate,
  });
}

/* --------------------------------------------------------- notifications --- */

export type NotificationFilters = { unreadOnly?: boolean; limit?: number };

export const notificationsQueryOptions = (filters: NotificationFilters = {}) => ({
  queryKey: queryKeys.notifications(filters),
  queryFn: async () => call(listNotificationsFn({ data: filters })),
});

export const notificationSettingsQueryOptions = () => ({
  queryKey: queryKeys.notificationSettings,
  queryFn: async () => call(getNotificationSettingsFn()),
});

export function useNotifications(filters: NotificationFilters = {}) {
  return useQuery(notificationsQueryOptions(filters));
}

export function useNotificationSettings() {
  return useQuery(notificationSettingsQueryOptions());
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (notificationId?: string) =>
      call(markNotificationReadFn({ data: notificationId ? { notificationId } : {} })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
  });
}

export function useSetNotificationPreference() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { type: string; emailEnabled?: boolean; inAppEnabled?: boolean }) =>
      call(setNotificationPreferenceFn({ data: data as never })),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: queryKeys.notificationSettings }),
  });
}
