'use client'

import { useEffect, useState } from 'react'
import { Loader2, Plus, Trash2 } from 'lucide-react'
import type { AppRole } from '@/lib/roles'

interface RoleRow {
  email: string
  role: AppRole
}

function RoleCard({
  title,
  description,
  rows,
  saving,
  onAdd,
  onRemove,
}: {
  title: string
  description: string
  rows: RoleRow[]
  saving: boolean
  onAdd: (email: string) => Promise<boolean>
  onRemove: (email: string) => void
}) {
  const [email, setEmail] = useState('')

  return (
    <div className="bg-white rounded-lg shadow-md p-6">
      <h3 className="text-lg font-semibold text-gray-900">{title}</h3>
      <p className="text-sm text-gray-600 mt-1 mb-4">{description}</p>
      <ul className="divide-y divide-gray-100 mb-4">
        {rows.length === 0 && <li className="py-2 text-sm text-gray-400">None yet</li>}
        {rows.map((row) => (
          <li key={row.email} className="py-2 flex items-center justify-between gap-3">
            <span className="text-sm text-gray-800 truncate">{row.email}</span>
            <button
              type="button"
              onClick={() => onRemove(row.email)}
              disabled={saving}
              className="p-1 text-gray-400 hover:text-red-600"
              title="Remove"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          if (email.trim() && (await onAdd(email))) setEmail('')
        }}
      >
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="name@bennett-pless.com"
          className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          disabled={saving}
        />
        <button
          type="submit"
          disabled={saving || !email.trim()}
          className="inline-flex items-center gap-1 px-3 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-60"
        >
          <Plus className="w-4 h-4" />
          Add
        </button>
      </form>
    </div>
  )
}

export default function AccessRoleLists() {
  const [admins, setAdmins] = useState<RoleRow[]>([])
  const [accounting, setAccounting] = useState<RoleRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/roles')
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to load roles')
      setAdmins(data.admins || [])
      setAccounting(data.accounting || [])
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load roles')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const add = async (email: string, role: AppRole): Promise<boolean> => {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, role }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to add')
      await load()
      return true
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to add')
      return false
    } finally {
      setSaving(false)
    }
  }

  const remove = async (email: string) => {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/roles?email=${encodeURIComponent(email)}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to remove')
      await load()
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to remove')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-8">
      <h2 className="text-lg font-semibold text-gray-900 mb-2">Access</h2>
      <p className="text-sm text-gray-600 mb-4">
        Only emails on one of these lists can sign in. Adding an email to the other list moves it.
      </p>
      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md px-3 py-2">
          {error}
        </p>
      )}
      {loading ? (
        <div className="flex items-center gap-2 text-gray-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading role lists…
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-6">
          <RoleCard
            title="Admin"
            description="Full access to the app."
            rows={admins}
            saving={saving}
            onAdd={(email) => add(email, 'admin')}
            onRemove={remove}
          />
          <RoleCard
            title="Accounting"
            description="Stock Tracker and Reports only."
            rows={accounting}
            saving={saving}
            onAdd={(email) => add(email, 'accounting')}
            onRemove={remove}
          />
        </div>
      )}
    </div>
  )
}
