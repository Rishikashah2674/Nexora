# Nexora

**Nexora** is a full-stack social networking platform built with the **MERN stack** (MongoDB, Express.js, React, Node.js) and **Socket.IO**, featuring a premium black UI theme, real-time 1-to-1 messaging, 24-hour ephemeral stories, Instagram-style public/private account privacy, and an admin governance dashboard.

---

## Visual Identity & UI

- **Premium Black Theme:** Deep black and dark charcoal surfaces with cyan-to-violet accents derived from the Nexora logo (`client/src/Img/file_0000000030008208931deea213bd64d2.png` and `client/src/Components/Brand/NexoraLogo.js`).
- **Responsive Navigation:** Desktop `Sidebar`, `TopNav` header, and mobile `BottomNav` for seamless switching across Home, Search, Explore, Messages, Notifications, Profile, Settings, and Admin.
- **Accessible & Modern Components:** Consistent rounded cards, interactive modals (`CreatePostModal`, `EditPostModal`, `CreateStoryModal`, `ProfileModal`, `SearchModal`, `ExploreModal`), and clear loading/error states.

---

## Key Features

### 1. Authentication & Account Security
- User registration with real-time debounced username availability checks (`GET /user/check-username/:username`), reserved-handle protection, email validation, and strong password enforcement.
- Login via **email or `@username`**, `bcrypt` password hashing, and **JWT** authentication (`Authorization: Bearer <token>`).
- Password change, account deactivation, and Forgot/Reset Password flow with SHA-256 hashed single-use tokens and `tokenVersion` session invalidation.

### 2. Profiles, Discovery & Public/Private Accounts
- User profiles with editable bio, profile avatar, and cover banner (`defaultProfile.png` and `defaultCover.jpg` fallbacks).
- **Public & Private Account System** in Settings (`/settings`):
  - Switching to **Private** requires follow-request approval for new followers and restricts posts, stories, and direct media URLs to approved followers.
  - Follow-request inbox to accept or reject pending requests.
- User search and suggested-users discovery.

### 3. Posts, Multi-Media & Comments
- Create, edit, and delete posts supporting text, up to **10 images** (JPG/JPEG/PNG/WebP, max 5 MB each), or **1 video** (MP4/WebM, max 50 MB) with magic-byte validation.
- Optimistic like/unlike, bookmarking (`/saved`), and detailed post view (`/post/:id`).
- Nested comments and replies with edit/delete moderation.

### 4. Ephemeral 24-Hour Stories
- Independent `Story` model and API (`/story`), completely separate from regular posts.
- Horizontal Stories strip on the homepage with unviewed/viewed ring states and a full-screen auto-advancing Story viewer with progress bars, likes, viewer list, and automatic 24-hour expiration.

### 5. Following-Based Homepage Feed
- Home timeline (`/home`) scoped to posts and active stories from followed accounts and the logged-in user, with cursor-based pagination and refresh controls.

### 6. Real-Time 1-to-1 Messaging & Notifications
- **Socket.IO** real-time chat (`/messages`) with online presence indicators, typing indicators, delivery/read receipts, atomic message soft-deletion, and rate limiting.
- **Protected Private Chat Images:** Stored outside `public/` (`CHAT_MEDIA_DIR`) and streamed strictly to conversation participants via `GET /message/:conversationId/media/:filename`.
- Persistent and real-time **Notifications** (`/notifications` and `NotificationBell`) for likes, comments, replies, follows, follow requests, messages, and story likes.

### 7. Admin Governance Dashboard (`/admin`)
- Protected by `authMiddleWare` + `adminMiddleWare` (`isAdmin: true`).
- Overview metrics, paginated user directory with status filters (`All`, `Active`, `Deactivated`, `Banned`), user inspection, role promotion/demotion, ban/unban actions, and admin audit logs.

---

## Tech Stack

- **Frontend:** React 18, Redux, Redux Thunk, React Router v6, Axios, Socket.IO Client, Material UI Icons
- **Backend:** Node.js, Express.js, MongoDB, Mongoose, Socket.IO, JSON Web Tokens (`jsonwebtoken`), `bcrypt`, Multer, `dotenv`, CORS
- **Deployment Targets:** Vercel (Frontend), Render (Backend), MongoDB Atlas (Database)

---

## Project Structure

```text
Nexora/
├── client/                  # React frontend
│   ├── public/              # Static HTML & favicons
│   ├── vercel.json          # SPA rewrite rules for Vercel
│   └── src/
│       ├── actions/         # Redux async thunks
│       ├── api/             # Centralized ApiClient + domain API modules
│       ├── Components/      # Reusable UI components & modals
│       ├── Img/             # Logo & UI image assets
│       ├── Pages/           # Route pages (Auth, Home, Profile, Messages, Notifications, Settings, PostDetail, Admin)
│       ├── reducers/        # Redux reducers
│       ├── services/        # Socket.IO client service
│       ├── store/           # Redux store with localStorage persistence
│       └── utils/           # Media URL/file validation & auth validators
└── Server/                  # Node.js / Express backend
    ├── index.js             # Express + HTTP + Socket.IO entrypoint, CORS, /health
    ├── Controllers/         # Route business logic
    ├── Middleware/          # authMiddleWare, adminMiddleWare, mediaAccessMiddleware
    ├── Models/              # Mongoose schemas & indexes
    ├── Routes/              # REST API route definitions
    ├── Services/            # socketService & emailService
    ├── public/images/       # Default avatars & uploaded public images
    └── test/                # Node test runner suites
```

---

## Local Development Setup

### Prerequisites
- Node.js (v18+ recommended)
- MongoDB Atlas URI (or local MongoDB instance)

### 1. Backend (`Server/`)
Create `Server/.env` (never commit `.env` files):
```env
MONGO_DB=<your-mongodb-connection-string>
JWT_KEY=<your-strong-jwt-secret>
PORT=5000
CLIENT_URL=http://localhost:3000
CORS_ORIGIN=http://localhost:3000
```
*(Optional SMTP variables for password reset emails: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`.)*

Install dependencies and start:
```bash
cd Server
npm install
npm run dev
```

### 2. Frontend (`client/`)
Create `client/.env`:
```env
REACT_APP_API_URL=http://localhost:5000
REACT_APP_PUBLIC_FOLDER=http://localhost:5000/images/
```

Install dependencies and start:
```bash
cd client
npm install
npm start
```

---

## Running Tests & Production Build

```bash
# Backend tests
npm --prefix Server test

# Frontend tests
npm --prefix client test -- --watchAll=false

# Frontend production build
npm --prefix client run build
```

---

## Contributors

- **Rishika Shah**
- **Mahi Kansara**
