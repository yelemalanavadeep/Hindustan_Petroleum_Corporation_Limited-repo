// Stores an export (the result of bp_erase_export) in the backup history. Used by data-backup and data-erase.
import { admin, sha256, dbError } from "./core.ts";
/** Exactly the text of data.json inside the downloadable ZIP (src/backup.js), so a downloaded file can be recognised later. */
export const dataJson = (x: any) => JSON.stringify({ generatedAt: x.generatedAt, records: x.records, reference: x.reference });
/** Returns the new backup id, or null when migration 0023 has not been applied yet (so Export & Erase keeps working). */
export async function storeBackup(actor: string, kind: "MANUAL" | "PRE_ERASE", x: any, job: string | null = null): Promise<string | null> {
  const payload = { generatedAt: x.generatedAt, records: x.records, reference: x.reference, counts: x.counts };
  const { data, error } = await admin.rpc("bp_backup_store", { p_actor: actor, p_kind: kind, p_payload: payload, p_data_sha: await sha256(dataJson(x)), p_job: job });
  if (error) { if (error.code === "PGRST202") return null; dbError(error); }
  return data as string;
}
