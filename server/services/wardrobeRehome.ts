/**
 * One-time move for wardrobe photos uploaded before 2026-12-23.
 *
 * They were stored under wardrobe/<session cookie value>/, so each image URL
 * contained the secret that owns that shopper's cart, chats and wardrobe. This
 * moves each file to the hashed folder new uploads use and updates its row.
 * Safe to run more than once. Saved chats that show one of these photos keep the
 * old address and will show a blank card for it.
 */
import { eq, like } from "drizzle-orm";
import { wardrobeItems } from "@shared/schema";
import { db } from "../db";
import { objectStorage } from "./objectStorage";
import { wardrobeOwnerDir } from "./wardrobe";

const OLD_KEY = /^wardrobe\/([a-f0-9]{64})\/([^/]+)$/;

export async function rehomeWardrobeKeys(): Promise<{ moved: number; missing: number }> {
  const rows = await db
    .select({ id: wardrobeItems.id, imageKey: wardrobeItems.imageKey })
    .from(wardrobeItems)
    .where(like(wardrobeItems.imageKey, "wardrobe/%"));

  let moved = 0;
  let missing = 0;
  for (const row of rows) {
    const match = row.imageKey.match(OLD_KEY);
    if (!match) continue; // already in a hashed folder
    const newKey = `wardrobe/${wardrobeOwnerDir(match[1])}/${match[2]}`;
    if (!(await objectStorage.moveObject(row.imageKey, newKey))) {
      missing += 1; // file already gone; leave the row for a person to look at
      continue;
    }
    await db
      .update(wardrobeItems)
      .set({ imageKey: newKey, imageUrl: objectStorage.getPublicUrl(newKey), updatedAt: new Date() })
      .where(eq(wardrobeItems.id, row.id));
    moved += 1;
  }
  return { moved, missing };
}
