/**
 * Nitro runtime plugin: runs once when the server process starts, before it
 * listens. Registered in vite.config.ts.
 *
 * The configuration check lives here rather than in src/server.ts because
 * Nitro loads that entry lazily, on the first request: a check there would let
 * a misconfigured deployment log "Listening on" and pass a health check first.
 * Production only; see checkConfigAtProcessStart.
 */
import { definePlugin } from "nitro";

import { checkConfigAtProcessStart } from "../core/startup-config";

export default definePlugin(() => {
  checkConfigAtProcessStart();
});
