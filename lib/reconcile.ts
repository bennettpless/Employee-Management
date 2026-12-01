/**
 * Intune drift check (Phase 29). Compares EMS device assignments against
 * Intune compliance + check-in, Entra account status, and NinjaOne.
 *
 * `buildReconcileReport` is pure so every rule is unit-testable; the API
 * route only gathers inputs. See docs/employee-management-system/29-intune-reconcile.md.
 */

import type { IntuneManagedDevice } from './intune'
import { compactDeviceName, ninjaLastSeenIso, normalizeSerial } from './ninja-inventory'

export const STALE_DAYS = 30

export type ReconcileIssueKind =
  | 'intune_assign_mismatch'
  | 'intune_stale_assigned'
  | 'intune_noncompliant_active'
  | 'intune_not_in_inventory'
  | 'intune_missing'
  | 'intune_unknown_user'
  | 'intune_offboarded_user'
  | 'employee_no_device'
  | 'employee_unused_device'
  | 'entra_disabled_with_devices'

export type ReconcileAction = 'assign' | 'return' | 'create' | 'return_all'

export type ReconcileSource = 'intune' | 'entra'

export const RECONCILE_KIND_ORDER: ReconcileIssueKind[] = [
  'intune_assign_mismatch',
  'intune_stale_assigned',
  'employee_unused_device',
  'intune_not_in_inventory',
  'entra_disabled_with_devices',
  'intune_offboarded_user',
  'intune_unknown_user',
  'intune_missing',
  'intune_noncompliant_active',
  'employee_no_device',
]

export const RECONCILE_KIND_LABELS: Record<ReconcileIssueKind, string> = {
  intune_assign_mismatch: 'Assigned to the wrong person',
  intune_stale_assigned: 'Old PC still assigned',
  intune_noncompliant_active: 'In use but not compliant',
  intune_not_in_inventory: 'Missing from inventory',
  intune_missing: 'Assigned but not in Intune',
  intune_unknown_user: 'Intune user not in EMS',
  intune_offboarded_user: 'Device still with offboarded user',
  employee_no_device: 'Employee has no compliant PC',
  employee_unused_device: 'Extra PC not used in 30+ days',
  entra_disabled_with_devices: 'Disabled account still has devices',
}

export const RECONCILE_KIND_HINTS: Record<ReconcileIssueKind, string> = {
  intune_assign_mismatch: 'Compliant in Intune under a different person than EMS shows.',
  intune_stale_assigned: `Not compliant and no Intune check-in for ${STALE_DAYS}+ days, but still assigned in EMS.`,
  intune_noncompliant_active: 'Checked in recently, so it is in use. Fix compliance in Intune; no EMS change needed.',
  intune_not_in_inventory: 'Compliant in Intune under an EMS employee, but no matching device in EMS.',
  intune_missing: `Assigned in EMS but no matching Intune device. If NinjaOne and Entra haven't seen it in ${STALE_DAYS}+ days, returning it is suggested.`,
  intune_unknown_user:
    'Compliant in Intune under an active Azure account with no EMS record. Usually a rehire or a missed onboarding: onboard them, then re-run.',
  intune_offboarded_user:
    'Compliant in Intune under a disabled Azure account. Recover the device and change its primary user in Intune.',
  employee_no_device: 'No compliant Intune device has this employee as primary user.',
  employee_unused_device: `This person has more than one PC assigned in EMS, and this one hasn't checked in to Intune for ${STALE_DAYS}+ days. Likely an old PC that should be returned.`,
  entra_disabled_with_devices: 'The Entra account is disabled but EMS still has devices assigned to this person.',
}

export const RECONCILE_ACTION_LABELS: Record<ReconcileAction, string> = {
  assign: 'Assign to Intune user',
  return: 'Return to stock',
  create: 'Add to inventory and assign',
  return_all: 'Return all their devices',
}

export type ComplianceBucket = 'compliant' | 'stale' | 'noncompliant_active'

export interface ReconcileEmsDevice {
  id: string
  device_name: string | null
  serial_number: string | null
  asset_type: string | null
  status: string | null
  employee_id: string | null
  is_loaner?: boolean | null
  ninja_device_id?: string | null
}

export interface ReconcileEmployee {
  id: string
  email: string | null
  display_name: string | null
  first_name: string | null
  last_name: string | null
  employment_status?: string | null
}

export interface ReconcileEntraUser {
  mail: string | null
  userPrincipalName: string | null
  accountEnabled: boolean
  /** Other addresses on the account (proxyAddresses without the smtp: prefix). */
  aliases?: string[]
}

export interface ReconcileEntraDevice {
  displayName: string | null
  isManaged: boolean | null
  approximateLastSignInDateTime: string | null
}

export interface ReconcileNinjaDevice {
  id: number | string
  systemName?: string | null
  dnsName?: string | null
  nodeClass?: string | null
  serialNumber?: string | null
  lastContact?: string | number | null
}

export interface ReconcileIntuneEvidence {
  id: string
  deviceName: string
  serialNumber: string | null
  manufacturer: string | null
  model: string | null
  operatingSystem: string | null
  complianceState: string | null
  lastSyncDateTime: string | null
  userPrincipalName: string | null
  userDisplayName: string | null
}

export interface ReconcileIssue {
  key: string
  /**
   * Snapshot of the facts behind the issue (who EMS and Intune say has it).
   * An ignore only holds while this matches, so a changed situation resurfaces.
   */
  fingerprint: string
  /** Was ignored, but the fingerprint changed since. */
  changedSinceIgnored?: boolean
  kind: ReconcileIssueKind
  source: ReconcileSource
  label: string
  action: ReconcileAction | null
  /** Pre-check the row's checkbox in the modal. */
  preselect: boolean
  device?: {
    id: string
    device_name: string | null
    serial_number: string | null
    asset_type: string | null
    is_loaner: boolean
    employee_id: string | null
    employee_name: string | null
  }
  /** Target employee for assign/create, or the subject of an employee issue. */
  employee?: { id: string | null; name: string; email: string | null }
  intune?: ReconcileIntuneEvidence
  ninja?: { id: string; name: string; lastSeen: string | null }
  entraDevice?: { name: string; isManaged: boolean; lastSignIn: string | null }
  /** Extra explanation shown under the evidence line. */
  note?: string
  /** Devices returned by `return_all`. */
  deviceIds?: string[]
}

export interface ReconcileReport {
  issues: ReconcileIssue[]
  ignored: ReconcileIssue[]
  counts: Partial<Record<ReconcileIssueKind, number>>
  checked: { intune: number; ems: number; entra: boolean; ninja: boolean }
  warnings: string[]
  generatedAt: string
}

export interface ReconcileInput {
  intuneDevices: IntuneManagedDevice[]
  emsDevices: ReconcileEmsDevice[]
  employees: ReconcileEmployee[]
  /** null when Entra could not be loaded; Entra checks are skipped. */
  entraUsers: ReconcileEntraUser[] | null
  /** null when NinjaOne could not be loaded; Ninja checks are skipped. */
  ninjaDevices: ReconcileNinjaDevice[] | null
  /** Entra device registrations; used only as evidence on "not in Intune" rows. */
  entraDevices?: ReconcileEntraDevice[] | null
  /** Ignore list. A null fingerprint (ignored before fingerprints existed) matches any state. */
  exceptions: Array<{ issue_key: string; fingerprint?: string | null }>
  now?: Date
  staleDays?: number
}

const PC_ASSET_TYPES = new Set(['laptop', 'desktop'])

// Placeholder serials some OEM/VM firmware reports; never use them to match.
const JUNK_SERIALS = new Set([
  'systemserialnumber',
  'tobefilledbyoem',
  'defaultstring',
  'none',
  '0123456789',
])

export function reconcileSerialKey(raw: unknown): string | null {
  const key = normalizeSerial(raw)
  if (!key) return null
  if (JUNK_SERIALS.has(key.replace(/[^a-z0-9]/g, ''))) return null
  return key
}

/** Intune also manages phones; only Windows and macOS machines map to EMS PCs. */
export function isIntunePc(device: Pick<IntuneManagedDevice, 'operatingSystem'>): boolean {
  return /windows|mac/i.test(String(device.operatingSystem ?? ''))
}

export function complianceBucket(
  device: Pick<IntuneManagedDevice, 'complianceState' | 'lastSyncDateTime'>,
  now: Date = new Date(),
  staleDays: number = STALE_DAYS
): ComplianceBucket {
  const state = String(device.complianceState ?? '').toLowerCase()
  if (state === 'compliant' || state === 'ingraceperiod') return 'compliant'
  const last = device.lastSyncDateTime ? Date.parse(device.lastSyncDateTime) : NaN
  if (!Number.isFinite(last)) return 'stale'
  const ageMs = now.getTime() - last
  return ageMs > staleDays * 24 * 60 * 60 * 1000 ? 'stale' : 'noncompliant_active'
}

/** Re-enrollment leaves duplicate Intune records; prefer compliant, then newest check-in. */
function pickBestRecord(records: IntuneManagedDevice[], now: Date, staleDays: number): IntuneManagedDevice {
  const rank = (d: IntuneManagedDevice) => {
    const b = complianceBucket(d, now, staleDays)
    return b === 'compliant' ? 2 : b === 'noncompliant_active' ? 1 : 0
  }
  const lastSync = (d: IntuneManagedDevice) => {
    const t = d.lastSyncDateTime ? Date.parse(d.lastSyncDateTime) : NaN
    return Number.isFinite(t) ? t : 0
  }
  return [...records].sort((a, b) => rank(b) - rank(a) || lastSync(b) - lastSync(a))[0]
}

function employeeName(emp: ReconcileEmployee): string {
  return (
    emp.display_name ||
    `${emp.first_name || ''} ${emp.last_name || ''}`.trim() ||
    emp.email ||
    'Unknown employee'
  )
}

function lower(s: string | null | undefined): string {
  return String(s ?? '').trim().toLowerCase()
}

function evidence(d: IntuneManagedDevice): ReconcileIntuneEvidence {
  return {
    id: d.id,
    deviceName: d.deviceName,
    serialNumber: d.serialNumber,
    manufacturer: d.manufacturer,
    model: d.model,
    operatingSystem: d.operatingSystem,
    complianceState: d.complianceState,
    lastSyncDateTime: d.lastSyncDateTime,
    userPrincipalName: d.userPrincipalName,
    userDisplayName: d.userDisplayName,
  }
}

function entraAddresses(u: ReconcileEntraUser): string[] {
  const all = [u.mail, u.userPrincipalName, ...(u.aliases || [])].map(lower).filter(Boolean)
  return Array.from(new Set(all))
}

function ageMs(iso: string | null | undefined, now: Date): number | null {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? now.getTime() - t : null
}

function intuneDeviceKey(d: IntuneManagedDevice): string {
  const serial = reconcileSerialKey(d.serialNumber)
  if (serial) return `serial:${serial}`
  const name = compactDeviceName(d.deviceName)
  return name ? `name:${name}` : `intune:${d.id}`
}

function emsDeviceKey(d: ReconcileEmsDevice): string {
  const serial = reconcileSerialKey(d.serial_number)
  return serial ? `serial:${serial}` : `device:${d.id}`
}

export function buildReconcileReport(input: ReconcileInput): ReconcileReport {
  const now = input.now ?? new Date()
  const staleDays = input.staleDays ?? STALE_DAYS
  const exceptions = new Map<string, string | null>()
  for (const ex of input.exceptions) exceptions.set(ex.issue_key, ex.fingerprint ?? null)

  const employeesById = new Map<string, ReconcileEmployee>()
  const employeesByEmail = new Map<string, ReconcileEmployee>()
  for (const emp of input.employees) {
    employeesById.set(emp.id, emp)
    if (emp.email) employeesByEmail.set(lower(emp.email), emp)
  }
  // EMS may store an alias (rkoch@bpl-enclosure.com) while Intune reports the
  // sign-in name (rkoch@bennett-pless.com). Any address on the same Entra
  // account resolves to the same employee.
  for (const u of input.entraUsers || []) {
    const addresses = entraAddresses(u)
    const emp = addresses.map((a) => employeesByEmail.get(a)).find(Boolean)
    if (!emp) continue
    for (const a of addresses) if (!employeesByEmail.has(a)) employeesByEmail.set(a, emp)
  }
  // true = enabled, false = disabled; an enabled account wins over a disabled one sharing an alias.
  const entraEnabledByAddress = new Map<string, boolean>()
  for (const u of input.entraUsers || []) {
    for (const a of entraAddresses(u)) {
      if (u.accountEnabled || !entraEnabledByAddress.has(a)) entraEnabledByAddress.set(a, u.accountEnabled)
    }
  }

  const scopedEms = input.emsDevices.filter(
    (d) => PC_ASSET_TYPES.has(String(d.asset_type ?? '')) && d.status !== 'decommissioned'
  )
  const emsBySerial = new Map<string, ReconcileEmsDevice>()
  const emsByName = new Map<string, ReconcileEmsDevice>()
  for (const d of scopedEms) {
    const serial = reconcileSerialKey(d.serial_number)
    if (serial) emsBySerial.set(serial, d)
    const name = compactDeviceName(d.device_name)
    if (name.length >= 4 && !emsByName.has(name)) emsByName.set(name, d)
  }

  const intunePcs = input.intuneDevices.filter(isIntunePc)

  // Group Intune records by the EMS device they match, or by their own key if unmatched.
  const matchedByEms = new Map<string, IntuneManagedDevice[]>()
  const unmatchedByKey = new Map<string, IntuneManagedDevice[]>()
  for (const rec of intunePcs) {
    const serial = reconcileSerialKey(rec.serialNumber)
    let ems: ReconcileEmsDevice | undefined = serial ? emsBySerial.get(serial) : undefined
    if (!ems) {
      const byName = emsByName.get(compactDeviceName(rec.deviceName))
      // Name is only a fallback when one side has no serial; two different serials never match.
      if (byName && (!serial || !reconcileSerialKey(byName.serial_number))) ems = byName
    }
    if (ems) {
      const list = matchedByEms.get(ems.id) || []
      list.push(rec)
      matchedByEms.set(ems.id, list)
    } else {
      const key = intuneDeviceKey(rec)
      const list = unmatchedByKey.get(key) || []
      list.push(rec)
      unmatchedByKey.set(key, list)
    }
  }

  const issues: ReconcileIssue[] = []
  const compliantDevicesByEmployee = new Map<string, Set<string>>()
  const noteCompliant = (rec: IntuneManagedDevice, deviceKey: string) => {
    const emp = employeesByEmail.get(lower(rec.userPrincipalName))
    if (!emp) return
    const set = compliantDevicesByEmployee.get(emp.id) || new Set<string>()
    set.add(deviceKey)
    compliantDevicesByEmployee.set(emp.id, set)
  }
  // Intune record behind each matched EMS PC, for the unused-extra-PC check.
  const intuneByEmsId = new Map<string, { best: IntuneManagedDevice; key: string; flaggedStale: boolean }>()

  const unknownUserIssue = (
    deviceKey: string,
    label: string,
    best: IntuneManagedDevice,
    d?: ReconcileEmsDevice
  ): ReconcileIssue => {
    const upn = lower(best.userPrincipalName)
    const enabled = entraEnabledByAddress.get(upn)
    const kind: ReconcileIssueKind = enabled === false ? 'intune_offboarded_user' : 'intune_unknown_user'
    const entraState = enabled === undefined ? 'none' : enabled ? 'enabled' : 'disabled'
    return {
      key: `${kind}:${deviceKey}`,
      fingerprint: `intune:${upn}|ems:${d?.employee_id || 'none'}|entra:${entraState}`,
      kind,
      source: 'intune',
      label,
      action: null,
      preselect: false,
      device: d ? deviceRef(d) : undefined,
      employee: { id: null, name: best.userDisplayName || best.userPrincipalName || upn, email: best.userPrincipalName },
      intune: evidence(best),
      note:
        enabled === undefined && input.entraUsers
          ? 'No Azure account found for this sign-in name. It may be a shared or service account.'
          : undefined,
    }
  }

  const ninjaById = new Map<string, ReconcileNinjaDevice>()
  for (const n of input.ninjaDevices || []) ninjaById.set(String(n.id), n)
  const entraDeviceByName = new Map<string, ReconcileEntraDevice>()
  for (const d of input.entraDevices || []) {
    const name = compactDeviceName(d.displayName)
    if (!name) continue
    const prev = entraDeviceByName.get(name)
    // Duplicate registrations: keep the most recent sign-in.
    if (!prev || (ageMs(d.approximateLastSignInDateTime, now) ?? Infinity) < (ageMs(prev.approximateLastSignInDateTime, now) ?? Infinity)) {
      entraDeviceByName.set(name, d)
    }
  }
  const staleMs = staleDays * 24 * 60 * 60 * 1000

  const deviceRef = (d: ReconcileEmsDevice): NonNullable<ReconcileIssue['device']> => {
    const assignee = d.employee_id ? employeesById.get(d.employee_id) : undefined
    return {
      id: d.id,
      device_name: d.device_name,
      serial_number: d.serial_number,
      asset_type: d.asset_type,
      is_loaner: Boolean(d.is_loaner),
      employee_id: d.employee_id,
      employee_name: assignee ? employeeName(assignee) : null,
    }
  }

  // EMS names are often the model ("Dell Latitude 7430"), so look the PC up in
  // NinjaOne by linked id and in Entra by hostname to show where it was last seen.
  const missingIssue = (d: ReconcileEmsDevice, key: string): ReconcileIssue => {
    const ninja = d.ninja_device_id ? ninjaById.get(String(d.ninja_device_id)) : undefined
    const hostname = ninja?.systemName || ninja?.dnsName || null
    const entra = entraDeviceByName.get(compactDeviceName(hostname || d.device_name))
    const ninjaSeen = ninja ? ninjaLastSeenIso(ninja) : null
    const entraSeen = entra?.approximateLastSignInDateTime ?? null
    const ages = [ageMs(ninjaSeen, now), ageMs(entraSeen, now)].filter((a): a is number => a !== null)
    const newest = ages.length ? Math.min(...ages) : null

    let note: string
    let action: ReconcileAction | null = null
    if (newest !== null && newest > staleMs) {
      const days = Math.floor(newest / 86400000)
      note = `Not seen by NinjaOne or Entra in ${days} days. Likely an old PC that was never returned.`
      action = 'return'
    } else if (newest !== null) {
      note = 'Online recently but not enrolled in Intune. Enroll it, or check who is using it.'
    } else if (input.ninjaDevices || input.entraDevices) {
      note = 'Not found in NinjaOne or Entra either.'
    } else {
      note = 'NinjaOne and Entra were unavailable, so last-seen could not be checked.'
    }

    return {
      key: `intune_missing:${key}`,
      fingerprint: `ems:${d.employee_id || 'none'}`,
      kind: 'intune_missing',
      source: 'intune',
      label: hostname || d.device_name || d.serial_number || 'Unnamed device',
      action,
      preselect: false,
      device: deviceRef(d),
      ninja: ninja ? { id: String(ninja.id), name: hostname || `Ninja device ${ninja.id}`, lastSeen: ninjaSeen } : undefined,
      entraDevice: entra
        ? { name: entra.displayName || '', isManaged: Boolean(entra.isManaged), lastSignIn: entraSeen }
        : undefined,
      note,
    }
  }

  for (const d of scopedEms) {
    const records = matchedByEms.get(d.id)
    const key = emsDeviceKey(d)
    if (!records || records.length === 0) {
      if (d.employee_id) issues.push(missingIssue(d, key))
      continue
    }

    const best = pickBestRecord(records, now, staleDays)
    const label = best.deviceName || d.device_name || d.serial_number || 'Unnamed device'
    const bucket = complianceBucket(best, now, staleDays)
    const upn = lower(best.userPrincipalName)
    const intuneEmp = upn ? employeesByEmail.get(upn) : undefined
    intuneByEmsId.set(d.id, { best, key, flaggedStale: bucket === 'stale' && Boolean(d.employee_id) })

    if (bucket === 'compliant') {
      noteCompliant(best, key)
      if (intuneEmp && intuneEmp.id !== d.employee_id) {
        issues.push({
          key: `intune_assign_mismatch:${key}`,
          fingerprint: `ems:${d.employee_id || 'none'}|intune:${upn}`,
          kind: 'intune_assign_mismatch',
          source: 'intune',
          label,
          action: 'assign',
          preselect: !d.is_loaner,
          device: deviceRef(d),
          employee: { id: intuneEmp.id, name: employeeName(intuneEmp), email: intuneEmp.email },
          intune: evidence(best),
        })
      } else if (upn && !intuneEmp) {
        issues.push(unknownUserIssue(key, label, best, d))
      }
    } else if (d.employee_id) {
      const stale = bucket === 'stale'
      issues.push({
        key: `${stale ? 'intune_stale_assigned' : 'intune_noncompliant_active'}:${key}`,
        fingerprint: `ems:${d.employee_id}`,
        kind: stale ? 'intune_stale_assigned' : 'intune_noncompliant_active',
        source: 'intune',
        label,
        action: stale ? 'return' : null,
        preselect: stale && !d.is_loaner,
        device: deviceRef(d),
        intune: evidence(best),
      })
    }
  }

  for (const [key, records] of Array.from(unmatchedByKey.entries())) {
    const best = pickBestRecord(records, now, staleDays)
    if (complianceBucket(best, now, staleDays) !== 'compliant') continue
    noteCompliant(best, key)
    const upn = lower(best.userPrincipalName)
    if (!upn) continue
    const emp = employeesByEmail.get(upn)
    const label = best.deviceName || best.serialNumber || 'Intune device'
    if (emp) {
      issues.push({
        key: `intune_not_in_inventory:${key}`,
        fingerprint: `intune:${upn}`,
        kind: 'intune_not_in_inventory',
        source: 'intune',
        label,
        action: 'create',
        preselect: false,
        employee: { id: emp.id, name: employeeName(emp), email: emp.email },
        intune: evidence(best),
      })
    } else {
      issues.push(unknownUserIssue(key, label, best))
    }
  }

  const emsPcsByEmployee = new Map<string, ReconcileEmsDevice[]>()
  for (const d of scopedEms) {
    if (!d.employee_id) continue
    const list = emsPcsByEmployee.get(d.employee_id) || []
    list.push(d)
    emsPcsByEmployee.set(d.employee_id, list)
  }

  for (const emp of input.employees) {
    if (!emp.email || (emp.employment_status && emp.employment_status !== 'active')) continue
    const employee = { id: emp.id, name: employeeName(emp), email: emp.email }
    if (!compliantDevicesByEmployee.get(emp.id)?.size) {
      issues.push({
        key: `employee_no_device:employee:${lower(emp.email)}`,
        fingerprint: 'none',
        kind: 'employee_no_device',
        source: 'intune',
        label: employeeName(emp),
        action: null,
        preselect: false,
        employee,
      })
    }

    // Multiple PCs assigned in EMS is normal; only an extra one that has gone unused is drift.
    const assignedPcs = emsPcsByEmployee.get(emp.id) || []
    if (assignedPcs.length < 2) continue
    for (const d of assignedPcs) {
      const info = intuneByEmsId.get(d.id)
      // No Intune record: already reported as "Assigned but not in Intune".
      if (!info || info.flaggedStale) continue
      const age = ageMs(info.best.lastSyncDateTime, now)
      if (age !== null && age <= staleMs) continue
      const days = age === null ? null : Math.floor(age / 86400000)
      issues.push({
        key: `employee_unused_device:${info.key}`,
        fingerprint: `ems:${d.employee_id}|intune:${lower(info.best.userPrincipalName)}`,
        kind: 'employee_unused_device',
        source: 'intune',
        label: info.best.deviceName || d.device_name || d.serial_number || 'Unnamed device',
        action: 'return',
        preselect: false,
        device: deviceRef(d),
        employee,
        intune: evidence(info.best),
        note: `${employeeName(emp)} has ${assignedPcs.length} PCs assigned in EMS; this one ${
          days === null ? 'has never checked in to Intune' : `last checked in to Intune ${days} days ago`
        }.`,
      })
    }
  }

  if (input.entraUsers) {
    const disabled = new Set<string>()
    for (const u of input.entraUsers) {
      if (u.accountEnabled) continue
      for (const a of entraAddresses(u)) disabled.add(a)
    }
    // An alias of a disabled account can also belong to an enabled one; never flag those.
    const enabled = new Set<string>()
    for (const u of input.entraUsers) if (u.accountEnabled) for (const a of entraAddresses(u)) enabled.add(a)
    for (const a of Array.from(enabled)) disabled.delete(a)
    const devicesByEmployee = new Map<string, ReconcileEmsDevice[]>()
    for (const d of input.emsDevices) {
      if (!d.employee_id || d.status === 'decommissioned') continue
      const list = devicesByEmployee.get(d.employee_id) || []
      list.push(d)
      devicesByEmployee.set(d.employee_id, list)
    }
    for (const emp of input.employees) {
      if (!emp.email || !disabled.has(lower(emp.email))) continue
      const devices = devicesByEmployee.get(emp.id) || []
      if (devices.length === 0) continue
      issues.push({
        key: `entra_disabled_with_devices:employee:${lower(emp.email)}`,
        fingerprint: `devices:${devices.map((d) => d.id).sort().join(',')}`,
        kind: 'entra_disabled_with_devices',
        source: 'entra',
        label: `${employeeName(emp)} (${devices.length} ${devices.length === 1 ? 'device' : 'devices'})`,
        action: 'return_all',
        preselect: true,
        employee: { id: emp.id, name: employeeName(emp), email: emp.email },
        deviceIds: devices.map((d) => d.id),
      })
    }
  }

  const active: ReconcileIssue[] = []
  const ignored: ReconcileIssue[] = []
  const seen = new Set<string>()
  for (const issue of issues) {
    if (seen.has(issue.key)) continue
    seen.add(issue.key)
    if (!exceptions.has(issue.key)) {
      active.push(issue)
      continue
    }
    const ignoredFingerprint = exceptions.get(issue.key)
    if (ignoredFingerprint === null || ignoredFingerprint === issue.fingerprint) {
      ignored.push(issue)
    } else {
      active.push({ ...issue, changedSinceIgnored: true })
    }
  }

  const order = new Map(RECONCILE_KIND_ORDER.map((k, i) => [k, i]))
  const sortIssues = (a: ReconcileIssue, b: ReconcileIssue) =>
    (order.get(a.kind) ?? 99) - (order.get(b.kind) ?? 99) || a.label.localeCompare(b.label)
  active.sort(sortIssues)
  ignored.sort(sortIssues)

  const counts: Partial<Record<ReconcileIssueKind, number>> = {}
  for (const issue of active) counts[issue.kind] = (counts[issue.kind] || 0) + 1

  return {
    issues: active,
    ignored,
    counts,
    checked: {
      intune: intunePcs.length,
      ems: scopedEms.length,
      entra: input.entraUsers !== null,
      ninja: input.ninjaDevices !== null,
    },
    warnings: [],
    generatedAt: now.toISOString(),
  }
}

/** Shape the modal posts to /api/reconcile/apply for each selected row. */
export interface ReconcileApplyAction {
  key: string
  kind: ReconcileIssueKind
  action: ReconcileAction
  deviceId?: string | null
  employeeId?: string | null
  deviceIds?: string[]
  intune?: ReconcileIntuneEvidence | null
  asset_type?: string | null
}

export interface ReconcileApplyResult {
  key: string
  ok: boolean
  error?: string
}

export function applyActionFromIssue(issue: ReconcileIssue, assetType?: string): ReconcileApplyAction | null {
  if (!issue.action) return null
  return {
    key: issue.key,
    kind: issue.kind,
    action: issue.action,
    deviceId: issue.device?.id ?? null,
    employeeId: issue.employee?.id ?? null,
    deviceIds: issue.deviceIds,
    intune: issue.intune ?? null,
    asset_type: issue.action === 'create' ? assetType || 'laptop' : null,
  }
}

export const RECONCILE_LAST_RUN_KEY = 'ems-reconcile-last-run'
