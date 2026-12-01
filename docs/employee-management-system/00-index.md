# Feature: Employee & Network Inventory System

## Status: ✅ v2 Shipped (Equipment + Network Inventory) — live at https://app-ems-bp-prod.azurewebsites.net

## Quick Links
- [PRD](./prd.md)
- [Implementation Plan](./implementation-plan.md)

## Phases

### v1 (shipped)

| Phase | File | Status | Commit |
|-------|------|--------|--------|
| 1. Database Setup | [01-db-setup.md](./01-db-setup.md) | ✅ Complete | — |
| 2. Integration Libraries | [02-integration-libs.md](./02-integration-libs.md) | ✅ Complete | — |
| 3. API Routes | [03-api-routes.md](./03-api-routes.md) | ✅ Complete | — |
| 4. UI Components | [04-ui-components.md](./04-ui-components.md) | ✅ Complete | — |
| 5. Configuration & Deployment | [05-config-deployment.md](./05-config-deployment.md) | ✅ Complete | — |
| 6. Error Handling & Resilience | [06-error-handling.md](./06-error-handling.md) | ✅ Complete | — |
| 7. Code Cleanup & Hygiene | [07-code-cleanup.md](./07-code-cleanup.md) | ✅ Complete | — |
| 8. Testing | [08-testing.md](./08-testing.md) | ✅ Complete | — |
| 9. Authentication & Authorization | [09-auth.md](./09-auth.md) | ✅ Complete | — |
| 10. Deferred Features | [10-deferred-features.md](./10-deferred-features.md) | ✅ Closed (shipped elsewhere or dropped) | — |
| 11. IT Response Agent Integration | [11-it-response-agent.md](./11-it-response-agent.md) | ❌ Removed (see Phase 27) | — |

### v2 (Equipment + Network Inventory pivot)

| Phase | File | Status | Commit |
|-------|------|--------|--------|
| 12. Remove Software + Licenses | [12-software-licenses-removal.md](./12-software-licenses-removal.md) | ✅ Complete | 508bc0a |
| 13. Network Schema + Offices Admin | [13-network-schema.md](./13-network-schema.md) | ✅ Complete | 686bd11 |
| 14. Network Inventory (Manual + Import) | [14-network-inventory.md](./14-network-inventory.md) | ✅ Complete | 81274c1 |
| 15. Geographic Office Map | [15-network-geo-map.md](./15-network-geo-map.md) | ✅ Complete | 39eac75 |
| 16. Topology Diagrams | [16-network-topology.md](./16-network-topology.md) | ✅ Complete | 26b1f47 |
| 17. Auvik Integration (Optional) | [17-auvik-integration.md](./17-auvik-integration.md) | ❌ Removed (see Phase 22) | 13bcee3 |
| 18. Exports (CSV / PNG / PDF) | [18-network-exports.md](./18-network-exports.md) | ✅ Complete | 90fad6b |
| 19. Docs + Polish | [19-network-docs-polish.md](./19-network-docs-polish.md) | ✅ Complete | — |
| 21. Filter Hardening + Canonical Departments | [21-filter-hardening.md](./21-filter-hardening.md) | ✅ Complete | 90fad6b |
| 22. Auvik Removal | [22-auvik-removal.md](./22-auvik-removal.md) | ✅ Complete | — |
| 23. Excel Mapper + Dead Column Cleanup | [23-excel-cleanup.md](./23-excel-cleanup.md) | ✅ Complete | — |
| 24. Sync Review Modal + New Ninja Devices | [24-sync-review.md](./24-sync-review.md) | ✅ Complete | — |
| 25. Loaner flag + Ninja helpers + Network lock | [25-loaner-ninja-network.md](./25-loaner-ninja-network.md) | ✅ Complete | — |
| 26. Ninja Ticket → Device Repair History | [26-ninja-ticket-repair-history.md](./26-ninja-ticket-repair-history.md) | ⬜ Pending | — |
| 27. IT Response Agent Removal | [27-response-agent-removal.md](./27-response-agent-removal.md) | ✅ Complete | — |
| 28. Accounting stock tracker | [28-accounting-stock-tracker.md](./28-accounting-stock-tracker.md) | ✅ Complete | — |
| 29. Intune Drift Check | [29-intune-reconcile.md](./29-intune-reconcile.md) | ✅ Complete | — |

### Infrastructure (cross-cutting, not tied to a feature version)

| Phase | File | Status | Commit |
|-------|------|--------|--------|
| 20. Production Deployment | [20-production-deployment.md](./20-production-deployment.md) | ✅ Complete (Azure App Service) | 90fad6b |

## Status Legend
- ⬜ Pending
- 🟡 In Progress
- ✅ Complete
- ⏸️ Blocked
- ❌ Removed (shipped once, then ripped out — kept in the list so the timeline reads correctly)

## Current Context

The core v1 application is built and functional (Phases 1-9 are complete; Phase 10 was closed in the post-v2 triage — its items either shipped elsewhere (CI/CD → Phase 20, audit log) or were dropped (Docker, Entra ID sync, bulk employee CSV, sync-failure emails, home-page metrics); ticketing via the IT Response Agent (Phase 11) shipped and was later removed in Phase 27). **v2 is shipped** — the app pivoted away from software/license inventory and toward equipment + network mapping across the 11 offices, and runs in production on Azure App Service (tagged `v2.0.0`). Phases 12-19 (and follow-on cleanup phases 21-22) cover the removal of the unused Software/Licenses tabs and the new Network feature (geographic map, per-office topology, manual entry + CSV/XLSX import, exports). **Phases 12, 13, 14, 15, and 16 are complete**: software/license tables and UI are gone, the network schema (`offices`, `network_devices`, `network_device_connections`) ships in `03_network_schema.sql`, admins can CRUD offices at `/settings/offices` (with an optional Nominatim geocode button on the address form that progressively falls back to city-level coordinates for streets OSM doesn't have), and the full Network UI is live at `/network`: a dashboard with aggregate stats, a Leaflet-based geographic map with status-coloured pins (offices missing coords are listed in a separate "Offices missing coordinates" section below the map), and one card per office, a per-office device table with type/status filters and sort, a per-device detail page with a connections list, and a three-step CSV/XLSX import wizard at `/network/import` that validates rows server-side and shows a green/red preview before commit. **Phase 16 adds per-office React Flow topology diagrams** below the device table on `/network/offices/[id]`: nodes are auto-laid-out by device type (firewall → router → switch → AP/server/other), admins can drag nodes (positions persist to `network_devices.layout_x`/`layout_y`), drag-create edges between nodes (writes a `network_device_connections` row), right-click edges to delete, and export the whole diagram to PNG or PDF via `html-to-image` + `jsPDF`. **Phase 17 (Auvik) shipped and was subsequently removed in Phase 22**: Auvik ran once to seed the network inventory across the 11 offices, and the operator elected to maintain the inventory manually from that point on. The `lib/auvik.ts` client, `/api/network/sync/auvik` route, `auvik_*` columns, `is_manually_overridden` flag, and `vercel.json` Auvik cron are all gone; the Phase 17 doc is preserved for historical context but marked as removed. **Phase 18 (Exports)** replaces the disabled placeholder buttons with a CSV device-list export from `/network` and an Export ▾ dropdown (PNG / CSV / PDF) on `/network/offices/[id]` (which absorbs the topology's old inline export buttons). **Phase 21 (Filter Hardening)** hardcodes the `/devices` department dropdown to `Admin / BPL / Designer / Engineer / Leadership`, hardcodes locations to `<offices> + Remote`, extends the onboarding-sync title matcher to cover Leadership + Admin, and flags any pre-existing device rows with out-of-list values so an admin can clean them up manually. **Phase 24 (Sync Review)** extends Sync Onboarding/Offboarding so unmatched NinjaOne devices used to be inserted as unassigned inventory; **Phase 25** stops that auto-insert and adds a **Review Ninja devices** chooser on `/devices`. Loaner is a flag (`is_loaner`) so devices can show under both Loaner and Active/In Stock. Network inventory is hidden except for Destiny's account (Settings card + `/network`). **Phase 19 (Docs + Polish)** closed out v2: README/SETUP_GUIDE rewritten to the shipped v2 app (including removing every reference to the deleted `/sync` page — the onboarding sync button lives on `/devices`), BRD.md flagged as out of date, home-page copy verified, 19 Vitest tests added for the network import parser (`tests/lib/network-import.test.ts`), lazy-loading of Leaflet/React Flow verified, and the implementation plan brought up to date.

**Phase 20 (Production Deployment) is complete — EMS runs on Azure App Service.** The cloud-vs-self-hosted decision was resolved on 2026-08-11 when an Azure subscription with App Service permissions became available. Production is **`https://app-ems-bp-prod.azurewebsites.net`**: Web App `app-ems-bp-prod` on plan `asp-ems-prod-2` (B1 Linux, Central US, resource group `rg-net-prod-hub`), running the standalone Next.js build (`output: 'standalone'`, started with `node server.js`) on Node 22. Deploys are automated: every push to `main` runs `.github/workflows/deploy-azure.yml` (install → test → build → deploy → smoke test) using a publish-profile secret. Env vars live in the Web App's application settings with production-specific `NEXTAUTH_SECRET`; the Azure AD App Registration has the production redirect URI. The self-hosted desktop plan documented in `20-production-deployment.md` was **never executed** and is preserved there as an archived alternative. **No scheduled cron exists or is needed today** — the old nightly NinjaOne sync endpoint was retired (410 Gone) when the devices table became a SharePoint-imported asset inventory; all remaining syncs are manual and human-triggered — onboarding/offboarding via the button on `/devices` (with review modal), device-inventory import via `POST /api/devices/import-inventory` (API-only). **Phase 26 (pending)** would add an hourly Ninja ticket poll into device repair history; that is the first planned cron since the bulk Ninja sync was retired.

**Phase 28 (Accounting stock tracker) is complete.** `/stock` is the purchase-lot ledger; `/stock/reports` is the office allocation view (month, month-to-month, or yearly) with CSV for the period on screen. Settings → Access manages Admin vs Accounting emails. Apply `supabase/migrations/15_asset_stock_tracker.sql` on production.

**Phase 29 (Intune Drift Check) is complete.** A **Check for Drift** button on `/devices` compares EMS assignments against Intune compliance + last check-in, disabled Entra accounts, and NinjaOne, and lets an admin approve fixes per row (audited) or ignore known exceptions. Apply `supabase/migrations/23_reconcile_exceptions.sql` and confirm the Azure app has `DeviceManagementManagedDevices.Read.All`.

**Phase 26 (Ninja Ticket → Device Repair History) is parked.** Design is in [26-ninja-ticket-repair-history.md](./26-ninja-ticket-repair-history.md): poll NinjaOne tickets, keep hardware-keyword matches attached to a known `ninja_device_id`, and upsert them into `device_history`. Do not start until higher-priority work is done.

**Phase 27 (IT Response Agent Removal) is complete.** The `/response-agent` iframe, home-page badge, nav item, and `IT_RESPONSE_AGENT_*` env vars are gone. Phase 26 does not depend on the agent.

**v2 architectural decisions:**
- **Software + Licenses tabs are fully removed** (pages, APIs, nav links, dashboard cards, employee-detail Licenses tab, Excel mapper license fields, and DB tables `software`, `device_software`, `licenses`, `license_assignments`).
- **Network inventory is manual-entry + CSV/XLSX import** — Auvik shipped as the optional sync (Phase 17), ran once to seed the inventory, and was removed in Phase 22 along with its env vars, cron, and `is_manually_overridden` flag.
- **No credentials stored in app or DB** — LastPass remains the source of truth; each device has an optional free-text `credentials_vault_ref` field for human-readable lookup only.
- **Map = Leaflet (geo) + React Flow (topology)**, with PNG/PDF export of topology diagrams.
- **Office data** is admin-managed via `/settings/offices` (operator provides the 11 offices once).

**Phase 11 IT Response Agent embed was removed in Phase 27.** See [27-response-agent-removal.md](./27-response-agent-removal.md).

**Phase 9 auth completed:**
- NextAuth.js v4 with Azure AD (Entra ID) provider
- JWT-based sessions with 7-day expiry, domain-restricted to `@bennett-pless.com` and `@bpl-enclosure.com`
- All routes protected via `middleware.ts`; unauthenticated users redirect to `/login`
- Shared navigation header (`AppHeader`) added across all pages with user info and sign-out
- Admin/user role mapping based on hardcoded admin email list
- Sync cron routes (`/api/sync/ninjaone`, `/api/sync/intune`) excluded from user auth (use `SYNC_CRON_SECRET`)
- `NEXTAUTH_SECRET` added as required env var; `NEXTAUTH_URL` as optional

**Phase 8 testing completed:**
- Vitest framework with jsdom, React Testing Library, and user-event
- 70 tests across 5 files: excel-mapper (31), env validation (5), API routes (11), EmployeeCard (14), EmployeeFilters (9)
- `npm test` / `npm run test:watch` / `npm run test:coverage` scripts added

**Excel integration has been fully disconnected.** Employee data is now entered directly into the application. NinjaOne sync continues independently on a daily cron with a manual trigger option. A DevicePicker component allows users to assign devices from NinjaOne during onboarding or type a name manually.

**Phase 7 cleanup completed:**
- Sync route auth bypass fixed (SYNC_CRON_SECRET always required)
- N+1 queries replaced with batch queries (employees list + employee detail)
- Search input sanitized in employee and device filters
- All debug console.log and PII logging removed from API routes
- Unused dependencies removed (zustand, exceljs, auth-helpers — 92 packages)
- Dead code removed from lib/ files (unused Azure Graph, NinjaOne, SharePoint functions)
- Supabase client cached as singleton; NinjaOne uses lazy init

## Architectural Decisions Made

### v1
- **Direct data entry** for employees via the application UI (Excel disconnected)
- **NinjaOne** as the source of truth for device hardware details (software inventory pull retired with the Software tab in v2)
- **DevicePicker** component for assigning NinjaOne-synced devices or manual entry
- **API Route Handlers** over Server Actions (Phase 3)
- **Local React state + useEffect** for data fetching, not TanStack Query or Zustand (Phase 4)
- **Service role Supabase client** for all API mutations, bypassing RLS (Phase 2)
- **Azure AD SSO** via NextAuth.js for app-wide authentication, domain-restricted to `bennett-pless.com` / `bpl-enclosure.com` (Phase 9)
- **Scheduled NinjaOne sync retired** — originally a daily Vercel cron (Phase 5); the bulk NinjaOne/Intune device syncs were retired in v2 (endpoints return 410 Gone) in favor of the SharePoint Device Inventory import + reviewed onboarding sync, both manual. Production (Phase 20, Azure App Service) therefore runs **no cron**.
- **IT Response Agent embed removed** (Phase 27) — Phase 11 iframe at `/response-agent` is gone; hardware-ticket history is Phase 26 (NinjaOne API, pending).

### v2
- **Drop, don't deprecate** — both the Software and Licenses features are deleted in a single removal phase (Phase 12) including their DB tables, since neither is used today.
- **Auvik removed in Phase 22** — Auvik shipped as the optional primary sync in Phase 17, ran once to seed the network inventory, and was then ripped out. The Network feature is now manual-entry + CSV/XLSX import only. See [22-auvik-removal.md](./22-auvik-removal.md).
- **No secrets in app/DB** — credentials live in LastPass; the app stores only an optional human-readable vault reference (Phase 13/14).
- **Two visualization libraries** — Leaflet for the geographic office map (Phase 15), React Flow for per-office topology diagrams (Phase 16). PNG/PDF export via `html-to-image` + `jsPDF`.
- **ExcelJS re-added** for inventory exports/imports (it was removed in Phase 7 cleanup; we need it again for Phase 14 import and Phase 18 export).

## Blockers / Open Questions

### v1
- [x] Should sync routes require auth even for browser-triggered syncs? → **Yes**, auth is now always required (Phase 7)
- [x] Should unused npm dependencies (zustand, auth-helpers, exceljs) be removed now or kept for future? → **Removed** (Phase 7) — note: exceljs is being re-added in v2 Phase 14
- [x] Should a global navigation bar be added across all pages? → **Yes**, added as part of Phase 9 (auth header/nav)
- [x] Is the tickets table needed or should it be removed from schema? → **Retained unused** — Phase 10 closed it as “handled by the IT Response Agent”; the agent embed was removed in Phase 27. Device issue history (Phase 26, pending) writes `device_history`, not `tickets`.
- [x] Should filter dropdowns (department, office, branch) be dynamic from data or keep hard-coded? → **Hard-coded canonical lists** (Phase 21) — departments are fixed; locations = offices + Remote; out-of-list rows are flagged.
- [x] Should `excel_data` and related database columns be dropped in a future migration? → **Yes** (Phase 23) — dropped unused Excel-era columns; kept `username` + `extension` because onboarding sync still writes them.

### v2
- [x] Auvik device-type mapping — which Auvik `deviceType` values should map to each of our 6 categories? → **Moot** (Phase 22) — Auvik integration removed after the one-time import.
- [x] Topology source-of-truth conflict — when a manual edge contradicts an Auvik-discovered link on the same two devices, which wins? → **Moot** (Phase 22) — manual is now the only source.
- [x] Auvik cron frequency — daily 04:00 UTC matches NinjaOne; do we need more frequent sync? → **Moot** (Phase 22) — cron removed.
- [x] Office geocoding — OK to use OpenStreetMap Nominatim (free, attribution required), or stick with manual lat/lng entry? → **Nominatim** (see `/api/network/geocode`).
- [x] NinjaOne software pull — with the Software tab gone, should NinjaOne sync still pull software data (it currently does) or skip it for performance? → **Skipped** (Phase 12) — `getDeviceSoftware()` and the `software`/`device_software` writes were removed from the NinjaOne sync, since the underlying tables are dropped in `02_drop_software_and_licenses.sql`.
