import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const DEFAULT_HANDOFF_MESSAGE =
  "لحظات من فضلك، بحولك على أحد الموظفين وبيرد عليك بأقرب وقت 🙏";

const KnowledgeSchema = z.object({
  shop_name: z.string().min(1),
  about: z.string().optional(),
  working_hours: z.string(),
  delivery: z.string(),
  prices: z.array(
    z.object({
      item: z.string(),
      price: z.string(),
      note: z.string().optional(),
    }),
  ),
  reply_instructions: z.array(z.string()).default([]),
  handoff_message: z.string().default(DEFAULT_HANDOFF_MESSAGE),
});

export type Knowledge = z.infer<typeof KnowledgeSchema>;

const KNOWLEDGE_DIR = path.join(process.cwd(), "knowledge");

/**
 * يقرأ knowledge/<account_id>.json. يرجع null إذا ما في ملف للحساب.
 * يرمي خطأ إذا الملف موجود بس صيغته غلط (عشان ينكشف بالـ logs).
 */
export async function loadKnowledge(
  accountId: number,
  dir: string = KNOWLEDGE_DIR,
): Promise<Knowledge | null> {
  // account_id يدخل باسم الملف، فلازم يكون رقم صحيح موجب بس
  if (!Number.isSafeInteger(accountId) || accountId <= 0) return null;

  let raw: string;
  try {
    raw = await readFile(path.join(dir, `${accountId}.json`), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  return KnowledgeSchema.parse(JSON.parse(raw));
}
