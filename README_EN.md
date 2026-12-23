# FinCore

[Русская версия](README.md) · [Demo video](https://daniil2243.github.io/portfolio/work/fincore-demo.mp4) · [CI runs](https://github.com/Daniil2243/FinCore/actions/workflows/ci.yml)

[![FinCore CI](https://github.com/Daniil2243/FinCore/actions/workflows/ci.yml/badge.svg)](https://github.com/Daniil2243/FinCore/actions/workflows/ci.yml)

FinCore is a portfolio project for virtual USD accounts. It demonstrates the server-side work behind a transfer, including access control, idempotent requests, concurrent debits, and double-entry accounting. The interface also shows transaction history, spending charts, simulated deposits, and an audit log for administrators.

![FinCore dashboard with account balances, activity, and spending categories](docs/media/dashboard.png)

[Transfer form](docs/media/transfer.png) · [Mobile dashboard](docs/media/dashboard-mobile.png) · [Admin audit log](docs/media/admin-audit.png) · [Video file](docs/media/fincore-demo.mp4)

## Quick start

Requires Docker with Compose v2 and Node.js 22+ for the local environment setup.

```sh
git clone https://github.com/Daniil2243/FinCore.git
cd FinCore
node infra/init-env.mjs
docker compose up --build --wait
```

Open [the app](http://localhost:8080). The migration service applies the database schema and seeds two user accounts with virtual balances and sample transactions. The setup script generates a database password and separate signing secrets in an ignored `.env`, preserving any existing file.

| Role | Email | Local demo password |
| --- | --- | --- |
| User | `demo@fincore.test` | `FinCoreDemo2026!` |
| Administrator | `admin@fincore.test` | `FinCoreAdmin2026!` |

Run `docker compose down` to stop the stack and keep the database volume.

## Architecture

React serves the dashboard and forms. Nginx serves the static build and forwards `/api` to NestJS on the same origin. The API uses Prisma with PostgreSQL for users, sessions, and the ledger. Redis supplies analytics caching and rate limits.

```mermaid
flowchart LR
    Browser["React in the browser"] --> Nginx
    Nginx -->|"/api"| API["NestJS REST API"]
    API --> DB[("PostgreSQL")]
    API --> Redis[("Redis")]
    API --> Simulator["Payment simulator"]
    Simulator -->|Signed webhook| API
    Migrate["Prisma migrate and demo seed"] --> DB
```

```mermaid
erDiagram
    USER ||--o{ REFRESH_SESSION : has
    USER o|--o{ ACCOUNT : owns
    USER ||--o{ FINANCIAL_TRANSACTION : initiates
    USER o|--o{ AUDIT_LOG : acts
    ACCOUNT ||--o{ FINANCIAL_TRANSACTION : source
    ACCOUNT ||--o{ FINANCIAL_TRANSACTION : target
    ACCOUNT ||--o{ LEDGER_ENTRY : contains
    CATEGORY o|--o{ FINANCIAL_TRANSACTION : classifies
    FINANCIAL_TRANSACTION ||--o{ LEDGER_ENTRY : posts
    FINANCIAL_TRANSACTION ||--o{ WEBHOOK_EVENT : receives
    USER {
        uuid id PK
        string email UK
        enum role
        bigint activityVersion
    }
    REFRESH_SESSION {
        uuid id PK
        uuid userId FK
        string tokenHash
        datetime expiresAt
    }
    ACCOUNT {
        uuid id PK
        uuid ownerId FK
        enum kind
        string currency
        bigint balanceMinor
    }
    FINANCIAL_TRANSACTION {
        uuid id PK
        uuid actorId FK
        uuid sourceAccountId FK
        uuid targetAccountId FK
        bigint amountMinor
        enum status
        string categoryId FK
        string idempotencyKey
    }
    LEDGER_ENTRY {
        uuid id PK
        uuid transactionId FK
        uuid accountId FK
        bigint deltaMinor
    }
    CATEGORY {
        string id PK
        string name UK
    }
    AUDIT_LOG {
        uuid id PK
        uuid actorId FK
        string action
        datetime createdAt
    }
    WEBHOOK_EVENT {
        uuid id PK
        uuid transactionId FK
        enum status
        datetime receivedAt
    }
```

See the [Prisma schema](server/prisma/schema.prisma) and [SQL migration](server/prisma/migrations/202612230001_initial/migration.sql) for the database constraints and posting rules.

### Transfer and settlement

- Money is stored as integer cents in PostgreSQL `bigint` columns and sent as decimal strings in JSON.
- Transfers verify source ownership and lock both account rows in stable ID order before checking available funds. A single transaction creates the operation, records an equal debit and credit, projects balances, and writes the audit event. Failure rolls back the operation.
- An actor-scoped idempotency key identifies a transfer. Repeating the same request returns the existing operation. Reusing the key with different parameters returns `409 Conflict`.
- A simulated deposit starts in `PENDING`. A timestamped HMAC signature authenticates the provider event. The handler records the event ID and settles the payment atomically so a replay cannot post another credit.
- Passwords are hashed with scrypt. Access JWTs authorize API requests. Refresh JWTs rotate in an HttpOnly cookie, and API endpoints enforce roles and account ownership. Analytics cache keys include the user's activity version, which changes when transactions are posted.

## API example

Use [Swagger UI](http://localhost:8080/api/docs) or [OpenAPI JSON](http://localhost:8080/api/openapi.json) while the stack is running.

1. Send `POST /api/auth/login` with the demo user's email and password. Copy the returned `accessToken`.
2. Send `GET /api/accounts` with `Authorization: Bearer <accessToken>` to find the two account IDs.
3. Substitute those IDs and the token in this request. The amount is USD 12.50.

```http
POST /api/transfers HTTP/1.1
Host: localhost:8080
Authorization: Bearer <accessToken>
Content-Type: application/json
Idempotency-Key: demo-transfer-001

{
  "sourceAccountId": "<source account UUID>",
  "targetAccountId": "<destination account UUID>",
  "amountMinor": "1250",
  "description": "Move funds to savings"
}
```

A successful response includes the transaction ID and `COMPLETED` status. Check it with `GET /api/transactions?status=COMPLETED&page=1&limit=10`. Reuse the key to retry that request and generate a new key for a new transfer.

| Endpoint | Purpose |
| --- | --- |
| `/api/auth/*`, `/api/profile` | Registration, sign-in, session refresh and revocation, profile |
| `/api/accounts`, `/api/transfers` | List or open accounts and move virtual funds |
| `/api/transactions`, `/api/categories`, `/api/analytics` | Filtered history, categories, monthly and spending summaries |
| `/api/payments`, `/api/payments/:id/simulate`, `/api/webhooks/payments` | Virtual deposits and provider settlement |
| `/api/admin/users`, `/api/admin/transactions`, `/api/admin/audit` | Administrative views |
| `/api/health` | API, database, and Redis readiness |

## Verification and scope

The [workflow](.github/workflows/ci.yml) runs 29 Jest tests, including concurrent debits, retries, insufficient funds, access control, validation, rollback, and webhook replay. Integration and end-to-end suites use PostgreSQL and Redis. The container job builds the stack, starts Compose, and checks the frontend, Swagger, and sign-in through Nginx.

The demo supports virtual USD and a simulated payment provider. The public portfolio hosts the recording. The backend runs locally through Compose. Compose binds the web port to loopback, keeps PostgreSQL and Redis on its private network, and enables locally scoped demo credentials. A network deployment would require TLS, deployment-specific secrets and accounts, and restricted admin access. Keep demo seeding disabled in that environment.
