# Prisma Migrations & Production Baselining Procedure

The existing Neon PostgreSQL database was originally provisioned with `prisma db push` and is not yet tracked by Prisma Migrate (`_prisma_migrations`).

## Migrations
1. `00000000000000_baseline` — Snapshot of the pre-Phase 2 schema (already present on the existing database).
2. `20261212193500_add_ai_conversations` — Purely additive DDL adding `MessageRole`, `MessageStatus`, `Conversation`, and `Message` tables, indexes, and foreign keys.

## Production Deployment Procedure (Run Only With Explicit Approval)
1. **Back up** the Neon database (or create a Neon branch snapshot).
2. Mark the baseline migration as already applied (do **not** re-run it):
   ```bash
   npx prisma migrate resolve --applied 00000000000000_baseline
   ```
3. Verify status before deploying:
   ```bash
   npx prisma migrate status
   ```
   (Should report only `20261212193500_add_ai_conversations` as pending.)
4. Apply pending migrations:
   ```bash
   npx prisma migrate deploy
   ```
5. Regenerate Prisma Client if needed:
   ```bash
   npx prisma generate
   ```
