import type { Artifact } from "../types";
import type { Db } from "./db";
import type { Env } from "../types";
import { publicMediaUrl } from "./storage";

export interface DeadsetCoverBankEntry {
  id: string;
  family:
    | "car_arrival"
    | "rainy_arrival"
    | "in_car"
    | "gym_floor"
    | "between_sets"
    | "gym_mirror"
    | "post_workout"
    | "stairs";
  storagePath: string;
  generationId: string;
}

// Original, owner-authorized reference-guided photographs. They are deliberately
// source masters, never prior finished posts. Each use is bound to its final
// carousel and independently reviewed before approval.
export const DEADSET_COVER_BANK: readonly DeadsetCoverBankEntry[] = ([
  ["2aac000f-7309-46aa-bff7-e98aa4902720", "gym_floor"],
  ["7e1ac03b-fe40-45b1-98e4-469502eb1e22", "between_sets"],
  ["888d3cb7-3a5f-4338-a0c2-9c2b90ba0f39", "between_sets"],
  ["898e8eb5-f0c2-4cf4-ad05-71ad4c9c052b", "gym_floor"],
  ["901b702d-1afe-4bb0-909f-4df4a3d8170e", "car_arrival"],
  ["94fa6e64-605e-4c45-b33e-e6c5612f32d0", "car_arrival"],
  ["98471f76-890d-4141-9029-4eebb2eaba63", "rainy_arrival"],
  ["9e89d57e-fd93-4d02-817a-08b8d2dbb031", "in_car"],
  ["abf16404-7165-4af9-8272-d0f58636bbe1", "gym_mirror"],
  ["ae4e8106-307c-472e-9dad-a7ab5eaf5f8b", "post_workout"],
  ["b4077a6d-2837-43e2-90ec-b07ac524f18a", "gym_mirror"],
  ["b57c535d-2dd5-414e-bb9a-4e9c0a898be8", "gym_floor"],
  ["bb98f67f-9810-4abc-aad0-342b840ea587", "gym_floor"],
  ["beb6f82b-15a7-40ff-9dab-5c17264129b1", "rainy_arrival"],
  ["c1c12955-1709-4083-9a2c-045b5fdaf197", "stairs"],
  ["c5699aba-ccc0-4b98-b309-bd60c14ae3e2", "car_arrival"],
  ["c8212a66-6576-4db3-8be8-5818945f9487", "car_arrival"],
  ["ca3fb7d6-1db2-44bf-b4f5-0a8f94b89f28", "gym_floor"],
  ["caedc9c4-aac2-4d4f-aeee-842646cc6ca0", "car_arrival"],
  ["cc06b934-1a9f-47ad-901f-4f3982f7d592", "car_arrival"],
  ["e3562ff0-10f9-4af2-a12d-6505abd62011", "stairs"],
  ["e975217a-53fe-4e6f-a33d-f53d469ac8ed", "between_sets"],
  ["ec89782e-8194-4f8c-9271-b5e66a9cf98d", "gym_floor"],
  ["f636760f-e2d1-4ed2-a119-9ec1e1d6d215", "gym_mirror"],
  ["ba8fd79f-4459-40bf-8f45-3a36996011bc", "car_arrival"],
  ["fbae6e1d-c712-448d-a34b-2fb8a956546a", "between_sets"],
  ["05f865e6-3d20-4447-a3b3-aa13731c07f1", "gym_mirror"],
  ["ca05f016-592a-48f2-a3b9-21315749c55c", "stairs"],
  ["d817389c-45c2-458c-8af5-7cbe1424de57", "post_workout"],
  ["0fc8f90e-95ad-4801-b7c8-01dce91ac10a", "gym_mirror"],
  ["0d936ec0-b7d5-4cde-916d-56799762d464", "gym_floor"],
] as const).map(([generationId, family]) => ({
  id: `deadset-original-${generationId}`,
  family: family as DeadsetCoverBankEntry["family"],
  generationId,
  storagePath: `features/deadset/cover-bank-2026-09-29/${generationId}.png`,
}));

function seed(value: string): number {
  return [...value].reduce((sum, char) => sum + char.charCodeAt(0), 0);
}

// DEADSET hooks now open inside the training moment. Arrival, car and street
// originals remain in storage for historical traceability, but are not eligible
// for new first slides unless the owner deliberately adds a new lane.
const GYM_PERSON_FAMILIES = new Set<DeadsetCoverBankEntry["family"]>([
  "gym_floor", "between_sets", "gym_mirror", "post_workout",
]);

export async function selectDeadsetCoverBankEntry(
  db: Db,
  env: Env,
  artifact: Artifact,
): Promise<(DeadsetCoverBankEntry & { url: string }) | null> {
  const recent = await db.select<{
    asset_manifest: {
      production?: { cover_bank?: { id?: string; family?: string } };
    };
  }>(
    "artifacts",
    // Once a source master has been tried, leave it out of the active reserve
    // until the current bank has genuinely been replenished. Reusing an image
    // from a draft that failed review creates the same weak first slide again.
    `app_id=eq.${artifact.app_id}&id=neq.${artifact.id}&status=in.(draft,approved,publishing,published)&select=asset_manifest&order=created_at.desc&limit=30`,
  );
  const used = new Set(
    recent
      .map((item) => item.asset_manifest.production?.cover_bank?.id)
      .filter((id): id is string => Boolean(id)),
  );
  const lastSevenFamilies = new Set(
    recent
      .slice(0, 7)
      .map((item) => item.asset_manifest.production?.cover_bank?.family)
      .filter((family): family is string => Boolean(family)),
  );
  const unused = DEADSET_COVER_BANK.filter((entry) => !used.has(entry.id));
  const gymOnly = unused.filter((entry) => GYM_PERSON_FAMILIES.has(entry.family));
  const varied = gymOnly.filter((entry) => !lastSevenFamilies.has(entry.family));
  // Do not fall back to roads, cars or scenery. A depleted gym reserve must
  // halt new Deadset covers until it is replenished with person-led gym work.
  const pool = varied.length ? varied : gymOnly;
  if (!pool.length) return null;
  const entry = pool[seed(artifact.id) % pool.length]!;
  return { ...entry, url: publicMediaUrl(env, entry.storagePath) };
}


/** Selects distinct original gym-camera-roll masters for one long swipe. */
export async function selectDeadsetLongformCoverBankEntries(
  db: Db,
  env: Env,
  artifact: Artifact,
  count = 9,
): Promise<Array<DeadsetCoverBankEntry & { url: string }>> {
  const recent = await db.select<{
    asset_manifest: { production?: { cover_bank?: { id?: string }; longform_sources?: Array<{ id?: string }> } };
  }>(
    "artifacts",
    `app_id=eq.${artifact.app_id}&id=neq.${artifact.id}&status=in.(draft,approved,publishing,published)&select=asset_manifest&order=created_at.desc&limit=30`,
  );
  const used = new Set(recent.flatMap((item) => [
    item.asset_manifest.production?.cover_bank?.id,
    ...(item.asset_manifest.production?.longform_sources ?? []).map((source) => source.id),
  ]).filter((id): id is string => Boolean(id)));
  const available = DEADSET_COVER_BANK.filter((entry) => !used.has(entry.id) && GYM_PERSON_FAMILIES.has(entry.family));
  if (available.length < count) return [];
  const start = seed(artifact.id) % available.length;
  return Array.from({ length: count }, (_, index) => {
    const entry = available[(start + index) % available.length]!;
    return { ...entry, url: publicMediaUrl(env, entry.storagePath) };
  });
}
