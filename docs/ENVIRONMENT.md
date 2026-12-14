# Environment configuration

Copy `.env.example` to `.env` in the project root for local configuration. The server loads this file at startup; variables already set in the shell take precedence. Keep `.env` private and untracked.

| Variable | Local default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | Set to `production` only with `DATABASE_URL`; startup rejects embedded PGlite in production mode. |
| `HOST` | `127.0.0.1` | Bind address. Use loopback for local development. |
| `PORT` | `4173` | HTTP port. |
| `DATABASE_URL` | empty | Leave empty for local PGlite. Set a PostgreSQL connection URL for a multi-terminal environment. |
| `PG_SSL` | `false` | Set `true` when the PostgreSQL endpoint requires certificate-verified TLS. |
| `PG_POOL_SIZE` | `10` | Maximum PostgreSQL pool connections. |
| `COOKIE_SECURE` | `false` | Set `true` when serving through HTTPS on a non-loopback bind. |
| `PGLITE_DATA_DIR` | `var/pglite` | Optional local PGlite persistence path. |

Do not set `HOST` to a public interface for local work. A non-loopback bind requires `COOKIE_SECURE=true` and a trusted HTTPS reverse proxy. Store production database URLs and other secrets in a secret manager, not in `.env` or source control.
