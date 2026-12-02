import type { Env } from "../types";
/** Read-only fallback when the upstream game feed cannot respond. */
export async function slopeReport(env: Env) {
  const db = env.SLOPE26_DATA;
  const one = <T>(sql: string, ...args: (number | string)[]) =>
    db
      .prepare(sql)
      .bind(...args)
      .first<T>();
  const rows = async (sql: string) => {
    const r = await db.prepare(sql).all();
    return r.results;
  };
  const [
    accounts,
    registrations,
    scores,
    scoreHistory,
    courses,
    ratings,
    community,
    presence,
    parties,
  ] = await Promise.all([
    one(
      "SELECT COUNT(*) registered, COALESCE(SUM(created_at >= datetime('now','-1 day')),0) today, COALESCE(SUM(created_at >= datetime('now','-7 days')),0) week, COALESCE(SUM(created_at >= datetime('now','-30 days')),0) month FROM profiles",
    ),
    rows(
      "SELECT date(created_at) day,COUNT(*) n FROM profiles WHERE created_at >= datetime('now','-7 days') GROUP BY date(created_at)",
    ),
    one(
      "SELECT COUNT(*) records, COUNT(DISTINCT user_id) riders,COUNT(DISTINCT run_id) courses,COALESCE(MAX(score),0) topScore,COALESCE(AVG(score),0) averageBest,COALESCE(SUM(updated_at >= datetime('now','-1 day')),0) updatedToday,COALESCE(SUM(updated_at >= datetime('now','-7 days')),0) updatedWeek FROM run_scores",
    ),
    rows(
      "SELECT date(updated_at) day,COUNT(*) n FROM run_scores WHERE updated_at >= datetime('now','-7 days') GROUP BY date(updated_at)",
    ),
    rows(
      "SELECT run_id courseId,COUNT(*) savedBests,COUNT(DISTINCT user_id) riders,MAX(score) topBest,AVG(score) averageBest,SUM(stars>=3) threeStarBests FROM run_scores GROUP BY run_id ORDER BY riders DESC LIMIT 12",
    ),
    rows(
      "SELECT course_id courseId,COUNT(*) votes,AVG(rating) average FROM course_ratings GROUP BY course_id ORDER BY votes DESC LIMIT 12",
    ),
    one(
      "SELECT (SELECT COUNT(*) FROM friendships WHERE status='accepted') friendLinks,(SELECT COUNT(*) FROM friendships WHERE status='pending') pendingRequests,(SELECT COUNT(*) FROM challenges WHERE status='open' AND expires_at>datetime('now')) openChallenges,(SELECT COUNT(*) FROM ranked_matches) rankedMatches,COUNT(*) rankedRiders,COALESCE(SUM(wins),0) rankedWins,COALESCE(SUM(losses),0) rankedLosses,COALESCE(SUM(draws),0) rankedDraws FROM ranked_ratings",
    ),
    one<{ online: number; riding: number }>(
      "SELECT COUNT(*) online,COALESCE(SUM(COALESCE(course_id, '') <> ''),0) riding FROM rider_presence WHERE seen_at >= ?",
      Date.now() - 120000,
    ),
    one<{ n: number }>(
      "SELECT COUNT(DISTINCT m.room_id) n FROM multiplayer_members m JOIN rider_presence p ON p.user_id=m.user_id WHERE p.seen_at >= ?",
      Date.now() - 120000,
    ),
  ]);
  return {
    asOf: Date.now(),
    accounts,
    registrations,
    scores,
    scoreHistory,
    courses,
    ratings,
    community,
    live: presence,
    activeParties: parties?.n ?? 0,
    source:
      "Production D1; presence counts signed-in accounts seen in the last two minutes, not anonymous game tabs.",
  };
}
