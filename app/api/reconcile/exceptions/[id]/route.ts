import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase } from '@/lib/supabase'
import { isAdminRequest } from '@/lib/admin'

export async function DELETE(
  _request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    if (!(await isAdminRequest())) {
      return NextResponse.json({ error: 'Admin role required' }, { status: 403 })
    }
    const { error } = await getServiceSupabase().from('reconcile_exceptions').delete().eq('id', params.id)
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Failed to un-ignore issue' }, { status: 500 })
  }
}
