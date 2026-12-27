# FinWise AI — Intelligent Personal Finance Manager

Full-stack personal finance management application built with React, Vite, Tailwind CSS, Recharts, Express.js, Cloud SQL (PostgreSQL) with Drizzle ORM, Firebase Authentication, and the Google Gemini API.

## Architecture

- **Frontend (`/src`)**: React 19, TypeScript, Vite, Tailwind CSS v4 (light & dark themes), Recharts, Lucide React, React Router.
- **Backend (`/server.ts`, `/src/services`, `/src/middleware`)**: Node.js + Express REST API serving both `/api/*` and the React app on port 3000.
- **Database (`/src/db`, `/database/schema.sql`)**: Cloud SQL for PostgreSQL managed via Drizzle ORM with 7 normalized tables (`users`, `categories`, `transactions`, `budgets`, `savings_goals`, `ai_insights`, `chat_history`).
- **Authentication**: Firebase Auth (Google Sign-In) with server-side `firebase-admin` ID token verification (`Authorization: Bearer <idToken>`). Every query is strictly scoped to the authenticated user.
- **AI Engine (`/src/services/geminiService.ts`)**: Server-side `@google/genai` SDK (`ai.interactions.create` with `gemini-helium`), grounded strictly in the authenticated user's database snapshot.

## Setup & Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables (see `.env.example`):
   - `GEMINI_API_KEY`: Server-side Gemini API key.
   - `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`: PostgreSQL connection parameters.
3. Push database schema:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
4. Start development server:
   ```bash
   npm run dev
   ```
5. Build for production:
   ```bash
   npm run build
   npm start
   ```

## REST API Documentation

All `/api/*` routes (except `/api/health`) require `Authorization: Bearer <firebase-id-token>`.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/auth/profile` | Fetch authenticated user profile & preferences |
| `PUT` | `/api/auth/profile` | Update name, currency, or theme preference |
| `GET` | `/api/categories` | List default income & expense categories |
| `GET` | `/api/transactions` | List/filter/search transactions |
| `POST` | `/api/transactions` | Create income or expense transaction |
| `PUT` | `/api/transactions/:id` | Update a user-owned transaction |
| `DELETE` | `/api/transactions/:id` | Delete a user-owned transaction |
| `GET` | `/api/dashboard/summary` | Summary cards, 6-month series, pie chart, weekly spending, budgets, goals, insights |
| `GET` | `/api/dashboard/analytics` | Daily, weekly, monthly, yearly & category analytics |
| `GET` | `/api/budgets` | List monthly budgets with computed spending progress & 80%/100% status |
| `POST` | `/api/budgets` | Create or upsert a monthly budget |
| `PUT` | `/api/budgets/:id` | Update a budget limit |
| `DELETE` | `/api/budgets/:id` | Delete a budget |
| `GET` | `/api/savings` | List savings goals with progress % and remaining amount |
| `POST` | `/api/savings` | Create a savings goal |
| `PUT` | `/api/savings/:id` | Update goal details or current saved balance |
| `DELETE` | `/api/savings/:id` | Delete a savings goal |
| `GET` | `/api/ai/chat` | Retrieve saved AI chat history |
| `POST` | `/api/ai/chat` | Ask Gemini grounded in actual user DB snapshot |
| `DELETE` | `/api/ai/chat` | Clear chat history |
| `GET` | `/api/ai/insights` | List stored AI insights or deterministic ledger insights |
| `POST` | `/api/ai/insights/generate` | Generate & save fresh Gemini insights |
| `GET` | `/api/ai/predictions` | Linear regression + 3-month moving average forecasts |
| `GET` | `/api/reports/monthly` | Monthly executive statement data |
| `GET` | `/api/reports/export` | Export filtered transactions as formula-safe CSV |
| `POST` | `/api/account/seed-sample` | Populate 6-month starter ledger on an empty account |
| `DELETE` | `/api/account/data` | Clear all user-owned financial data |
