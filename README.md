<div align="center">

# ProtoMesh

**Precision 2D Engineering Technical Drawing to 1:1 mm 3D Electronic Enclosure Generator & Manifold Inspector**

[![React](https://img.shields.io/badge/React-19.0-61DAFB?style=for-the-badge&logo=react&logoColor=0B0F17)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-0.187-000000?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Express](https://img.shields.io/badge/Express-4.21-1F2937?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Drizzle_ORM-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://orm.drizzle.team/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Export](https://img.shields.io/badge/CAD_Export-STL_%7C_3MF_%7C_GLB_%7C_OBJ-10B981?style=for-the-badge)](#)

</div>

---

<p align="center">
  <img src="docs/protomesh-workspace.png" alt="ProtoMesh 3D CAD Workspace" width="100%" />
</p>

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/technical-drawing-input.jpg" alt="2D Technical CAD Drawing Input" width="100%" />
      <br />
      <sub><b>Input · 2D Orthographic CAD Drawing</b> — Strict technical drawing validation, mm dimension extraction, top/bottom assembly parsing, cutouts, strap loops & embossed text/emblem detection.</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/stl-slicer-preview.png" alt="1:1 mm Exported 3D Mesh Preview" width="100%" />
      <br />
      <sub><b>Output · 1:1 mm Watertight Manifold Mesh</b> — True-to-scale STL & multi-part 3MF export verified with zero boundary edges and slicer-ready geometry.</sub>
    </td>
  </tr>
</table>

---

## Project Structure

```text
protomesh/
├── docs/                                # Documentation screenshots & sample CAD sheet
│   ├── protomesh-workspace.png          # Full workspace UI screenshot
│   ├── technical-drawing-input.jpg      # Sample 2D engineering drawing input
│   └── stl-slicer-preview.png           # Exported 3D CAD mesh preview
├── server/                              # Backend services
│   ├── auth.ts                          # Scrypt password hashing & bearer session middleware
│   └── gemini.ts                        # Gemini multimodal 2D technical drawing & CAD parser
├── src/
│   ├── components/                      # Modular workspace UI
│   │   ├── GeneratePanel.tsx            # CAD sheet uploader, validation alerts & reconstruction controls
│   │   ├── LeftRail.tsx                 # Workspace mode rail (Model / Image / Project / Settings)
│   │   ├── Modals.tsx                   # Auth, Export (GLB/STL/3MF/OBJ), Printability & Shortcuts modals
│   │   ├── RightPanel.tsx               # Saved Assets library & Property / Topology / Parts inspector
│   │   ├── ThreeViewport.tsx            # Interactive Three.js PBR viewport, orbit, wireframe & explode view
│   │   ├── TopBar.tsx                   # Workspace header, project selector & user session menu
│   │   └── ViewportOverlays.tsx         # Viewport telemetry, material preset dock & STL/3MF quick export
│   ├── db/
│   │   ├── index.ts                     # PostgreSQL connection pool (SSL-aware) & auto schema bootstrap
│   │   └── schema.ts                    # Drizzle ORM tables & TypeScript CAD spec interfaces
│   ├── lib/
│   │   ├── api.ts                       # Typed REST client for auth, projects, models & AI parsing
│   │   └── img2threejs.ts               # 1:1 mm CAD mesh builder, manifold analyzer & STL/3MF/GLB/OBJ exporters
│   ├── types/
│   │   └── protomesh.ts                 # Shared frontend workspace types & presets
│   ├── App.tsx                          # Root state orchestration & end-to-end generation workflow
│   ├── index.css                        # Tailwind CSS v4 entry stylesheet
│   └── main.tsx                         # React 19 DOM mount
├── drizzle.config.ts                    # Drizzle Kit PostgreSQL configuration
├── index.html                           # Vite HTML entry point
├── metadata.json                        # App manifest metadata
├── package.json                         # Scripts & dependencies
├── server.ts                            # Express API server + Vite middleware (dev) / dist static (prod)
├── tsconfig.json                        # TypeScript compiler configuration
└── vite.config.ts                       # Vite + React + Tailwind v4 configuration
```

---

## System Architecture

ProtoMesh uses a split **server-side CAD specification parser** and **client-side deterministic Three.js B-rep/extrusion mesh builder** so every generated enclosure preserves exact millimeter dimensions and watertight manifold topology.

```mermaid
flowchart LR
    U[2D Technical Drawing Upload] -->|Downscaled PNG/JPEG| API[Express API Server]
    API -->|/api/ai/reconstruct-technical| AI[Gemini Vision CAD Parser]
    AI -->|isTechnicalDrawing: false| REJ[Strict Rejection Alert]
    AI -->|isTechnicalDrawing: true + TechnicalDrawingSpec| BUILD[Three.js 1:1 mm CAD Builder]
    BUILD --> VP[Interactive PBR 3D Viewport]
    BUILD --> TOPO[Manifold & Printability Analyzer]
    BUILD --> EXP[Exporters: Binary STL / Z-up 3MF / GLB / OBJ]
    API <-->|Drizzle ORM| PG[(PostgreSQL Database)]
```

### Core Pipeline Stages

1. **Strict 2D Technical Drawing Validation**
   - `POST /api/ai/reconstruct-technical` inspects uploaded images with structured JSON output (`server/gemini.ts`).
   - Non-technical photos, UI screenshots, or casual 3D snapshots are rejected (`isTechnicalDrawing: false`) with an actionable reason instead of hallucinating inaccurate geometry.
2. **Generalized Millimeter Feature Extraction (`TechnicalDrawingSpec`)**
   - Extracts outer dimensions (`width`, `depth`, `height` in mm), wall thickness, corner radius, body shape (`rounded_rect`, `stadium`, `chamfer_rect`), and material PBR hints from the drawing's title block and callouts.
   - Maps `topCover` (seam lip, recessed pocket, canvas-baked embossed text & emblem bump texture), `bottomBase` (hollow cavity + floor cutouts), side-wall `cutouts`, `protrusions` (buttons, slotted strap loops, mounting ears, bosses), and `holeArrays`.
3. **1:1 Millimeter Mesh Synthesis & Manifold Analysis (`src/lib/img2threejs.ts`)**
   - `buildTechnicalDrawingMesh()` constructs multi-part watertight meshes normalized for viewport framing while tracking exact `unitScaleMm`.
   - `computeTopologyAndPrintability()` calculates real millimeter bounding dimensions, volume ($\text{cm}^3$), boundary edges, Euler characteristic, overhang percentage, and per-part triangle counts.
4. **CAD & Slicer Export**
   - **STL**: Binary millimeter-scaled STL ready for Cura, PrusaSlicer, or Bambu Studio.
   - **3MF**: Open Packaging Conventions (OPC) ZIP archive containing Z-up millimeter vertex coordinates, `<basematerials>` part colors, and named multi-part `<object>` nodes.
   - **GLB / OBJ**: Standard 3D exchange formats with optional millimeter-to-meter or raw scaling.
5. **PostgreSQL Persistence (`src/db/schema.ts`)**
   - Stores users, bearer token sessions, projects, saved models (including `technicalDrawing` specs and reconstruction parameters), version history snapshots, model comments, and notifications.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 7, Tailwind CSS v4, Motion, Lucide React |
| **3D Engine & CAD** | Three.js (`ExtrudeGeometry`, `STLExporter`, `GLTFExporter`, `OBJExporter`, custom `3MF` OPC archive builder via `fflate`) |
| **Backend** | Node.js 22+, Express 4, `tsx`, `@google/genai` |
| **Database & ORM** | PostgreSQL (`pg`), Drizzle ORM, `drizzle-kit` |
| **Build Tooling** | Vite 8, `@vitejs/plugin-react`, `@tailwindcss/vite` |

---

## How to Build

### Prerequisites

- **Node.js** `22.x` or newer
- **PostgreSQL** `15+` instance
- **Google Gemini API Key** for 2D technical drawing parsing

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your credentials:

```bash
cp .env.example .env
```

```env
GEMINI_API_KEY="your-gemini-api-key"

# PostgreSQL connection parameters for Drizzle ORM
DB_HOST=localhost
DB_PORT=5432
DB_USER=postgres
DB_PASSWORD=your-password
DB_NAME=protomesh
DB_SSL=false

APP_URL="http://localhost:3000"
```

### 3. Push Database Schema (Optional)

The server automatically creates tables via `ensureDatabaseSchema()` on startup, or you can sync explicitly using Drizzle Kit:

```bash
npx drizzle-kit push
```

### 4. Run in Development

```bash
npm run dev
```

The Express server and Vite dev middleware start together on **`http://localhost:3000`**.

### 5. Typecheck & Production Build

```bash
npm run lint
npm run build
```

This runs `tsc --noEmit` and compiles the production frontend bundle into `dist/`.

---

## How to Deploy

ProtoMesh runs as a unified Node.js + Express full-stack service that serves `/api/*` endpoints alongside the static `dist/` SPA bundle when `NODE_ENV=production`.

### Standard Node / VM / Container Deployment

1. **Build the frontend assets** on your CI/build machine:
   ```bash
   npm ci
   npm run build
   ```
2. **Set runtime environment variables** on your host (Cloud Run, Fly.io, Railway, Render, Docker, or VPS):
   - `NODE_ENV=production`
   - `PORT=3000` *(or platform-injected port)*
   - `GEMINI_API_KEY`
   - `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSL=true` *(for managed cloud PostgreSQL)*
   - `APP_URL` *(public HTTPS origin)*
3. **Start the production server**:
   ```bash
   NODE_ENV=production npm start
   ```
   *(If your target Node runtime requires TypeScript transpilation at runtime, use `NODE_ENV=production npx tsx server.ts`.)*
4. **Verify deployment health**:
   ```bash
   curl -f http://localhost:3000/api/health
   ```
   Expected response confirms server status, PostgreSQL connectivity, and Gemini availability:
   ```json
   {
     "ok": true,
     "dbConfigured": true,
     "dbConnected": true,
     "geminiConfigured": true
   }
   ```
