/**
 * Endpoints reachable without an account.
 */
import { z } from "zod";

import { mutation } from "./rpc";
import { operation } from "./guard";
import { enforceRateLimit, RATE_LIMITS } from "@/server/core/rate-limit";
import { currentIpHash } from "@/server/auth/session";
import { recordDemoRequest } from "@/server/domain/enquiries";

export const requestDemoFn = mutation
  .validator(
    z.object({
      name: z.string().trim().min(2, "Enter your name").max(120),
      email: z.string().trim().email("Enter a valid work email address").max(200),
      company: z.string().trim().min(2, "Enter your company").max(120),
      countries: z.string().trim().max(500).optional(),
    }),
  )
  .handler(async ({ data }) =>
    operation("public.request_demo", async () => {
      const ipHash = currentIpHash();
      enforceRateLimit(RATE_LIMITS.demoRequest, ipHash ?? "anonymous");

      return recordDemoRequest({
        name: data.name,
        email: data.email,
        company: data.company,
        countries: data.countries ?? null,
        ipHash,
      });
    }),
  );
