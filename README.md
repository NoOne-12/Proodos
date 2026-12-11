# PROODOS - Personal Learning Roadmap & Consistency Tracker

Proodos is a full-stack personal "Learning Operating System" that allows users to create custom roadmaps, track their learning sessions, and visualize consistency over time.

## 1. Project Structure

The project uses a monorepo setup configured via npm workspaces.

```text
proodos/
├── client/                 # React frontend (Vite, Tailwind v4, Redux)
│   ├── src/
│   │   ├── components/     # Reusable UI components
│   │   ├── layouts/        # Page layouts (MainLayout, AuthLayout)
│   │   ├── pages/          # Page components (Dashboard, Roadmap, History)
│   │   ├── store/          # Redux store
│   │   └── index.css       # Tailwind configuration & global styles
│   └── package.json
├── server/                 # Node.js backend (Express, Prisma, PostgreSQL)
│   ├── src/
│   │   ├── controllers/    # Route controllers
│   │   ├── lib/            # Prisma client instance
│   │   ├── middleware/     # Auth and error handling middleware
│   │   ├── routes/         # Express routes
│   │   ├── utils/          # Helper classes
│   │   ├── validators/     # Zod schemas for input validation
│   │   └── server.ts       # Server entry point
│   ├── prisma/             # Prisma schema and seed script
│   └── package.json
├── docker-compose.yml      # Local development PostgreSQL setup
└── package.json            # Root workspace definitions & concurrent scripts
```

## 2. Database Schema Summary

The database uses PostgreSQL, managed via Prisma ORM.

- **User**: Authentication details (`id`, `name`, `email`, `passwordHash`).
- **Roadmap**: Top-level learning paths (`title`, `description`, `targetDate`, `status`).
- **Category**: Roadmap segments (`name`, `order`).
- **Skill**: Specific topics to learn (`title`, `status: NOT_STARTED | IN_PROGRESS | COMPLETED`, `order`).
- **LearningSession**: Tracked learning instances (`skillId`, `startedAt`, `endedAt`, `durationMinutes`, `notes`).
- **Goal**: User goals (`type`, `targetValue`, `deadline`, `status`).

## 3. API Endpoint Summary

### Auth
- `POST /api/auth/register` - Create an account
- `POST /api/auth/login` - Authenticate and get JWT cookie
- `POST /api/auth/logout` - Clear JWT cookie
- `GET /api/auth/me` - Get current user

### Roadmaps
- `GET /api/roadmaps` - List roadmaps
- `GET /api/roadmaps/:id` - Get roadmap with nested categories & skills
- `POST /api/roadmaps` - Create roadmap (optionally with nested `categories` and `skills` in a single database transaction)
- `PUT /api/roadmaps/:id` - Edit roadmap
- `DELETE /api/roadmaps/:id` - Delete roadmap

### Proodos AI (Roadmap Generator)
- `POST /api/ai/roadmaps/generate` - Generate an editable, unsaved roadmap draft from natural-language goals
- `POST /api/ai/roadmaps/improve` - Refine an existing roadmap draft based on user instructions (without saving to the database)

### Categories
- `POST /api/categories` - Create category
- `PUT /api/categories/:id` - Update category
- `DELETE /api/categories/:id` - Delete category

### Skills
- `POST /api/skills` - Create skill
- `PUT /api/skills/:id` - Update skill
- `PATCH /api/skills/:id/status` - Mark skill status
- `DELETE /api/skills/:id` - Delete skill

### Learning Sessions
- `POST /api/learning/sessions` - Record a session
- `GET /api/learning/sessions` - List recent sessions

### Dashboard
- `GET /api/dashboard` - Get calculated stats (streak, heatmaps, target times)

## 4. Setup Instructions

Prerequisites: Node.js (v18+), npm workspaces support, and Docker (for PostgreSQL).

1. Clone or extract the `proodos` directory.
2. Run `npm install` at the root folder to install dependencies for both client and server.
3. Start the database using `docker-compose up -d`.

## 5. Environment Variables Required

Create `.env` inside `server/`:
```env
DATABASE_URL="postgresql://proodos_user:proodos_password@localhost:5432/proodos_dbs?schema=public"
PORT=3001
CLIENT_URL="http://localhost:5173"
JWT_SECRET="your_secret_key"
NODE_ENV="development"

# Proodos AI Configuration (optional unless using AI Roadmap Generator)
AI_PROVIDER="openai"          # Supported: openai | gemini
AI_API_KEY="your_provider_api_key"
AI_MODEL=""                   # Optional override (defaults: gpt-4o-mini or gemini-3.5-flash-lite)
AI_RATE_LIMIT_MAX="20"        # Max AI requests per 15-minute window per user
```

## 6. How to Run Locally

1. Start PostgreSQL: `docker-compose up -d`
2. Push the Prisma Schema:
   ```bash
   cd server
   npx prisma db push
   # Optional: Seed the database
   npx ts-node prisma/seed.ts
   ```
3. Run the development servers concurrently from the root directory:
   ```bash
   npm run dev
   ```
   *(This requires you to add `"dev": "concurrently \"npm run dev -w server\" \"npm run dev -w client\""` to your root package.json)*. 
   Alternatively, open two terminals:
   - Terminal 1: `cd server && npm run dev`
   - Terminal 2: `cd client && npm run dev`

## 7. How to Run Tests

For backend testing (Jest + Supertest):
```bash
cd server
npm run test
```

## 8. How to Build for Production

1. **Build Backend**:
   ```bash
   cd server
   npm run build
   ```
   This transpiles the TypeScript code into the `server/dist` folder.

2. **Build Frontend**:
   ```bash
   cd client
   npm run build
   ```
   This builds an optimized production static bundle in `client/dist`.

## 9. Deployment Instructions

1. **Database**: Provision a managed PostgreSQL instance (e.g., Supabase, Neon, AWS RDS). Update `DATABASE_URL`.
2. **Backend**: Deploy the Node.js server to a platform like Render, Railway, or Heroku. Ensure `NODE_ENV=production` and `CLIENT_URL` matches the frontend domain. Run migrations using `npx prisma migrate deploy` on the remote database.
3. **Frontend**: Deploy the static `dist` folder to Vercel, Netlify, or Cloudflare Pages. Point API requests to the backend URL.
4. **Security**: Ensure cookies use `secure: true` in production (this is automatically handled if `NODE_ENV=production`).

## 10. Limitations & Future Improvements

- **Testing Coverage**: E2E and comprehensive testing could be expanded with Cypress or Playwright.
- **Complex Streaks**: The streak calculation is functional but naive for massive datasets; a cron job or materialized view could optimize this.
- **Pagination**: The learning history API limits to 50 records. Proper cursor-based pagination should be added for production scale.
- **Goals Module**: The backend schema supports Goals, but API endpoints for them can be built out following the pattern used for Roadmaps.

## 11. Proodos AI — Roadmap Generator (Phase 1)

### Architecture
The AI module (`server/src/modules/ai/`) uses a provider-independent architecture so business logic is decoupled from any single LLM vendor:
- **`AIProvider` (`providers/ai.provider.ts`)**: Shared interface implemented by `OpenAIProvider` (`providers/openai.provider.ts`) and `GeminiProvider` (`providers/gemini.provider.ts`).
- **`createAIProvider()` (`providers/provider.factory.ts`)**: Selects the provider from `AI_PROVIDER`, `AI_API_KEY`, and `AI_MODEL` environment variables.
- **`RoadmapGeneratorService` (`services/roadmap-generator.ts`)**: Orchestrates prompt generation, structured JSON parsing, Zod validation, and 1-based sequential order normalization.
- **`prompts/roadmap.prompt.ts`**: Builds system/user prompts for generation and refinement without including user PII.

### Generation & Approval Workflow
1. User clicks **Generate with AI** on the Roadmaps page and describes their learning goal, current knowledge, timeline, and study time.
2. Frontend calls `POST /api/ai/roadmaps/generate`, which returns an unsaved `AIRoadmapDraft`.
3. User reviews and edits the draft in the preview modal (title, description, daily target, milestones, expected outcomes, categories, skills, and ordering) or requests AI refinements via `POST /api/ai/roadmaps/improve`.
4. Only when the user clicks **Approve and Create Roadmap** does the frontend call `POST /api/roadmaps`, persisting the roadmap, categories, and skills atomically inside a Prisma `$transaction`. Discarding a draft leaves the database untouched.

### Validation & Security
- **Input & Output Validation**: All incoming requests and AI responses are validated with Zod (`ai.validator.ts`), preventing missing fields, oversized payloads, duplicate category/skill names, invalid durations, and malformed JSON.
- **Authorization & Ownership**: All AI routes require `requireAuth` (JWT cookie or Bearer token). Ownership (`userId`) is always derived from the authenticated session, never from request bodies or AI output.
- **Rate Limiting**: AI endpoints are protected by a per-user sliding-window rate limiter (`server/src/middleware/rateLimit.ts`).
- **Secret Isolation**: `AI_API_KEY` is read strictly on the backend and never exposed to the client.
