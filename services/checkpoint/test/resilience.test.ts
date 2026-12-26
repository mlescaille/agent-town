import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  agentSpiffe,
  createJustification,
  createUserRequest,
  initKeystore,
  issueLicense,
  loadKeystore,
} from "@agentlicense/core";
import { describe, expect, it } from "vitest";

import { startLog } from "../../log/src/server.js";
import { startPdp } from "../../pdp/src/server.js";
import { startCheckpoint } from "../src/server.js";

describe("Checkpoint edge cases and resilience", () => {
  it("denies missing license cleanly and returns 502 without deadlocking when upstream is unreachable", async () => {
    const home = await mkdtemp(join(tmpdir(), "agent-license-edge-"));
    const running: Array<{ close: () => Promise<void> }> = [];
    try {
      initKeystore(home);
      const keys = loadKeystore(home);
      const log = await startLog({ home, port: 0 });
      running.push(log);
      const pdp = await startPdp({ port: 0 });
      running.push(pdp);
      const checkpoint = await startCheckpoint({
        home,
        port: 0,
        pdpUrl: pdp.url,
        logUrl: log.url,
        upstreamUrl: "http://127.0.0.1:1",
      });
      running.push(checkpoint);

      // 1. Missing action -> 400 malformed
      const badBody = await fetch(`${checkpoint.url}/v1/invoke`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(badBody.status).toBe(400);

      // 2. Missing license -> 403 denied & logged
      const noLicense = await fetch(`${checkpoint.url}/v1/invoke`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "calendar.read", location: "calendar:primary" }),
      });
      expect(noLicense.status).toBe(403);

      // 3. Valid license with unreachable upstream -> 502, and queue still serves follow-up requests
      const userRequestJws = createUserRequest({
        userId: "user:alice",
        userKey: keys.user("user:alice"),
        agent: agentSpiffe("planner"),
        mandate: { type: "user_goal", goal: "Read primary calendar" },
        authorizationDetails: [
          {
            type: "urn:agent-license:tool",
            actions: ["calendar.read"],
            locations: ["calendar:primary"],
            budget: { max_calls: 5 },
          },
        ],
        ttlSeconds: 300,
      });

      const issued = issueLicense({
        userRequestJws,
        issuerKey: keys.issuer,
        userKeys: keys.userPublic(),
        agentKeys: keys.agentPublic(),
        ttlSeconds: 300,
      });

      const justification = createJustification({
        license: issued.claims,
        agentKey: keys.agent("planner"),
        action: "calendar.read",
        location: "calendar:primary",
        basis: "user_goal",
        goal: "Read primary calendar",
        why: "Checking calendar events.",
      });

      const res = await fetch(`${checkpoint.url}/v1/invoke`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "agent-license": issued.license,
          "agent-justification": justification,
        },
        body: JSON.stringify({
          action: "calendar.read",
          location: "calendar:primary",
          user_request: userRequestJws,
        }),
      });
      expect(res.status).toBe(502);

      // Confirm checkpoint health and queue remain responsive afterward
      const health = await fetch(`${checkpoint.url}/health`);
      expect(health.status).toBe(200);
    } finally {
      for (const svc of running.reverse()) await svc.close();
      await rm(home, { recursive: true, force: true });
    }
  });
});
