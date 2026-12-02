import { afterEach, expect, it, vi } from "vitest";
import {
  createExecutionContext,
  waitOnExecutionContext,
} from "cloudflare:test";
import worker from "../src/index";
import { portfolioPeople, portfolioSummary } from "../src/lib/portfolio";
import {
  testEnv,
  apiRequest,
  authRoute,
  OTHER_TOKEN,
  stubFetch,
} from "./helpers";
afterEach(() => vi.unstubAllGlobals());
it("protects portfolio and identities from non-owners", async () => {
  stubFetch([authRoute]);
  for (const path of [
    "/portfolio",
    "/portfolio/slope26/people",
    "/portfolio/unrivalled/people",
  ])
    for (const token of [null, OTHER_TOKEN]) {
      const ctx = createExecutionContext();
      const res = await worker.fetch(apiRequest(path, { token }), testEnv, ctx);
      await waitOnExecutionContext(ctx);
      expect(res.status).toBe(401);
    }
});
it("rejects arbitrary directory names", async () => {
  stubFetch([authRoute]);
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    apiRequest("/portfolio/passwords/people"),
    testEnv,
    ctx,
  );
  expect(res.status).toBe(404);
});
it("binds search and bounds pagination without selecting credentials", async () => {
  const queries: string[] = [],
    bindings: unknown[][] = [];
  const statement = {
    bind: vi.fn((...args: unknown[]) => {
      bindings.push(args);
      return statement;
    }),
    all: vi.fn(async () => ({
      results: [{ id: "rider", name: "Rider", joined: "2026-12-01" }],
    })),
    first: vi.fn(async () => ({ total: 1 })),
  };
  const db = {
    prepare: vi.fn((sql: string) => {
      queries.push(sql);
      return statement;
    }),
  };
  const result = await portfolioPeople(
    { ...testEnv, SLOPE26_DATA: db } as unknown as Parameters<
      typeof portfolioPeople
    >[0],
    "slope26",
    new URL("https://test/people?q=%27%20OR%201%3D1&offset=-9"),
  );
  expect(result.offset).toBe(0);
  expect(result.rows).toHaveLength(1);
  expect(queries.join(" ")).not.toMatch(/password|save_json|email/);
  expect(queries[0]).not.toContain("OR 1=1");
  expect(bindings[0]).toEqual(["%' OR 1=1%", 50, 0]);
});
it("isolates source failures and preserves unknown metrics", async () => {
  const env = {
    ...testEnv,
    HQ_DATA: { get: vi.fn(async () => null) },
    SLOPE26_DATA: {
      prepare: () => {
        throw new Error("private database detail");
      },
    },
    STUDIO_DATA: {
      prepare: () => {
        throw new Error("private studio detail");
      },
    },
  };
  const result = await portfolioSummary(
    env as unknown as Parameters<typeof portfolioSummary>[0],
  );
  expect(result.apps.find((a) => a.id === "slope26")?.status).toBe("error");
  expect(result.apps.find((a) => a.id === "deadset")?.metrics).toEqual([]);
  expect(result.apps.find((a) => a.id === "genius")?.status).toBe(
    "not_connected",
  );
  expect(JSON.stringify(result)).not.toContain("private database detail");
});
