import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_HANDOFF_MESSAGE, loadKnowledge } from "@/lib/knowledge";

describe("loadKnowledge", () => {
  it("يقرأ ملف الحساب 1 المرفق", async () => {
    const kb = await loadKnowledge(1);
    expect(kb?.shop_name).toBe("محل تجريبي للعطور");
    expect(kb?.prices.length).toBeGreaterThan(0);
  });

  it("يرجع null لحساب ما له ملف", async () => {
    expect(await loadKnowledge(999999)).toBeNull();
  });

  it("يرفض account_id مو رقم صحيح", async () => {
    expect(await loadKnowledge(Number.NaN)).toBeNull();
    expect(await loadKnowledge(-1)).toBeNull();
    expect(await loadKnowledge(1.5)).toBeNull();
  });

  it("يعبي القيم الافتراضية ويرمي خطأ على ملف ناقص", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "kb-"));
    await writeFile(
      path.join(dir, "7.json"),
      JSON.stringify({ shop_name: "س", working_hours: "x", delivery: "y", prices: [] }),
    );
    await writeFile(path.join(dir, "8.json"), JSON.stringify({ shop_name: "س" }));

    const kb = await loadKnowledge(7, dir);
    expect(kb?.handoff_message).toBe(DEFAULT_HANDOFF_MESSAGE);
    expect(kb?.reply_instructions).toEqual([]);
    await expect(loadKnowledge(8, dir)).rejects.toThrow();
  });
});
