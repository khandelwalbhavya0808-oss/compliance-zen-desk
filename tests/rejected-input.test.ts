/**
 * A server function's input validator rejects before the handler runs, so the
 * failure crosses the RPC boundary as a thrown error carrying the zod issue
 * list instead of the `{ ok: false }` envelope. The client must still show the
 * real field messages — "Use at least 10 characters" — not a generic error.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { ApiRequestError } from "@/lib/api";
import { rejectedInputFields } from "@/shared/validation";

const signUpPassword = z.object({
  password: z
    .string()
    .min(10, "Use at least 10 characters")
    .refine((value) => /[a-zA-Z]/.test(value) && /[^a-zA-Z]/.test(value), {
      message: "Include at least one letter and one number or symbol",
    }),
});

function rejection(input: unknown): z.ZodError {
  const result = signUpPassword.safeParse(input);
  if (result.success) throw new Error("expected the input to be rejected");
  return result.error;
}

describe("rejected server-function input", () => {
  it("reads the field messages from the error as it arrives over the wire", () => {
    // What the client receives: a plain Error whose message is the issue list.
    const wire = new Error(rejection({ password: "abcd" }).message);
    expect(rejectedInputFields(wire)).toEqual([
      { path: "password", message: "Use at least 10 characters" },
      { path: "password", message: "Include at least one letter and one number or symbol" },
    ]);
  });

  it("reads a ZodError directly", () => {
    expect(rejectedInputFields(rejection({ password: "abcdefghijk" }))).toEqual([
      { path: "password", message: "Include at least one letter and one number or symbol" },
    ]);
  });

  it("shows the first rule a field breaks", () => {
    const fields = rejectedInputFields(new Error(rejection({ password: "abcd" }).message));
    const error = new ApiRequestError({
      code: "validation_failed",
      status: 422,
      message: "Some fields need attention.",
      ...(fields ? { fields } : {}),
    });
    expect(error.fieldErrors()).toEqual({ password: "Use at least 10 characters" });
  });

  it("leaves every other failure alone", () => {
    expect(rejectedInputFields(new Error("Expected a file upload."))).toBeUndefined();
    expect(rejectedInputFields(new Error("[1, 2, 3]"))).toBeUndefined();
    expect(rejectedInputFields(new Error("[]"))).toBeUndefined();
    expect(rejectedInputFields("not an error")).toBeUndefined();
    expect(rejectedInputFields(undefined)).toBeUndefined();
  });
});
