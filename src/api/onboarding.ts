/**
 * Guided first run: create, and later remove, one sample UK employee and
 * contract so a new organisation sees a real finding without data entry.
 */
import { mutation } from "./rpc";
import { authorizedMutation } from "./guard";
import { enforceRateLimit, RATE_LIMITS } from "@/server/core/rate-limit";
import { createSampleContract, removeSampleData } from "@/server/domain/sample";

/**
 * Needs both halves of what it does: adding an employee and uploading a
 * contract. The guard checks the first; the second is checked before any work.
 */
export const createSampleContractFn = mutation.handler(async () =>
  authorizedMutation("onboarding.sample_create", "employees:write", async (context) => {
    context.require("contracts:upload");
    // The sample goes through the upload pipeline, so it counts as an upload.
    enforceRateLimit(RATE_LIMITS.upload, context.user.id);
    return createSampleContract(context);
  }),
);

/** Removes only the record the guided first run created. */
export const removeSampleDataFn = mutation.handler(async () =>
  authorizedMutation("onboarding.sample_remove", "employees:write", (context) =>
    removeSampleData(context),
  ),
);
