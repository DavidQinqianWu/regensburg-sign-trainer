# Upgrading the local data store

Fresh installs use `npm run db:up`. For an existing installation, keep the old project directory name, .env and PostgreSQL volume. The spatial project uses a different Docker Compose name, volume and local port. The selected PostGIS image runs as linux/amd64, so Apple Silicon needs Docker's x86 emulation.

| Project | Host port | Volume key |
| --- | --- | --- |
| Original PostgreSQL 18, compose.legacy.yaml | 5438 | trainer-data |
| Spatial PostgreSQL 18, compose.yaml | 5439 | trainer-postgis |

## One-time transfer

Stop imports first. Create a private backup of the old database. If you already have a current archive, use that file instead. Keep backups outside the repository.

```sh
docker compose -f compose.legacy.yaml up -d --wait postgres
umask 077
archive="$(mktemp "$HOME/trainer-legacy.XXXXXX")"
docker compose -f compose.legacy.yaml exec -T postgres pg_dump -U trainer -d sign_trainer -Fc --no-owner > "$archive"
docker compose up -d --wait postgres
```

Only restore to a fresh target without trainer tables. Use Compose directly for the first start because `db:up` also applies migrations. Check that the first query returns NULL before restoring.

```sh
docker compose exec -T postgres psql -U trainer -d sign_trainer -c "select to_regclass('public.downloads')"
docker compose exec -T postgres pg_restore --exit-on-error --single-transaction --no-owner -U trainer -d sign_trainer < "$archive"
npm run db:migrate
npm run db:check
npm run data:verify
```

Compare source IDs and cache contents before rebuilding exports. Run this query on each database with psql. The C collation keeps key ordering consistent between images.

```sql
SELECT count(*), md5(string_agg(kind || id::text, ',' ORDER BY kind,id)) FROM osm_features;
SELECT count(*), md5(string_agg(id, ',' ORDER BY id COLLATE "C")) FROM mapillary_signs;
SELECT count(*), md5(string_agg(id, ',' ORDER BY id COLLATE "C")) FROM mapillary_points;
SELECT count(*), md5(string_agg(key || md5(content), ',' ORDER BY key COLLATE "C")) FROM downloads;
```

An updated checkout can include newer static maps. If their bytes differ from the old backup, compare the source and cache checksums first, run `npm run data:offline` to rebuild from the restored cache, then repeat `npm run data:verify`. Restart the dev server to use port 5439.

## Failure and recovery

A failed migration rolls back the transaction. Previously applied migration files are immutable. Resolve version or checksum mismatches before retrying. To repeat a restore test, create a new database with `createdb -U trainer` in the spatial container and pass that name to pg_restore. For CLI checks set `TRAINER_DB_NAME` to the same name. Avoid running export commands against a test database in the working checkout because they also update public files.

To roll back to the original installation, stop the new service with `docker compose stop postgres`, check out the original code in the original directory and start the original service on 5438. Keep both volumes. New edits in the spatial database remain there. Back up the spatial database before switching. Never attach the original data directory to a different PostgreSQL image.
