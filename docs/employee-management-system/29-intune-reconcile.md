# Phase 29: Intune Drift Check

## Status: ✅ Complete

## Overview

A **Check for Drift** button on `/devices` compares EMS device assignments against Intune, Entra, and NinjaOne, and lists anything that disagrees. The typical catch: a user got a new PC, but the old one was never removed from their EMS record.

The check is **read-only** until an admin approves specific rows. It is a separate button from **Sync Onboarding/Offboarding** because it audits rather than writes, runs on a different cadence (weekly or monthly), and adds a full Intune pull that would slow every onboarding run.

## Motivation

All PCs are now required to be compliant in Intune. That gives a strong signal:

- A **compliant** device whose primary user is someone is almost certainly assigned to that person.
- A device under someone's name that is **not compliant and hasn't checked in for 30+ days** is almost certainly no longer theirs.

"Almost certainly" is not enough to change data automatically, so every change is suggested and approved per row.

## Scope decisions

| Topic | Decision |
|-------|----------|
| Trigger | Separate **Check for Drift** button on `/devices`; manual only |
| Writes | None until "Apply selected"; each change is audited |
| Stale threshold | 30 days without an Intune check-in (`STALE_DAYS` in `lib/reconcile.ts`) |
| Device scope | EMS `laptop` / `desktop` that are not `decommissioned`; Intune Windows / macOS only (phones skipped) |
| Stock lots | Assign / create skip the stock-lot charge flow; reconciliation records existing reality, not a new purchase |
| Run history | Not stored. "Last checked" is a browser localStorage timestamp |
| Out of scope | CSV export, scheduled runs, auto-apply, reviving `/api/sync/intune` (stays 410) |

## Matching rules

- **Device:** Intune `serialNumber` vs `devices.serial_number` (normalized, ≥4 chars, OEM placeholder serials like "System Serial Number" ignored). Fall back to compact device name only when one side has no serial; two different serials never match.
- **Person:** Intune `userPrincipalName` vs `employees.email`, case-insensitive. Any address on the same Entra account (`mail`, UPN, `proxyAddresses`) resolves to the same employee, because EMS sometimes stores an alias (e.g. `rkoch@bpl-enclosure.com`) while Intune reports the sign-in name (`rkoch@bennett-pless.com`).
- **Not in Intune:** EMS names are often the model ("Dell Latitude 7430"), so the row is labeled with the NinjaOne hostname (via `ninja_device_id`) and shows Entra device registration (matched by hostname). If neither NinjaOne nor Entra has seen it in 30+ days, a return is suggested (not pre-checked). The same PC is not repeated under "In NinjaOne but not in Intune".
- **Duplicates:** re-enrolling a PC leaves an old Intune record. Records for the same device are collapsed, preferring compliant, then the newest check-in, so the stale duplicate never triggers a "return".
- **Compliance buckets:**
  - compliant: `compliant` or `inGracePeriod`
  - stale: anything else with no check-in for 30+ days (or never)
  - in use but noncompliant: anything else that checked in within 30 days

## Issue kinds

| Kind | Meaning | Action |
|------|---------|--------|
| `intune_assign_mismatch` | Compliant under X; EMS has it unassigned or on Y | Assign to X |
| `intune_stale_assigned` | Stale in Intune, still assigned in EMS | Return to stock |
| `intune_not_in_inventory` | Compliant under an EMS employee; not in EMS | Add to inventory and assign |
| `entra_disabled_with_devices` | Entra account disabled; EMS employee still has devices | Return all their devices |
| `intune_offboarded_user` | Compliant under a **disabled** Azure account with no EMS employee | Recover the device; change its Intune primary user |
| `intune_unknown_user` | Compliant under an **active** Azure account with no EMS employee (rehire or missed onboarding) | Onboard them, then re-run |
| `intune_missing` | Assigned in EMS, no Intune match | Return if offline 30+ days, else investigate |
| `intune_noncompliant_active` | Assigned and in use, failing compliance | Informational (fix in Intune) |
| `employee_no_device` | Active employee with no compliant Intune PC | Investigate |
| `employee_unused_device` | Person has 2+ PCs **assigned in EMS** and this one hasn't checked in to Intune for 30+ days (even if still marked compliant). Several PCs that are all in use are normal and not flagged; PCs under the person in Intune but not assigned to them in EMS don't count. | Return to stock |

Assign and return rows are pre-checked, except loaners. Return-all is pre-checked. Create rows are not pre-checked.

Devices that are only in NinjaOne are not flagged; they stay in the EMS tracker. NinjaOne is used only for last-seen evidence on "not in Intune" rows.

Each issue has a stable key (e.g. `intune_stale_assigned:serial:abc123`) and a **fingerprint** of the facts behind it (EMS assignee, Intune primary user, Azure account state, or the set of devices for disabled-account rows). **Ignore** stores both in `reconcile_exceptions`. On later runs the issue stays under "Show ignored" only while the fingerprint matches; if the facts change it returns to the main list with a **Changed since ignored** badge. Ignoring it again saves the new fingerprint. **Un-ignore** deletes the entry. Entries saved before migration 24 have no fingerprint and stay hidden regardless.

## Backend

| Route | Purpose |
|-------|---------|
| `POST /api/reconcile/run` | Admin only. Loads Intune, Entra, NinjaOne, EMS devices/employees, and the ignore list in parallel, then returns `buildReconcileReport(...)`. Intune failure is fatal (502); Entra / Ninja / ignore-list failures become warnings and skip those checks. |
| `POST /api/reconcile/apply` | Admin only. `{ actions: ReconcileApplyAction[] }`. Each action runs independently and returns `{ key, ok, error? }`. Audits `device.reconcile_assign` / `device.reconcile_return` / `device.reconcile_create` with `details.via = 'intune_reconcile'`. |
| `GET/POST /api/reconcile/exceptions` | Admin only. List / add ignore entries (upsert on `issue_key`). |
| `DELETE /api/reconcile/exceptions/[id]` | Admin only. Un-ignore. |

Return and return-all use `returnDevicesToStock` in `lib/offboard.ts`, the same helper offboarding uses (closes assignment + loaner checkout rows, sets `employee_id = null`, `status = 'in_stock'`). Return-all does **not** delete the employee; full offboarding stays on the Employees page.

## Frontend

- `components/devices/ReconcileModal.tsx`: summary, collapsible warnings, issues grouped by kind with a one-line hint, per-row checkbox + suggested action + evidence (EMS assignee, Intune compliance / last check-in / primary user, Ninja last contact), asset-type select on create rows, Ignore with optional reason, Show ignored with Un-ignore, and **Apply selected** with per-row success / error.
- `app/devices/page.tsx`: **Check for Drift** button with a "Last checked N days ago" label; refreshes the device list when the modal closes after changes.

## Setup

1. Run `supabase/migrations/23_reconcile_exceptions.sql` and `24_reconcile_exception_fingerprint.sql` in Supabase. Without 23 the check still runs but Ignore is unavailable; without 24 ignores never resurface on change. Both show a warning in the report.
2. The Azure app registration needs the **`DeviceManagementManagedDevices.Read.All`** application permission (admin-consented). Verify it was not removed when the old Intune sync was retired. `User.Read.All` (already used for directory sync) covers the Entra user check; `Device.Read.All` is needed for Entra device last-seen (without it the report shows a warning and skips that evidence).
3. NinjaOne uses the existing `NINJA_CLIENT_ID` / `NINJA_CLIENT_SECRET`.

## Files

| Path | Change |
|------|--------|
| `supabase/migrations/23_reconcile_exceptions.sql` | Ignore-list table |
| `lib/reconcile.ts` | Types, labels, pure `buildReconcileReport` |
| `lib/azure-graph.ts` | `listAzureUsersWithStatus()` (keeps disabled accounts) |
| `lib/offboard.ts` | Extracted `returnDevicesToStock` |
| `app/api/reconcile/run/route.ts` | Report |
| `app/api/reconcile/apply/route.ts` | Apply approved changes |
| `app/api/reconcile/exceptions/route.ts`, `[id]/route.ts` | Ignore list |
| `components/devices/ReconcileModal.tsx` | Review UI |
| `app/devices/page.tsx` | Button + modal wiring |
| `tests/lib/reconcile.test.ts` | Engine tests |
