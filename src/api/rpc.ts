/**
 * The two server-function builders.
 *
 * Deliberately the only thing in this module: the builder expressions survive
 * into the browser bundle as RPC stubs, so anything imported here would be
 * shipped to the client too. Server-side helpers live in `./guard`, which is
 * imported only from inside handler bodies and is therefore stripped from the
 * client build along with everything it reaches.
 *
 * `query` is for reads (GET); `mutation` is for writes (POST, and therefore
 * behind the CSRF middleware installed in `src/start.ts`).
 */
import { createServerFn } from "@tanstack/react-start";

export const query = createServerFn({ method: "GET" });
export const mutation = createServerFn({ method: "POST" });
