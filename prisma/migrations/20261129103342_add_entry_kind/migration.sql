-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Entry" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "content" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'reflection',
    "CreatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_Entry" ("CreatedAt", "content", "id") SELECT "CreatedAt", "content", "id" FROM "Entry";
DROP TABLE "Entry";
ALTER TABLE "new_Entry" RENAME TO "Entry";
CREATE INDEX "Entry_kind_CreatedAt_idx" ON "Entry"("kind", "CreatedAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
