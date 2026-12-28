/**
 * Reading a server function's rejected input on the client.
 *
 * A server function's input validator runs before its handler, so when it
 * rejects the input the failure does not come back in the `{ ok, error }`
 * envelope. It is thrown across the RPC boundary instead, as an error whose
 * message is the zod issue list serialised as JSON (or, if validation ran in
 * the same process, a ZodError with `issues`). This turns either form into the
 * field errors the forms already know how to show.
 */
import type { FieldError } from "./api";

interface Issue {
  path: Array<string | number>;
  message: string;
}

function isIssueList(value: unknown): value is Issue[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (issue) =>
        issue !== null &&
        typeof issue === "object" &&
        Array.isArray((issue as Issue).path) &&
        typeof (issue as Issue).message === "string",
    )
  );
}

/** Field errors for a rejected input, or undefined for any other failure. */
export function rejectedInputFields(error: unknown): FieldError[] | undefined {
  if (!(error instanceof Error)) return undefined;
  let issues: unknown = (error as Error & { issues?: unknown }).issues;
  if (!isIssueList(issues)) {
    try {
      issues = JSON.parse(error.message);
    } catch {
      return undefined;
    }
  }
  if (!isIssueList(issues)) return undefined;
  return issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
}
