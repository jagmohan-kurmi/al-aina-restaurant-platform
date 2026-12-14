# Backup and restore notes

No automatic backup, retention schedule, or restore job is included in the local release. Establish an owner and a separate protected backup destination before using it for live restaurant data.

## Local PGlite data

The default local database is `var/pglite/`. Stop the Node service with Ctrl+C before copying the directory so no write is in progress. Create a dated copy in a protected location, for example:

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
New-Item -ItemType Directory -Force -Path '.\backups' | Out-Null
Copy-Item -Recurse -LiteralPath '.\var\pglite' -Destination ".\backups\pglite-$stamp"
```

To validate a backup, restore it to a separate test copy/path and launch an isolated test instance against that copy. Confirm the database opens, the owner can sign in, the catalog count is correct and historical orders remain readable. Do not overwrite the only copy of the live data. The local database is single-process development/UAT storage and does not provide an offsite backup policy.

## PostgreSQL

For a configured PostgreSQL environment, use the database provider's supported encrypted backups and record its retention, RPO/RTO and restore owner. A manual logical backup can be made with `pg_dump -Fc`; restore it into a separate empty test database first with `pg_restore`. Do not use destructive in-place restore flags until the destination and recovery plan have been reviewed.

Example commands (run only with the correct database URL and destination selected):

```powershell
pg_dump -Fc "$env:DATABASE_URL" -f '.\backups\al-aina.dump'
pg_restore --no-owner --dbname="$env:RESTORE_TEST_DATABASE_URL" '.\backups\al-aina.dump'
```

Credentials should come from a protected environment/secret store, not be typed into a shared shell history or committed to source control. A backup is not verified until an isolated restore and data check succeeds.
