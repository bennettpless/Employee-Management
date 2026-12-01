import { NextResponse } from 'next/server'
import { getServiceSupabase } from '@/lib/supabase'
import { isAdminRequest } from '@/lib/admin'
import { getIntuneManagedDevices } from '@/lib/intune'
import { listAzureUsersWithStatus, listEntraDevices } from '@/lib/azure-graph'
import { ninjaOne } from '@/lib/ninjaone'
import {
  buildReconcileReport,
  type ReconcileEmployee,
  type ReconcileEmsDevice,
  type ReconcileNinjaDevice,
} from '@/lib/reconcile'

export const maxDuration = 300

const PAGE = 1000

async function loadAll<T>(table: string, columns: string): Promise<T[]> {
  const supabase = getServiceSupabase()
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .range(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...((data || []) as T[]))
    if (!data || data.length < PAGE) break
  }
  return rows
}

/** Falls back to keys only when migration 24 (fingerprint column) hasn't been run. */
async function loadExceptions(): Promise<{
  rows: Array<{ issue_key: string; fingerprint?: string | null }>
  hasFingerprints: boolean
}> {
  try {
    const rows = await loadAll<{ issue_key: string; fingerprint: string | null }>(
      'reconcile_exceptions',
      'issue_key, fingerprint'
    )
    return { rows, hasFingerprints: true }
  } catch {
    const rows = await loadAll<{ issue_key: string }>('reconcile_exceptions', 'issue_key')
    return { rows, hasFingerprints: false }
  }
}

function reason(result: PromiseSettledResult<unknown>): string {
  if (result.status !== 'rejected') return ''
  const e = result.reason as { message?: string } | undefined
  return e?.message || String(result.reason)
}

/** Read-only drift report: EMS vs Intune, Entra, and NinjaOne. */
export async function POST() {
  try {
    if (!(await isAdminRequest())) {
      return NextResponse.json({ error: 'Admin role required' }, { status: 403 })
    }

    const [intuneRes, entraRes, entraDevicesRes, ninjaRes, devicesRes, employeesRes, exceptionsRes] = await Promise.allSettled([
      getIntuneManagedDevices(),
      listAzureUsersWithStatus(),
      listEntraDevices(),
      ninjaOne.getDevices() as Promise<ReconcileNinjaDevice[]>,
      loadAll<ReconcileEmsDevice>(
        'devices',
        'id, device_name, serial_number, asset_type, status, employee_id, is_loaner, ninja_device_id'
      ),
      loadAll<ReconcileEmployee>('employees', 'id, email, display_name, first_name, last_name, employment_status'),
      loadExceptions(),
    ])

    if (intuneRes.status === 'rejected') {
      return NextResponse.json(
        {
          error: `Could not load Intune devices: ${reason(intuneRes)}. Check that the Azure app has the DeviceManagementManagedDevices.Read.All permission.`,
        },
        { status: 502 }
      )
    }
    if (devicesRes.status === 'rejected') throw devicesRes.reason
    if (employeesRes.status === 'rejected') throw employeesRes.reason

    const warnings: string[] = []
    if (entraRes.status === 'rejected') {
      warnings.push(`Entra check skipped: ${reason(entraRes)}`)
    }
    if (entraDevicesRes.status === 'rejected') {
      warnings.push(`Entra device last-seen unavailable: ${reason(entraDevicesRes)}`)
    }
    const ninjaDevices =
      ninjaRes.status === 'fulfilled' && Array.isArray(ninjaRes.value) ? ninjaRes.value : null
    if (!ninjaDevices) {
      warnings.push(`NinjaOne check skipped: ${reason(ninjaRes) || 'unexpected response'}`)
    }
    if (exceptionsRes.status === 'rejected') {
      warnings.push(
        `Ignore list unavailable (${reason(exceptionsRes)}). Run supabase/migrations/23_reconcile_exceptions.sql.`
      )
    } else if (!exceptionsRes.value.hasFingerprints) {
      warnings.push(
        'Ignored items will not resurface when they change until supabase/migrations/24_reconcile_exception_fingerprint.sql is run.'
      )
    }

    const report = buildReconcileReport({
      intuneDevices: intuneRes.value,
      emsDevices: devicesRes.value,
      employees: employeesRes.value,
      entraUsers: entraRes.status === 'fulfilled' ? entraRes.value : null,
      ninjaDevices,
      entraDevices: entraDevicesRes.status === 'fulfilled' ? entraDevicesRes.value : null,
      exceptions: exceptionsRes.status === 'fulfilled' ? exceptionsRes.value.rows : [],
    })
    report.warnings.push(...warnings)

    return NextResponse.json(report)
  } catch (error: any) {
    console.error('Drift check failed:', error)
    return NextResponse.json({ error: error?.message || 'Drift check failed' }, { status: 500 })
  }
}
