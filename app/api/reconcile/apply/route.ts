import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase } from '@/lib/supabase'
import { isAdminRequest } from '@/lib/admin'
import { currentActor, logAudit } from '@/lib/audit'
import {
  closeCurrentAssignments,
  DEVICE_ASSET_TYPES,
  departmentForEmployee,
  insertAssignmentHistory,
} from '@/lib/devices'
import { closeOpenLoanerCheckouts } from '@/lib/loaner-checkout'
import { returnDevicesToStock } from '@/lib/offboard'
import { reconcileSerialKey, type ReconcileApplyAction, type ReconcileApplyResult } from '@/lib/reconcile'
import type { AssetType } from '@/lib/types'

type Supabase = ReturnType<typeof getServiceSupabase>

interface EmployeeRow {
  id: string
  email: string | null
  display_name: string | null
  first_name: string | null
  last_name: string | null
  job_title: string | null
}

async function loadEmployee(supabase: Supabase, id: string | null | undefined): Promise<EmployeeRow> {
  if (!id) throw new Error('No employee to assign to')
  const { data, error } = await supabase
    .from('employees')
    .select('id, email, display_name, first_name, last_name, job_title')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Employee no longer exists')
  return data as EmployeeRow
}

function nameOf(emp: EmployeeRow): string {
  return emp.display_name || `${emp.first_name || ''} ${emp.last_name || ''}`.trim() || emp.email || 'Unknown'
}

async function assignDevice(supabase: Supabase, deviceId: string, emp: EmployeeRow) {
  const now = new Date().toISOString()
  await closeCurrentAssignments(supabase, deviceId, now)
  await closeOpenLoanerCheckouts(supabase, deviceId, now)
  const { error } = await supabase
    .from('devices')
    .update({
      employee_id: emp.id,
      status: 'active',
      department: departmentForEmployee(emp.email, emp.job_title),
      loaner_due_date: null,
      loaner_checked_out_at: null,
    })
    .eq('id', deviceId)
  if (error) throw error
  await insertAssignmentHistory(supabase, {
    deviceId,
    employeeId: emp.id,
    assignmentDate: now,
    snapshot: { name: nameOf(emp), email: emp.email },
  })
}

async function applyOne(supabase: Supabase, actor: string, a: ReconcileApplyAction): Promise<void> {
  const auditBase = { via: 'intune_reconcile', issue_kind: a.kind, issue_key: a.key }

  if (a.action === 'assign') {
    if (!a.deviceId) throw new Error('Missing device')
    const emp = await loadEmployee(supabase, a.employeeId)
    const { data: device, error } = await supabase
      .from('devices')
      .select('id, device_name, serial_number, asset_tag, employee_id')
      .eq('id', a.deviceId)
      .maybeSingle()
    if (error) throw error
    if (!device) throw new Error('Device no longer exists')
    await assignDevice(supabase, device.id, emp)
    await logAudit({
      actor,
      action: 'device.reconcile_assign',
      entity_type: 'device',
      entity_id: device.id,
      entity_label: device.device_name || device.asset_tag || device.serial_number,
      details: { ...auditBase, from_employee_id: device.employee_id, assigned_to: nameOf(emp) },
    })
    return
  }

  if (a.action === 'return' || a.action === 'return_all') {
    const ids = a.action === 'return' ? (a.deviceId ? [a.deviceId] : []) : a.deviceIds || []
    if (ids.length === 0) throw new Error('No devices to return')
    const { data: devices, error } = await supabase
      .from('devices')
      .select('id, device_name, serial_number, asset_tag, employee_id')
      .in('id', ids)
    if (error) throw error
    const existing = devices || []
    await returnDevicesToStock(
      supabase,
      existing.map((d: { id: string }) => d.id)
    )
    for (const d of existing) {
      await logAudit({
        actor,
        action: 'device.reconcile_return',
        entity_type: 'device',
        entity_id: d.id,
        entity_label: d.device_name || d.asset_tag || d.serial_number,
        details: { ...auditBase, from_employee_id: d.employee_id },
      })
    }
    return
  }

  if (a.action === 'create') {
    const intune = a.intune
    if (!intune) throw new Error('Missing Intune device details')
    const emp = await loadEmployee(supabase, a.employeeId)
    const assetType = DEVICE_ASSET_TYPES.includes(a.asset_type as AssetType) ? a.asset_type : 'laptop'

    const serialKey = reconcileSerialKey(intune.serialNumber)
    if (serialKey) {
      const { data: dupes, error: dupeError } = await supabase
        .from('devices')
        .select('id')
        .ilike('serial_number', intune.serialNumber!.trim())
        .limit(1)
      if (dupeError) throw dupeError
      if (dupes && dupes.length > 0) throw new Error('A device with this serial number already exists')
    }

    const now = new Date().toISOString()
    const { data: created, error } = await supabase
      .from('devices')
      .insert({
        device_name: intune.deviceName || intune.serialNumber || 'Intune device',
        serial_number: intune.serialNumber || null,
        manufacturer: intune.manufacturer || null,
        model: intune.model || null,
        os_name: intune.operatingSystem || null,
        asset_type: assetType,
        status: 'active',
        employee_id: emp.id,
        department: departmentForEmployee(emp.email, emp.job_title),
        notes: 'Added from Intune drift check',
        last_synced_at: now,
      })
      .select('id, device_name, serial_number')
      .single()
    if (error) throw error
    await insertAssignmentHistory(supabase, {
      deviceId: created.id,
      employeeId: emp.id,
      assignmentDate: now,
      snapshot: { name: nameOf(emp), email: emp.email },
    })
    await logAudit({
      actor,
      action: 'device.reconcile_create',
      entity_type: 'device',
      entity_id: created.id,
      entity_label: created.device_name || created.serial_number,
      details: { ...auditBase, assigned_to: nameOf(emp), intune_device_id: intune.id },
    })
    return
  }

  throw new Error(`Unknown action: ${String((a as { action?: unknown }).action)}`)
}

export async function POST(request: NextRequest) {
  try {
    if (!(await isAdminRequest())) {
      return NextResponse.json({ error: 'Admin role required' }, { status: 403 })
    }
    const body = (await request.json()) as { actions?: ReconcileApplyAction[] }
    const actions = Array.isArray(body.actions) ? body.actions : []
    if (actions.length === 0) {
      return NextResponse.json({ error: 'No actions provided' }, { status: 400 })
    }

    const supabase = getServiceSupabase()
    const actor = await currentActor()
    const results: ReconcileApplyResult[] = []
    for (const action of actions) {
      try {
        await applyOne(supabase, actor, action)
        results.push({ key: action.key, ok: true })
      } catch (e: any) {
        results.push({ key: action.key, ok: false, error: e?.message || 'Failed' })
      }
    }

    return NextResponse.json({ results })
  } catch (error: any) {
    console.error('Drift apply failed:', error)
    return NextResponse.json({ error: error?.message || 'Failed to apply changes' }, { status: 500 })
  }
}
