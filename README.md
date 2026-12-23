# FinCore

[English](README_EN.md) · [Подготовка к собеседованию](INTERVIEW_PREP_RU.md)

FinCore — самостоятельный портфолио-проект Даниила Унковского. Он показывает, как API финансовой платформы ведёт счета, проводит переводы, обрабатывает повторные запросы и сохраняет историю операций. Все суммы виртуальные. Пополнение проходит через встроенный симулятор платёжного провайдера.

**Стек** · Node.js 22, TypeScript strict, NestJS, PostgreSQL, Prisma, Redis, React, Docker Compose, Swagger, Jest и GitHub Actions.

## Запуск

Понадобятся Node.js 22+ и Docker с Compose v2. В корне репозитория выполните:

```sh
node infra/init-env.mjs
docker compose up --build --wait
```

1. Откройте интерфейс по адресу <http://localhost:8080>.
2. Войдите как пользователь, выберите два счёта и выполните перевод.
3. Откройте [Swagger UI](http://localhost:8080/api/docs) или скачайте [OpenAPI JSON](http://localhost:8080/api/openapi.json).
4. Чтобы остановить проект и сохранить данные, выполните `docker compose down`.

Скрипт создаёт локальный `.env` со случайными ключами и паролем PostgreSQL. Существующий файл сохраняется. Compose запускает миграции и заполняет базу при `DEMO_SEED=true`. Браузер обращается к API через Nginx по тому же origin. Только веб-порт доступен с хоста и привязан к loopback.

| Роль | Email | Локальный демонстрационный пароль |
| --- | --- | --- |
| Пользователь | `demo@fincore.test` | `FinCoreDemo2026!` |
| Администратор | `admin@fincore.test` | `FinCoreAdmin2026!` |

Эти общедоступные пароли предназначены для локальной демонстрации. Для размещения в сети нужны TLS, `COOKIE_SECURE=true`, индивидуальные секреты, закрытые PostgreSQL и Redis и частный доступ к администрированию. Для развёртывания используйте `DEMO_SEED=false` и отдельно создайте первую административную учётную запись.

## Интерфейс и запись демонстрации

[Демонстрация работы FinCore (MP4, 31 секунда)](docs/media/fincore-demo.mp4) показывает вход, перевод через API, запись в истории, пополнение через симулятор и аудит. Скриншоты показывают [дашборд](docs/media/dashboard.png), [мобильный дашборд](docs/media/dashboard-mobile.png), [перевод](docs/media/transfer.png) и [журнал администратора](docs/media/admin-audit.png).

После запуска Compose сценарий [capture-demo.mjs](web/scripts/capture-demo.mjs) позволяет записать действия через настоящий API. В каталоге `web` установите Playwright для записи командой `npm install --no-save --package-lock=false playwright` и загрузите Chromium через `npx playwright install chromium`. Передайте `DEMO_USER_PASSWORD` в окружение и запустите `node scripts/capture-demo.mjs --record`. Используйте демонстрационные аккаунты.

## Архитектура

```mermaid
flowchart LR
    Browser["Браузер"]
    Nginx["Nginx"]
    API["NestJS REST API"]
    DB[("PostgreSQL")]
    Redis[("Redis")]
    Provider["Симулятор платёжного провайдера"]
    Migration["Prisma migrate и demo seed"]
    Browser -->|HTTP, same origin| Nginx
    Nginx -->|"/api"| API
    API -->|Prisma| DB
    API -->|Кеш и ограничения частоты| Redis
    API -->|Виртуальное пополнение| Provider
    Provider -->|Подписанное событие| API
    Migration --> DB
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

Актуальные типы и ограничения описаны в [Prisma schema](server/prisma/schema.prisma) и [SQL-миграциях](server/prisma/migrations/).

## Основные маршруты API

| Маршрут | Назначение |
| --- | --- |
| `POST /api/auth/register`, `/login`, `/refresh`, `/logout` | Регистрация и управление сессиями |
| `GET /api/profile`, `PATCH /api/profile` | Профиль текущего пользователя |
| `GET /api/accounts`, `POST /api/accounts` | Просмотр и открытие виртуальных счетов |
| `POST /api/transfers` | Атомарный перевод с заголовком `Idempotency-Key` |
| `GET /api/transactions` | История с фильтрацией, поиском и пагинацией |
| `GET /api/categories`, `GET /api/analytics` | Категории, сводка и помесячная динамика |
| `POST /api/payments`, `POST /api/payments/:id/simulate` | Создание и завершение пробного пополнения через симулятор |
| `GET /api/admin/users`, `/transactions`, `/audit` | Пользователи, операции и аудит для администратора |
| `POST /api/webhooks/payments` | Приём события платёжного провайдера |
| `GET /api/health` | Готовность API, PostgreSQL и Redis |

Для защищённых операций передавайте `Authorization: Bearer <accessToken>`. Передавайте суммы как строки в целых центах. Например, `"1275"` означает 12,75 USD. Swagger содержит схемы запросов и ответов.

## Надёжность и безопасность

- Перевод, изменение обоих остатков, две бухгалтерские записи и связанные изменения выполняются в одной транзакции PostgreSQL. Одно списание и одно зачисление дают суммарное изменение журнала в ноль.
- Одновременные запросы синхронизируются на уровне PostgreSQL. Списание проверяет доступный остаток с учётом конкуренции. Изменения при ошибке откатываются вместе.
- Уникальная комбинация пользователя, типа операции и ключа идемпотентности связывает повтор с исходной операцией. Повтор с изменёнными параметрами отклоняется.
- Для сессий используются короткоживущий JWT access token и ротируемый JWT refresh token в HttpOnly cookie. Роли и доступ к ресурсам проверяются в API. Пароли хранятся в виде хешей.
- API валидирует DTO и подпись webhook. Повторная доставка события сохраняет итог операции и не создаёт повторного зачисления.
- Redis хранит кеш аналитики и счётчики rate limiting. PostgreSQL хранит авторитетный журнал и остатки.

## Тестирование

См. [GitHub Actions workflow](.github/workflows/ci.yml). CI применяет миграции в PostgreSQL, запускает unit-, integration- и end-to-end-тесты с PostgreSQL и Redis, собирает Docker-образы и проверяет интерфейс, API и Swagger через Nginx.

```sh
cd server
npm ci
npm run prisma:generate
npm run build
npm run test:unit
npm run test:integration
npm run test:e2e
```

Для интеграционных и E2E-тестов настройте приложение на отдельную тестовую базу и Redis через переменные окружения и примените миграции командой `npm run db:migrate`. Список переменных и конфигурация проверок приведены в workflow. Тесты проверяют успешный перевод, недостаток средств, повтор, одновременные запросы, владение счётом, валидацию, авторизацию и откат.

### Статус проверок

Локально собраны backend и frontend. На PostgreSQL 16.16 и Redis 8.12.2 прошли все 29 тестов Jest. Из них 12 unit-, 9 integration- и 8 E2E-тестов. Миграции тестовой и демонстрационной баз, заполнение демоданными и HTTP-проверка готовности прошли. [GitHub Actions](https://github.com/Daniil2243/FinCore/actions/runs/51434874502) подтвердил запуск Docker Compose, доступность API и Swagger и вход демопользователя через Nginx.
