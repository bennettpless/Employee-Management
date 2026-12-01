import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase } from '@/lib/supabase'
import { isAdminRequest } from '@/lib/admin'
import { currentActor } from '@/lib/audit'

export async function GET() {
  try {
    if (!(await isAdminRequest())) {
      return NextResponse.json({ error: 'Admin role required' }, { status: 403 })
    }
    const { data, error } = await getServiceSupabase()
      .from('reconcile_exceptions')
      .select('id, issue_key, kind, label, reason, created_by, created_at')
      .order('created_at', { ascending: false })
    if (error) throw error
    return NextResponse.json({ exceptions: data || [] })
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Failed to load ignore list' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!(await isAdminRequest())) {
      return NextResponse.json({ error: 'Admin role required' }, { status: 403 })
    }
    const body = (await request.json()) as {
      issue_key?: string
      fingerprint?: string
      kind?: string
      label?: string
      reason?: string
    }
    const issueKey = String(body.issue_key || '').trim()
    if (!issueKey) {
      return NextResponse.json({ error: 'issue_key is required' }, { status: 400 })
    }
    const row = {
      issue_key: issueKey,
      kind: body.kind || null,
      label: body.label || null,
      reason: String(body.reason || '').trim() || null,
      created_by: await currentActor(),
    }
    const upsert = (values: Record<string, unknown>) =>
      getServiceSupabase()
        .from('reconcile_exceptions')
        .upsert(values, { onConflict: 'issue_key' })
        .select('id, issue_key, kind, label, reason, created_by, created_at')
        .single()

    let { data, error } = await upsert({ ...row, fingerprint: body.fingerprint || null })
    // Migration 24 not run yet: save without the fingerprint.
    if (error && /fingerprint/i.test(error.message)) ({ data, error } = await upsert(row))
    if (error) throw error
    return NextResponse.json({ exception: data })
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Failed to ignore issue' }, { status: 500 })
  }
}
