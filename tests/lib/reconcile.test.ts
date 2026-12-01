import { describe, it, expect } from 'vitest'
import type { IntuneManagedDevice } from '@/lib/intune'
import {
  applyActionFromIssue,
  buildReconcileReport,
  complianceBucket,
  type ReconcileEmployee,
  type ReconcileEmsDevice,
  type ReconcileInput,
  type ReconcileIssueKind,
} from '@/lib/reconcile'

const NOW = new Date('2026-11-19T12:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString()

function intune(over: Partial<IntuneManagedDevice> = {}): IntuneManagedDevice {
  return {
    id: over.id ?? 'i1',
    azureADDeviceId: null,
    deviceName: 'BPL-PC1',
    serialNumber: 'SER1234',
    manufacturer: 'Dell',
    model: 'Latitude',
    operatingSystem: 'Windows',
    osVersion: null,
    lastSyncDateTime: daysAgo(1),
    userPrincipalName: 'alice@example.com',
    userDisplayName: 'Alice',
    managedDeviceOwnerType: null,
    enrolledDateTime: null,
    complianceState: 'compliant',
    managementAgent: null,
    deviceRegistrationState: null,
    ...over,
  }
}

function ems(over: Partial<ReconcileEmsDevice> = {}): ReconcileEmsDevice {
  return {
    id: 'd1',
    device_name: 'BPL-PC1',
    serial_number: 'SER1234',
    asset_type: 'laptop',
    status: 'active',
    employee_id: 'alice',
    is_loaner: false,
    ...over,
  }
}

const alice: ReconcileEmployee = { id: 'alice', email: 'alice@example.com', display_name: 'Alice', first_name: null, last_name: null }
const bob: ReconcileEmployee = { id: 'bob', email: 'Bob@example.com', display_name: 'Bob', first_name: null, last_name: null }

function run(over: Partial<ReconcileInput>) {
  return buildReconcileReport({
    intuneDevices: [],
    emsDevices: [],
    employees: [],
    entraUsers: null,
    ninjaDevices: null,
    exceptions: [],
    now: NOW,
    ...over,
  })
}

const kinds = (r: ReturnType<typeof run>) => r.issues.map((i) => i.kind)
const ofKind = (r: ReturnType<typeof run>, kind: ReconcileIssueKind) => r.issues.filter((i) => i.kind === kind)

describe('complianceBucket', () => {
  it('treats grace period as compliant', () => {
    expect(complianceBucket({ complianceState: 'inGracePeriod', lastSyncDateTime: daysAgo(90) }, NOW)).toBe('compliant')
  })

  it('splits noncompliant on the 30-day check-in boundary', () => {
    expect(complianceBucket({ complianceState: 'noncompliant', lastSyncDateTime: daysAgo(29) }, NOW)).toBe('noncompliant_active')
    expect(complianceBucket({ complianceState: 'noncompliant', lastSyncDateTime: daysAgo(31) }, NOW)).toBe('stale')
  })

  it('treats a missing check-in as stale', () => {
    expect(complianceBucket({ complianceState: 'unknown', lastSyncDateTime: null }, NOW)).toBe('stale')
  })
})

describe('buildReconcileReport', () => {
  it('reports nothing when EMS and Intune agree', () => {
    const r = run({ intuneDevices: [intune()], emsDevices: [ems()], employees: [alice] })
    expect(r.issues).toEqual([])
  })

  it('flags a compliant device assigned to someone else and suggests the Intune user', () => {
    const r = run({
      intuneDevices: [intune({ userPrincipalName: 'BOB@example.com' })],
      emsDevices: [ems({ employee_id: 'alice' })],
      employees: [alice, bob],
    })
    const [issue] = ofKind(r, 'intune_assign_mismatch')
    expect(issue.action).toBe('assign')
    expect(issue.employee?.id).toBe('bob')
    expect(issue.preselect).toBe(true)
    expect(issue.key).toBe('intune_assign_mismatch:serial:ser1234')
  })

  it('flags a compliant unassigned device for assignment', () => {
    const r = run({ intuneDevices: [intune()], emsDevices: [ems({ employee_id: null })], employees: [alice] })
    expect(kinds(r)).toEqual(['intune_assign_mismatch'])
  })

  it('does not preselect loaners', () => {
    const r = run({
      intuneDevices: [intune({ userPrincipalName: 'bob@example.com' })],
      emsDevices: [ems({ is_loaner: true })],
      employees: [alice, bob],
    })
    expect(ofKind(r, 'intune_assign_mismatch')[0].preselect).toBe(false)
  })

  it('suggests returning a stale noncompliant device that is still assigned', () => {
    const r = run({
      intuneDevices: [intune({ complianceState: 'noncompliant', lastSyncDateTime: daysAgo(45) })],
      emsDevices: [ems()],
      employees: [alice],
    })
    const [issue] = ofKind(r, 'intune_stale_assigned')
    expect(issue.action).toBe('return')
    expect(issue.preselect).toBe(true)
  })

  it('only informs when a noncompliant device checked in recently', () => {
    const r = run({
      intuneDevices: [intune({ complianceState: 'noncompliant', lastSyncDateTime: daysAgo(2) })],
      emsDevices: [ems()],
      employees: [alice],
    })
    const [issue] = ofKind(r, 'intune_noncompliant_active')
    expect(issue.action).toBeNull()
    expect(ofKind(r, 'intune_stale_assigned')).toEqual([])
  })

  it('prefers the compliant record when a re-enrolled device has a stale duplicate', () => {
    const r = run({
      intuneDevices: [
        intune({ id: 'old', complianceState: 'noncompliant', lastSyncDateTime: daysAgo(120) }),
        intune({ id: 'new' }),
      ],
      emsDevices: [ems()],
      employees: [alice],
    })
    expect(r.issues).toEqual([])
  })

  it('suggests adding a compliant device that is missing from inventory', () => {
    const r = run({ intuneDevices: [intune()], employees: [alice] })
    const [issue] = ofKind(r, 'intune_not_in_inventory')
    expect(issue.action).toBe('create')
    expect(issue.employee?.id).toBe('alice')
    expect(applyActionFromIssue(issue)?.asset_type).toBe('laptop')
  })

  it('flags an assigned PC that is not in Intune, but ignores monitors and decommissioned devices', () => {
    const r = run({
      emsDevices: [
        ems(),
        ems({ id: 'm1', asset_type: 'monitor', serial_number: 'MON1234', device_name: 'MON' }),
        ems({ id: 'x1', status: 'decommissioned', serial_number: 'OLD1234', device_name: 'OLD' }),
      ],
      employees: [],
    })
    expect(kinds(r)).toEqual(['intune_missing'])
  })

  it('flags a compliant device whose Intune user has no EMS record', () => {
    const r = run({ intuneDevices: [intune({ userPrincipalName: 'gone@example.com' })], emsDevices: [ems()], employees: [] })
    expect(kinds(r)).toEqual(['intune_unknown_user'])
  })

  describe('multiple PCs', () => {
    const pcA = intune({ id: 'a', serialNumber: 'AAA1111', deviceName: 'PC-A' })
    const emsA = ems({ id: 'da', serial_number: 'AAA1111', device_name: 'PC-A' })
    const emsB = ems({ id: 'db', serial_number: 'BBB2222', device_name: 'PC-B' })

    it('does not flag several PCs that are all in use, but flags an employee with none', () => {
      const r = run({
        intuneDevices: [pcA, intune({ id: 'b', serialNumber: 'BBB2222', deviceName: 'PC-B' })],
        emsDevices: [emsA, emsB],
        employees: [alice, bob],
      })
      expect(kinds(r)).toEqual(['employee_no_device'])
      expect(ofKind(r, 'employee_no_device')[0].employee?.id).toBe('bob')
    })

    it('flags an extra PC that is still compliant but has not checked in for 30+ days', () => {
      const r = run({
        intuneDevices: [pcA, intune({ id: 'b', serialNumber: 'BBB2222', deviceName: 'PC-B', lastSyncDateTime: daysAgo(45) })],
        emsDevices: [emsA, emsB],
        employees: [alice],
      })
      const [issue] = ofKind(r, 'employee_unused_device')
      expect(issue.label).toBe('PC-B')
      expect(issue.action).toBe('return')
      expect(issue.preselect).toBe(false)
      expect(issue.note).toMatch(/45 days ago/)
    })

    it('does not repeat a PC already flagged as an old PC still assigned', () => {
      const r = run({
        intuneDevices: [
          pcA,
          intune({ id: 'b', serialNumber: 'BBB2222', deviceName: 'PC-B', complianceState: 'noncompliant', lastSyncDateTime: daysAgo(45) }),
        ],
        emsDevices: [emsA, emsB],
        employees: [alice],
      })
      expect(kinds(r)).toEqual(['intune_stale_assigned'])
    })

    it('only counts PCs assigned in EMS, not every PC under the person in Intune', () => {
      const r = run({
        intuneDevices: [pcA, intune({ id: 'b', serialNumber: 'BBB2222', deviceName: 'PC-B', lastSyncDateTime: daysAgo(45) })],
        emsDevices: [emsA, ems({ id: 'db', serial_number: 'BBB2222', device_name: 'PC-B', employee_id: null })],
        employees: [alice],
      })
      expect(ofKind(r, 'employee_unused_device')).toEqual([])
    })

    it('ignores a single unused PC (that is covered by the other checks)', () => {
      const r = run({
        intuneDevices: [intune({ lastSyncDateTime: daysAgo(45) })],
        emsDevices: [ems()],
        employees: [alice],
      })
      expect(ofKind(r, 'employee_unused_device')).toEqual([])
    })
  })

  it('skips phones from Intune', () => {
    const r = run({ intuneDevices: [intune({ operatingSystem: 'iOS' })], employees: [] })
    expect(r.issues).toEqual([])
    expect(r.checked.intune).toBe(0)
  })

  describe('matching', () => {
    it('falls back to device name when EMS has no serial', () => {
      const r = run({ intuneDevices: [intune()], emsDevices: [ems({ serial_number: null })], employees: [alice] })
      expect(r.issues).toEqual([])
    })

    it('does not name-match when both sides have different serials', () => {
      const r = run({
        intuneDevices: [intune({ serialNumber: 'OTHER999' })],
        emsDevices: [ems()],
        employees: [alice],
      })
      expect(kinds(r).sort()).toEqual(['intune_missing', 'intune_not_in_inventory'])
    })

    it('ignores placeholder serials', () => {
      const r = run({
        intuneDevices: [intune({ serialNumber: 'System Serial Number', deviceName: 'PC-Z' })],
        emsDevices: [ems({ serial_number: 'System Serial Number', device_name: 'PC-Y' })],
        employees: [alice],
      })
      expect(ofKind(r, 'intune_not_in_inventory')).toHaveLength(1)
      expect(ofKind(r, 'intune_missing')).toHaveLength(1)
    })
  })

  describe('email aliases', () => {
    const koch: ReconcileEmployee = { id: 'koch', email: 'rkoch@bpl-enclosure.com', display_name: 'Rebecah Koch', first_name: null, last_name: null }
    const kochEntra = {
      mail: 'rkoch@bennett-pless.com',
      userPrincipalName: 'rkoch@bennett-pless.com',
      accountEnabled: true,
      aliases: ['rkoch@bpl-enclosure.com', 'rkoch@dpless.onmicrosoft.com'],
    }

    it('matches an Intune sign-in name to an EMS email that is only an alias', () => {
      const r = run({
        intuneDevices: [intune({ userPrincipalName: 'rkoch@bennett-pless.com' })],
        emsDevices: [ems({ employee_id: 'koch' })],
        employees: [koch],
        entraUsers: [kochEntra],
      })
      expect(r.issues).toEqual([])
    })

    it('still flags the user as unknown without Entra alias data', () => {
      const r = run({
        intuneDevices: [intune({ userPrincipalName: 'rkoch@bennett-pless.com' })],
        emsDevices: [ems({ employee_id: 'koch' })],
        employees: [koch],
      })
      expect(kinds(r)).toContain('intune_unknown_user')
    })

    it('does not flag a disabled account when its alias belongs to an enabled one', () => {
      const r = run({
        emsDevices: [ems({ employee_id: 'koch' })],
        employees: [koch],
        entraUsers: [kochEntra, { mail: null, userPrincipalName: 'old@x.com', accountEnabled: false, aliases: ['rkoch@bpl-enclosure.com'] }],
      })
      expect(ofKind(r, 'entra_disabled_with_devices')).toEqual([])
    })
  })

  describe('assigned but not in Intune', () => {
    const secondsAgo = (days: number) => String(Math.floor((NOW.getTime() - days * 86400000) / 1000))
    const laptop = ems({ device_name: 'Dell Latitude 7430', serial_number: '1P2L314', ninja_device_id: '466' })

    it('uses the Ninja hostname and suggests a return when it has been offline 30+ days', () => {
      const r = run({
        emsDevices: [laptop],
        ninjaDevices: [{ id: 466, systemName: 'BPL-AFNI0MH', nodeClass: 'WINDOWS_WORKSTATION', lastContact: secondsAgo(150) }],
        entraDevices: [{ displayName: 'BPL-AFNI0MH', isManaged: false, approximateLastSignInDateTime: daysAgo(157) }],
      })
      const [issue] = ofKind(r, 'intune_missing')
      expect(issue.label).toBe('BPL-AFNI0MH')
      expect(issue.action).toBe('return')
      expect(issue.preselect).toBe(false)
      expect(issue.entraDevice?.isManaged).toBe(false)
      expect(issue.note).toMatch(/150 days/)
    })

    it('does not suggest a return when the PC was online recently', () => {
      const r = run({
        emsDevices: [laptop],
        ninjaDevices: [{ id: 466, systemName: 'BPL-AFNI0MH', nodeClass: 'WINDOWS_WORKSTATION', lastContact: secondsAgo(2) }],
      })
      const [issue] = ofKind(r, 'intune_missing')
      expect(issue.action).toBeNull()
      expect(issue.note).toMatch(/Online recently/)
    })
  })

  describe('ignore list', () => {
    const calebPc = {
      intuneDevices: [intune({ userPrincipalName: 'bob@example.com' })],
      employees: [alice, bob],
    }

    it('moves an ignored issue out of the active list', () => {
      const first = run({ ...calebPc, emsDevices: [ems({ employee_id: null })] })
      const [issue] = ofKind(first, 'intune_assign_mismatch')
      const r = run({
        ...calebPc,
        emsDevices: [ems({ employee_id: null })],
        exceptions: [{ issue_key: issue.key, fingerprint: issue.fingerprint }],
      })
      expect(ofKind(r, 'intune_assign_mismatch')).toEqual([])
      expect(r.ignored.map((i) => i.kind)).toContain('intune_assign_mismatch')
      expect(r.counts.intune_assign_mismatch).toBeUndefined()
    })

    it('brings an ignored issue back when the EMS assignment changes', () => {
      const first = run({ ...calebPc, emsDevices: [ems({ employee_id: null })] })
      const [issue] = ofKind(first, 'intune_assign_mismatch')
      // Later the device is assigned to Alice in EMS while Intune still says Bob.
      const r = run({
        ...calebPc,
        emsDevices: [ems({ employee_id: 'alice' })],
        exceptions: [{ issue_key: issue.key, fingerprint: issue.fingerprint }],
      })
      const [back] = ofKind(r, 'intune_assign_mismatch')
      expect(back.changedSinceIgnored).toBe(true)
      expect(r.ignored.filter((i) => i.kind === 'intune_assign_mismatch')).toEqual([])
    })

    it('brings it back when the Intune primary user changes', () => {
      const first = run({ ...calebPc, emsDevices: [ems({ employee_id: null })] })
      const [issue] = ofKind(first, 'intune_assign_mismatch')
      const r = run({
        intuneDevices: [intune({ userPrincipalName: 'alice@example.com' })],
        employees: [alice, bob],
        emsDevices: [ems({ employee_id: null })],
        exceptions: [{ issue_key: issue.key, fingerprint: issue.fingerprint }],
      })
      expect(ofKind(r, 'intune_assign_mismatch')[0].changedSinceIgnored).toBe(true)
    })

    it('keeps old ignores without a fingerprint hidden', () => {
      const r = run({ emsDevices: [ems()], exceptions: [{ issue_key: 'intune_missing:serial:ser1234', fingerprint: null }] })
      expect(r.issues).toEqual([])
      expect(r.ignored.map((i) => i.kind)).toEqual(['intune_missing'])
    })

    it('resurfaces an ignored unused PC when its Intune primary user changes', () => {
      const pcA = intune({ id: 'a', serialNumber: 'AAA1111', deviceName: 'PC-A' })
      const emsDevices = [
        ems({ id: 'da', serial_number: 'AAA1111', device_name: 'PC-A' }),
        ems({ id: 'db', serial_number: 'BBB2222', device_name: 'PC-B' }),
      ]
      const first = run({
        intuneDevices: [pcA, intune({ id: 'b', serialNumber: 'BBB2222', deviceName: 'PC-B', lastSyncDateTime: daysAgo(60) })],
        emsDevices,
        employees: [alice, bob],
      })
      const [issue] = ofKind(first, 'employee_unused_device')
      const r = run({
        intuneDevices: [
          pcA,
          intune({ id: 'b', serialNumber: 'BBB2222', deviceName: 'PC-B', lastSyncDateTime: daysAgo(60), userPrincipalName: 'bob@example.com' }),
        ],
        emsDevices,
        employees: [alice, bob],
        exceptions: [{ issue_key: issue.key, fingerprint: issue.fingerprint }],
      })
      expect(ofKind(r, 'employee_unused_device')[0].changedSinceIgnored).toBe(true)
    })
  })

  describe('Intune user not in EMS', () => {
    it('labels an active Azure account as unknown (rehire / missed onboarding)', () => {
      const r = run({
        intuneDevices: [intune({ userPrincipalName: 'tjacobs@example.com' })],
        entraUsers: [{ mail: 'tjacobs@example.com', userPrincipalName: 'tjacobs@example.com', accountEnabled: true }],
      })
      expect(kinds(r)).toEqual(['intune_unknown_user'])
    })

    it('labels a disabled Azure account as an offboarded user', () => {
      const r = run({
        intuneDevices: [intune({ userPrincipalName: 'mgraesser@example.com' })],
        entraUsers: [{ mail: 'mgraesser@example.com', userPrincipalName: 'mgraesser@example.com', accountEnabled: false }],
      })
      expect(kinds(r)).toEqual(['intune_offboarded_user'])
    })
  })

  describe('Entra', () => {
    it('flags a disabled account that still has devices, including monitors', () => {
      const r = run({
        intuneDevices: [intune()],
        emsDevices: [ems(), ems({ id: 'm1', asset_type: 'monitor', serial_number: 'MON1234', device_name: 'MON' })],
        employees: [alice],
        entraUsers: [{ mail: 'Alice@example.com', userPrincipalName: 'alice@example.com', accountEnabled: false }],
      })
      const [issue] = ofKind(r, 'entra_disabled_with_devices')
      expect(issue.action).toBe('return_all')
      expect(issue.deviceIds?.sort()).toEqual(['d1', 'm1'])
    })

    it('skips Entra checks when Entra was unavailable', () => {
      const r = run({ emsDevices: [ems()], employees: [alice], entraUsers: null })
      expect(ofKind(r, 'entra_disabled_with_devices')).toEqual([])
      expect(r.checked.entra).toBe(false)
    })
  })

  it('does not flag devices that are only in NinjaOne', () => {
    const recent = String(Math.floor((NOW.getTime() - 2 * 86400000) / 1000))
    const r = run({
      ninjaDevices: [{ id: 2, systemName: 'BPL-PC9', nodeClass: 'WINDOWS_WORKSTATION', lastContact: recent }],
    })
    expect(r.issues).toEqual([])
  })
})
