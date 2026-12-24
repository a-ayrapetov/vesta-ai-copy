/**
 * Usage: npm run wardrobe:rehome
 * Moves wardrobe photos out of folders named after the session cookie.
 * See server/services/wardrobeRehome.ts.
 */
import { rehomeWardrobeKeys } from "../services/wardrobeRehome";
import { closeDb } from "../db";

rehomeWardrobeKeys()
  .then(({ moved, missing }) => {
    console.log(`VERIFY: moved ${moved} wardrobe photo(s); ${missing} had no file on disk and were left as they are`);
    return closeDb();
  })
  .catch(async (err) => {
    console.error(err);
    await closeDb().catch(() => {});
    process.exit(1);
  });
