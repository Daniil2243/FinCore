# FinCore

[Русский](README.md) · [Interview preparation in Russian](INTERVIEW_PREP_RU.md)

FinCore is an independent portfolio project by Daniil Unkovskiy. It demonstrates how a financial API keeps account balances, processes transfers, handles retries, and records transaction history. All funds are virtual. A built-in payment provider simulator handles top-ups.

**Stack** · Node.js 22, strict TypeScript, NestJS, PostgreSQL, Prisma, Redis, React, Docker Compose, Swagger, Jest, and GitHub Actions.

## Run locally

Install Node.js 22+ and Docker with Compose v2. From the repository root, run:

```sh
node infra/init-env.mjs
docker compose up --build --wait
```

1. Open <http://localhost:8080>.
2. Sign in as the demo user, choose two accounts, and make a transfer.
3. Open [Swagger UI](http://localhost:8080/api/docs) or download the [OpenAPI JSON](http://localhost:8080/api/openapi.json).
4. Run `docker compose down` to stop the application and keep its data.

The environment script creates a local `.env` with fresh signing keys and a PostgreSQL password. It preserves existing values. Compose applies migrations and seeds the database when `DEMO_SEED=true`. Nginx serves the frontend and proxies the API on the same origin. The host exposes only the web port over loopback.

| Role | Email | Local demonstration password |
| --- | --- | --- |
| User | `demo@fincore.test` | `FinCoreDemo2026!` |
| Administrator | `admin@fincore.test` | `FinCoreAdmin2026!` |

These public passwords are for the local demo. Network deployment requires TLS, `COOKIE_SECURE=true`, deployment-specific secrets, private PostgreSQL and Redis services, and restricted administrative access. Keep `DEMO_SEED=false` for a deployment and provision its first administrator separately.

## Interface and demo recording

The [FinCore demo video (MP4, 31 seconds)](docs/media/fincore-demo.mp4) shows sign-in, a transfer through the API, transaction history, a simulated top-up, and the audit log. Screenshots show the [dashboard](docs/media/dashboard.png), [mobile dashboard](docs/media/dashboard-mobile.png), [transfer](docs/media/transfer.png), and [admin audit log](docs/media/admin-audit.png).

After starting Compose, [capture-demo.mjs](web/scripts/capture-demo.mjs) can record a workflow backed by the running API. From `web`, install the optional recorder with `npm install --no-save --package-lock=false playwright` and fetch Chromium with `npx playwright install chromium`. Set `DEMO_USER_PASSWORD` in the environment and run `node scripts/capture-demo.mjs --record`. Use demo accounts.

## Architecture

```mermaid
flowchart LR
    Browser -->|HTTP, same origin| Nginx
    Nginx -->|"/api"| API["NestJS REST API"]
    API -->|Prisma| DB[("PostgreSQL")]
    API -->|Cache and rate limits| Redis[("Redis")]
    API -->|Virtual top-up| Provider["Payment provider simulator"]
    Provider -->|Signed event| API
    Migration["Prisma migrate and demo seed"] --> DB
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

See the [Prisma schema](server/prisma/schema.prisma) and [SQL migrations](server/prisma/migrations/) for the database constraints.

## API routes

| Route | Purpose |
| --- | --- |
| `POST /api/auth/register`, `/login`, `/refresh`, `/logout` | Registration and session management |
| `GET /api/profile`, `PATCH /api/profile` | Read and update the current profile |
| `GET /api/accounts`, `POST /api/accounts` | List and open virtual accounts |
| `POST /api/transfers` | Atomic transfer with an `Idempotency-Key` header |
| `GET /api/transactions` | History with filters, search, and pagination |
| `GET /api/categories`, `GET /api/analytics` | Categories, totals, and monthly trends |
| `POST /api/payments`, `POST /api/payments/:id/simulate` | Create and settle a virtual top-up with the simulator |
| `GET /api/admin/users`, `/transactions`, `/audit` | Administrative access to users, transactions, and audit history |
| `POST /api/webhooks/payments` | Receive a payment provider event |
| `GET /api/health` | Readiness of the API, PostgreSQL, and Redis |

Send `Authorization: Bearer <accessToken>` on protected routes. Money is passed as a string of integer cents. For example, `"1275"` represents USD 12.75. Swagger describes request and response schemas.

## Reliability and security

- A transfer, both balance updates, two ledger entries, and related changes commit together in a PostgreSQL transaction. The debit and credit sum to zero.
- PostgreSQL coordinates concurrent requests. A debit checks the available balance under concurrent access. An error rolls back the related writes together.
- A unique user, operation type, and idempotency key combination identifies retries. Reusing the same key with different parameters fails.
- Sessions use short-lived JWT access tokens and rotating JWT refresh tokens in HttpOnly cookies. The API enforces roles and resource ownership. Passwords are hashed.
- The API validates DTOs and webhook signatures. Event replay preserves the settled outcome and avoids another credit.
- Redis serves cached analytics and rate-limit counters. PostgreSQL is authoritative for the ledger and balances.

## Tests

The [GitHub Actions workflow](.github/workflows/ci.yml) applies migrations, runs unit, integration, and end-to-end tests with PostgreSQL and Redis, builds the containers, and smoke-tests the frontend, API, and Swagger through Nginx.

```sh
cd server
npm ci
npm run prisma:generate
npm run build
npm run test:unit
npm run test:integration
npm run test:e2e
```

Use a dedicated test database and Redis instance for integration and end-to-end tests. Set the environment variables shown in the workflow and apply migrations with `npm run db:migrate`. Coverage includes successful and insufficient-funds transfers, retries, concurrent operations, ownership, invalid inputs, authorization, and rollback.

### Verification status

The backend and frontend built locally. All 29 Jest tests passed with PostgreSQL 16.16 and Redis 8.12.2, including 12 unit, nine integration, and eight end-to-end tests. Migrations for the test and demo databases, demo seeding, and the live API readiness check passed. [GitHub Actions](https://github.com/Daniil2243/FinCore/actions/runs/51434874502) verified Docker Compose startup, API and Swagger availability, and demo sign-in through Nginx.
