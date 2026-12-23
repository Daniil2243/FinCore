# FinCore

[English](README_EN.md) · [Видео работы приложения](https://daniil2243.github.io/portfolio/work/fincore-demo.mp4) · [Запуски CI](https://github.com/Daniil2243/FinCore/actions/workflows/ci.yml)

[![FinCore CI](https://github.com/Daniil2243/FinCore/actions/workflows/ci.yml/badge.svg)](https://github.com/Daniil2243/FinCore/actions/workflows/ci.yml)

FinCore — проект для портфолио с виртуальными счетами в USD. На примере перевода он показывает, как backend проверяет доступ к счетам, защищает от повторного и параллельного списания и ведёт журнал двойной записи. В интерфейсе доступны история операций, графики расходов, симуляция пополнения и административный журнал действий.

![Дашборд FinCore с остатками, операциями и категориями расходов](docs/media/dashboard.png)

[Перевод](docs/media/transfer.png) · [Мобильный дашборд](docs/media/dashboard-mobile.png) · [Журнал администратора](docs/media/admin-audit.png) · [Файл видео](docs/media/fincore-demo.mp4)

## Быстрый старт

Понадобятся Docker с Compose v2 и Node.js 22+ для настройки локального окружения.

```sh
git clone https://github.com/Daniil2243/FinCore.git
cd FinCore
node infra/init-env.mjs
docker compose up --build --wait
```

Откройте [приложение](http://localhost:8080). Сервис миграций применит схему базы и добавит два пользовательских счёта с виртуальными остатками и примерами операций. Скрипт создаёт пароль базы и отдельные секреты подписи в игнорируемом `.env`. Существующий файл сохраняется.

| Роль | Email | Локальный демопароль |
| --- | --- | --- |
| Пользователь | `demo@fincore.test` | `FinCoreDemo2026!` |
| Администратор | `admin@fincore.test` | `FinCoreAdmin2026!` |

Команда `docker compose down` остановит приложение и сохранит данные в томе PostgreSQL.

## Архитектура

React отвечает за дашборд и формы. Nginx отдаёт сборку frontend и перенаправляет `/api` в NestJS на том же origin. API работает с PostgreSQL через Prisma. В базе хранятся пользователи, сессии и бухгалтерский журнал. Redis используется для кеширования аналитики и ограничения частоты запросов.

```mermaid
flowchart LR
    Browser["React в браузере"] --> Nginx
    Nginx -->|"/api"| API["NestJS REST API"]
    API --> DB[("PostgreSQL")]
    API --> Redis[("Redis")]
    API --> Simulator["Симулятор платежей"]
    Simulator -->|Подписанный webhook| API
    Migrate["Миграции Prisma и демоданные"] --> DB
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

Ограничения базы и правила построения проводок описаны в [Prisma-схеме](server/prisma/schema.prisma) и [SQL-миграции](server/prisma/migrations/202612230001_initial/migration.sql).

### Переводы и пополнения

- Суммы хранятся целыми числами в центах в колонках PostgreSQL `bigint`. В JSON они передаются строками.
- Сервис проверяет владельца счёта списания и блокирует строки обоих счетов в порядке их идентификаторов. После проверки остатка одна транзакция записывает операцию, равные по сумме дебет и кредит, обновляет остатки и добавляет запись в аудит. При ошибке изменения откатываются.
- Ключ идемпотентности привязан к пользователю. Повтор запроса с теми же параметрами возвращает сохранённую операцию. При повторе с изменёнными параметрами API отвечает `409 Conflict`.
- Симулятор создаёт пополнение в статусе `PENDING`. Сервер проверяет HMAC-подпись с меткой времени, сохраняет идентификатор события и завершает платёж атомарно. Повтор события не создаст зачисление.
- Пароли хешируются через scrypt. Access JWT используется в защищённых запросах, refresh JWT обновляется с ротацией в HttpOnly cookie. Роль и принадлежность счёта проверяются на сервере. Ключ кеша аналитики содержит версию операций пользователя, которая меняется при записи проводок.

## Пример API

При запущенном приложении откройте [Swagger UI](http://localhost:8080/api/docs) или [OpenAPI JSON](http://localhost:8080/api/openapi.json).

1. Отправьте `POST /api/auth/login` с email и паролем демопользователя. Скопируйте полученный `accessToken`.
2. Отправьте `GET /api/accounts` с заголовком `Authorization: Bearer <accessToken>`, чтобы получить идентификаторы двух счетов.
3. Подставьте токен и идентификаторы в запрос ниже. Сумма перевода составляет 12,50 USD.

```http
POST /api/transfers HTTP/1.1
Host: localhost:8080
Authorization: Bearer <accessToken>
Content-Type: application/json
Idempotency-Key: demo-transfer-001

{
  "sourceAccountId": "<UUID счета списания>",
  "targetAccountId": "<UUID счета зачисления>",
  "amountMinor": "1250",
  "description": "Move funds to savings"
}
```

Успешный ответ содержит идентификатор и статус `COMPLETED`. Проверьте операцию через `GET /api/transactions?status=COMPLETED&page=1&limit=10`. При повторе запроса сохраните ключ. Для отдельного перевода сгенерируйте новый.

| Маршрут | Назначение |
| --- | --- |
| `/api/auth/*`, `/api/profile` | Регистрация, вход, обновление и отзыв сессии, профиль |
| `/api/accounts`, `/api/transfers` | Просмотр и открытие счетов, движение виртуальных средств |
| `/api/transactions`, `/api/categories`, `/api/analytics` | История с фильтрами, категории и сводки по месяцам и расходам |
| `/api/payments`, `/api/payments/:id/simulate`, `/api/webhooks/payments` | Виртуальное пополнение и обработка ответа провайдера |
| `/api/admin/users`, `/api/admin/transactions`, `/api/admin/audit` | Административные маршруты |
| `/api/health` | Готовность API, базы данных и Redis |

## Проверки и ограничения

[Workflow](.github/workflows/ci.yml) запускает 29 тестов Jest. Они проверяют конкурентное списание, повтор запросов, недостаток средств, доступ к счетам, валидацию, откат и повторное событие webhook. Интеграционные и E2E-тесты используют PostgreSQL и Redis. Отдельная задача собирает и запускает Compose, проверяет доступность frontend и Swagger, а также вход демопользователя через Nginx.

В проекте используются виртуальные USD и симулятор платёжного провайдера. Публично доступна видеозапись, а backend запускается локально через Compose. В этой конфигурации веб-порт привязан к loopback, а PostgreSQL и Redis находятся во внутренней сети Compose. Для размещения в сети нужны TLS, отдельные секреты и учётные записи, ограниченный доступ к административной части и отключённые демоданные.
