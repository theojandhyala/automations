import type { Env } from "../types";
import { decrypt } from "./crypto";
import { PRODUCT_ORIGINS } from "./hq-product";
import { boundedText } from "./hq-apple";

export const portfolioApps = [
  {
    id: "deadset",
    name: "Deadset",
    category: "Fitness",
    mark: "D",
    color: "#eebc64",
    detail: "Workouts, progression and subscriptions",
    workspace: "/hq/deadset/overview",
    source: "Product database",
  },
  {
    id: "cast",
    name: "Cast",
    category: "Fishing",
    mark: "C",
    color: "#6fd1bf",
    detail: "Catches, sessions and community",
    workspace: "/hq/cast/overview",
    source: "Product database",
  },
  {
    id: "slope26",
    name: "Slope26",
    category: "Game",
    mark: "S26",
    color: "#a7bafa",
    detail: "Riders, mountain activity and scores",
    workspace: "/slope26",
    source: "Production D1",
  },
  {
    id: "unrivalled",
    name: "Unrivalled Studio",
    category: "Studio",
    mark: "U",
    color: "#fa986b",
    detail: "Clients, enquiries and project delivery",
    website: "https://unrivalledstudio.com",
    source: "Production D1",
  },
  {
    id: "lifescore",
    name: "LifeScore",
    category: "Wellbeing",
    mark: "L",
    color: "#c0b0ef",
    detail: "Habits and personal progress",
    source: "Not connected",
  },
  {
    id: "reclaim",
    name: "Reclaim",
    category: "Wellbeing",
    mark: "R",
    color: "#c8dca3",
    detail: "Recovery and daily support",
    source: "Supabase project reported inactive on 2 Dec 2026",
  },
  {
    id: "myseason",
    name: "MySeason",
    category: "Sport",
    mark: "M",
    color: "#f2b2bc",
    detail: "Season tracking",
    source: "Production school-directory D1; account feed not connected",
  },
  {
    id: "genius",
    name: "Genius Study",
    category: "Education",
    mark: "G",
    color: "#a6c9ef",
    detail: "Study and revision",
    source: "Supabase project reported inactive on 2 Dec 2026",
  },
  {
    id: "padel",
    name: "Afterglow Padel",
    category: "Game",
    mark: "P",
    color: "#b2d5ab",
    detail: "Padel matches and player progression",
    source: "Production data not verified",
  },
  {
    id: "kifaru",
    name: "Kifaru",
    category: "Business",
    mark: "K",
    color: "#d9b39a",
    detail: "Codex business project",
    source: "Production data not verified",
  },
  {
    id: "spirulina",
    name: "Jandhyala Spirulina",
    category: "Business",
    mark: "JS",
    color: "#92c5a2",
    detail: "Codex business project",
    source: "Production data not verified",
  },
];
export type PortfolioMetric = {
  label: string;
  value: number | null;
  note: string;
};
const metric = (
  label: string,
  value: number | null,
  note: string,
): PortfolioMetric => ({ label, value, note });
export async function portfolioSummary(env: Env) {
  const apps = await Promise.all(
    portfolioApps.map(async (app) => {
      let metrics: PortfolioMetric[] = [],
        capturedAt: string | null = null,
        status = "not_connected",
        issue: string | null = null;
      let activity: {
        label: string;
        days: { day: string; count: number }[];
      } | null = null;
      try {
        if (app.id === "deadset" || app.id === "cast") {
          const snapshot = await env.HQ_DATA.get<{
            captured_at: string;
            registered_users: number;
            activity_users_24h: number;
            activity_users_7d: number;
            actions_total: number;
            sessions_total?: number;
            first_action_users?: number;
            second_action_users?: number;
            days?: { date: string; signups?: number | null }[];
          }>(`${app.id}/product/current`, "json");
          const health = await env.HQ_DATA.get<{
            status: string;
            error?: string;
          }>(`${app.id}/product/status`, "json");
          if (snapshot) {
            capturedAt = snapshot.captured_at;
            status =
              health?.status === "error"
                ? "error"
                : Date.now() - Date.parse(capturedAt) > 1800000
                  ? "stale"
                  : "connected";
            metrics = [
              metric(
                "Registered profiles",
                snapshot.registered_users,
                "All-time source profiles",
              ),
              metric(
                "Active / 24h",
                snapshot.activity_users_24h,
                "Recorded product activity",
              ),
              metric(
                "Active / 7 days",
                snapshot.activity_users_7d,
                "Rolling seven days",
              ),
              metric(
                app.id === "cast" ? "Recorded catches" : "Completed workouts",
                snapshot.actions_total,
                "Synced activity total",
              ),
              metric(
                "Recorded sessions",
                snapshot.sessions_total ?? null,
                "Synced session records",
              ),
              metric(
                "First action",
                snapshot.first_action_users ?? null,
                "Users with one or more recorded actions",
              ),
              metric(
                "Repeat action",
                snapshot.second_action_users ?? null,
                "Users with two or more recorded actions",
              ),
            ];
            const days = (snapshot.days ?? [])
              .slice(-14)
              .flatMap((day) =>
                day.signups == null
                  ? []
                  : [{ day: day.date, count: day.signups }],
              );
            if (days.length) activity = { label: "New profiles", days };
          } else if (health?.status === "error") {
            status = "error";
            issue = "Product snapshot unavailable.";
          }
        } else if (app.id === "slope26") {
          const row = await env.SLOPE26_DATA.prepare(
            "SELECT COUNT(*) total, SUM(created_at >= datetime('now','-1 day')) today, SUM(created_at >= datetime('now','-7 days')) week FROM profiles",
          ).first<{ total: number; today: number; week: number }>();
          const scores = await env.SLOPE26_DATA.prepare(
            "SELECT COUNT(*) n, COUNT(DISTINCT user_id) riders, MAX(score) best FROM run_scores",
          ).first<{ n: number; riders: number; best: number | null }>();
          const { results } = await env.SLOPE26_DATA.prepare(
            "SELECT date(created_at) day, COUNT(*) count FROM profiles WHERE date(created_at) >= date('now','-13 days') GROUP BY date(created_at)",
          ).all<{ day: string; count: number }>();
          activity = daysWithZeroes("New riders", results);
          status = "connected";
          capturedAt = new Date().toISOString();
          metrics = [
            metric(
              "Registered riders",
              row?.total ?? 0,
              "All-time source accounts",
            ),
            metric("New / 24h", row?.today ?? 0, "Rolling 24 hours"),
            metric("New / 7 days", row?.week ?? 0, "Rolling seven days"),
            metric(
              "Saved best scores",
              scores?.n ?? 0,
              "One best per rider and course",
            ),
            metric(
              "Riders with a score",
              scores?.riders ?? 0,
              "Distinct riders with a saved best",
            ),
            metric(
              "Highest saved score",
              scores?.best ?? null,
              "Across recorded courses",
            ),
          ];
        } else if (app.id === "myseason") {
          const schools = await env.MYSEASON_DATA.prepare(
            "SELECT COUNT(*) n FROM registry_schools",
          ).first<{ n: number }>();
          const organisations = await env.MYSEASON_DATA.prepare(
            "SELECT COUNT(*) n FROM organisations",
          ).first<{ n: number }>();
          status = "connected";
          capturedAt = new Date().toISOString();
          metrics = [
            metric(
              "Schools indexed",
              schools?.n ?? 0,
              "School directory records, not users",
            ),
            metric(
              "Organisations",
              organisations?.n ?? 0,
              "Directory organisations, not accounts",
            ),
          ];
        } else if (app.id === "unrivalled") {
          const clients = await env.STUDIO_DATA.prepare(
            "SELECT COUNT(*) n FROM studio_clients",
          ).first<{ n: number }>();
          const enquiries = await env.STUDIO_DATA.prepare(
            "SELECT COUNT(*) total, SUM(status='new') fresh FROM enquiries",
          ).first<{ total: number; fresh: number }>();
          const projects = await env.STUDIO_DATA.prepare(
            "SELECT COUNT(*) n FROM project_workspaces",
          ).first<{ n: number }>();
          const { results } = await env.STUDIO_DATA.prepare(
            "SELECT date(created_at/1000, 'unixepoch') day, COUNT(*) count FROM enquiries WHERE created_at >= 1000*unixepoch('now','start of day','-13 days') GROUP BY day",
          ).all<{ day: string; count: number }>();
          activity = daysWithZeroes("New enquiries", results);
          status = "connected";
          capturedAt = new Date().toISOString();
          metrics = [
            metric(
              "Client records",
              clients?.n ?? 0,
              "Studio CRM, not website visitors",
            ),
            metric(
              "Enquiries",
              enquiries?.total ?? 0,
              "All-time received briefs",
            ),
            metric(
              "Awaiting response",
              enquiries?.fresh ?? 0,
              "Current new status",
            ),
            metric(
              "Project workspaces",
              projects?.n ?? 0,
              "All delivery stages",
            ),
          ];
        }
      } catch {
        status = "error";
        issue = "Source could not refresh. Retry or check the connection.";
      }
      return { ...app, status, capturedAt, metrics, activity, issue };
    }),
  );
  return { capturedAt: new Date().toISOString(), apps };
}
function daysWithZeroes(label: string, rows: { day: string; count: number }[]) {
  const counts = new Map(rows.map((row) => [row.day, row.count]));
  return {
    label,
    days: Array.from({ length: 14 }, (_, i) => {
      const date = new Date();
      date.setUTCDate(date.getUTCDate() - (13 - i));
      const day = date.toISOString().slice(0, 10);
      return { day, count: counts.get(day) ?? 0 };
    }),
  };
}

export async function portfolioPeople(env: Env, id: string, url: URL) {
  const offset = Math.min(
    100000,
    Math.max(0, Math.floor(Number(url.searchParams.get("offset")) || 0)),
  );
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
  const limit = 50;
  if (id === "slope26" || id === "unrivalled") {
    const db = id === "slope26" ? env.SLOPE26_DATA : env.STUDIO_DATA;
    const projects =
      id === "unrivalled" && url.searchParams.get("view") === "projects";
    const table =
      id === "slope26" ? "profiles" : projects ? "enquiries" : "studio_clients";
    const condition =
      id === "slope26"
        ? "username LIKE ?"
        : projects
          ? "(contact_name LIKE ? OR company LIKE ? OR contact_email LIKE ?)"
          : "(name LIKE ? OR company LIKE ? OR email LIKE ?)";
    const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const values = id === "slope26" ? [pattern] : [pattern, pattern, pattern];
    // Bound parameters and a closed table/column allowlist; never include credentials or private payloads.
    const where = q
      ? ` WHERE ${condition.replaceAll("LIKE ?", "LIKE ? ESCAPE '\\'")}`
      : "";
    const args = q ? values : [];
    const fields =
      id === "slope26"
        ? `id, username AS name, title AS detail, created_at AS joined,
          (SELECT MAX(seen_at) FROM rider_presence WHERE user_id = profiles.id) AS lastSeen,
          (SELECT COUNT(*) FROM run_scores WHERE user_id = profiles.id) AS savedBests,
          (SELECT MAX(score) FROM run_scores WHERE user_id = profiles.id) AS topScore,
          (SELECT rating FROM ranked_ratings WHERE user_id = profiles.id) AS rankRating,
          (SELECT wins FROM ranked_ratings WHERE user_id = profiles.id) AS rankedWins`
        : projects
          ? "reference AS id,contact_name AS name,company AS detail,status AS stage,contact_email AS email,created_at AS joined,updated_at AS updated"
          : "email AS id, name, company AS detail, email, created_at AS joined,updated_at AS updated,(SELECT COUNT(*) FROM enquiries WHERE contact_email=studio_clients.email) AS enquiries";
    const rows = await db
      .prepare(
        `SELECT ${fields} FROM ${table}${where} ORDER BY created_at DESC, ${id === "slope26" ? "id" : projects ? "reference" : "email"} ASC LIMIT ? OFFSET ?`,
      )
      .bind(...args, limit, offset)
      .all();
    const count = await db
      .prepare(`SELECT COUNT(*) total FROM ${table}${where}`)
      .bind(...args)
      .first<{ total: number }>();
    return {
      rows: rows.results,
      total: count?.total ?? 0,
      offset,
      limit,
      capturedAt: new Date().toISOString(),
    };
  }
  if (id === "deadset" || id === "cast") {
    const encrypted = await env.HQ_DATA.get(`${id}/product-key`);
    const key = encrypted
      ? await decrypt(encrypted, env.TOKEN_ENCRYPTION_KEY)
      : id === "deadset"
        ? env.DEADSET_PRODUCT_KEY
        : undefined;
    if (!key)
      return {
        rows: [],
        total: null,
        offset,
        limit,
        issue: "Product account directory is not connected.",
      };
    const query = new URLSearchParams({
      select:
        id === "deadset"
          ? "id,username,display_name,created_at,level,grit_points"
          : "id,username,display_name,created_at,experience_level,onboarding_completed,is_pro",
      order: "created_at.desc,id.asc",
      limit: String(limit),
      offset: String(offset),
    });
    const search = q.replace(/[^\p{L}\p{N}_ .'-]/gu, "").replaceAll("_", "\\_");
    if (search)
      query.set(
        "or",
        `(username.ilike.*${search}*,display_name.ilike.*${search}*)`,
      );
    const response = await fetch(
      `${PRODUCT_ORIGINS[id]}/rest/v1/profiles?${query}`,
      {
        headers: {
          apikey: key,
          ...(key.startsWith("sb_secret_")
            ? {}
            : { Authorization: `Bearer ${key}` }),
          Prefer: "count=exact",
        },
        signal: AbortSignal.timeout(15000),
        redirect: "manual",
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        "Profile directory unavailable. Check source access and profile schema.",
      );
    }
    const raw = JSON.parse(await boundedText(response.body, 300000)) as {
      id: string;
      username: string | null;
      display_name: string | null;
      created_at: string;
      level?: number;
      grit_points?: number;
      experience_level?: string | null;
      onboarding_completed?: boolean;
      is_pro?: boolean;
    }[];
    const count = response.headers.get("content-range")?.split("/")[1];
    return {
      rows: raw.map((r) => ({
        id: r.id,
        name: r.username || r.display_name || "Unnamed profile",
        detail: r.display_name,
        joined: r.created_at,
        level: r.level,
        grit: r.grit_points,
        experience: r.experience_level,
        onboarded: r.onboarding_completed,
        profilePro: r.is_pro,
      })),
      total: count && count !== "*" ? Number(count) : null,
      offset,
      limit,
      capturedAt: new Date().toISOString(),
    };
  }
  return {
    rows: [],
    total: null,
    offset,
    limit,
    issue: "No production account directory is connected for this project.",
  };
}
