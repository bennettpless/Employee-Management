'use client'

import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, X } from 'lucide-react'
import { ASSET_TYPE_LABELS, DEVICE_ASSET_TYPES } from '@/lib/devices'
import {
  RECONCILE_ACTION_LABELS,
  RECONCILE_KIND_HINTS,
  RECONCILE_KIND_LABELS,
  RECONCILE_KIND_ORDER,
  applyActionFromIssue,
  type ReconcileApplyResult,
  type ReconcileIssue,
  type ReconcileIssueKind,
  type ReconcileReport,
} from '@/lib/reconcile'

interface ReconcileModalProps {
  report: ReconcileReport
  onClose: () => void
  /** Called after any change was written so the device list can refresh. */
  onApplied: () => void
}

interface ExceptionRow {
  id: string
  issue_key: string
  reason: string | null
}

function kindBadgeClass(kind: ReconcileIssueKind): string {
  switch (kind) {
    case 'intune_assign_mismatch':
    case 'intune_not_in_inventory':
      return 'bg-blue-100 text-blue-800'
    case 'intune_stale_assigned':
    case 'entra_disabled_with_devices':
      return 'bg-amber-100 text-amber-800'
    case 'intune_unknown_user':
    case 'intune_offboarded_user':
    case 'intune_missing':
      return 'bg-red-100 text-red-800'
    default:
      return 'bg-gray-100 text-gray-700'
  }
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return 'unknown'
  const days = Math.floor((Date.now() - t) / 86400000)
  const date = new Date(t).toLocaleDateString()
  return days <= 0 ? `${date} (today)` : `${date} (${days}d ago)`
}

function suggestionText(issue: ReconcileIssue): string | null {
  if (!issue.action) return null
  if (issue.action === 'assign' || issue.action === 'create') {
    return `${RECONCILE_ACTION_LABELS[issue.action]}: ${issue.employee?.name ?? 'unknown'}`
  }
  return RECONCILE_ACTION_LABELS[issue.action]
}

export default function ReconcileModal({ report, onClose, onApplied }: ReconcileModalProps) {
  const [issues, setIssues] = useState<ReconcileIssue[]>(report.issues)
  const [ignored, setIgnored] = useState<ReconcileIssue[]>(report.ignored)
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(report.issues.filter((i) => i.action && i.preselect).map((i) => i.key))
  )
  const [assetTypes, setAssetTypes] = useState<Record<string, string>>({})
  const [results, setResults] = useState<Record<string, ReconcileApplyResult>>({})
  const [exceptionIds, setExceptionIds] = useState<Record<string, string>>({})
  const [ignoringKey, setIgnoringKey] = useState<string | null>(null)
  const [ignoreReason, setIgnoreReason] = useState('')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showIgnored, setShowIgnored] = useState(false)
  const [showWarnings, setShowWarnings] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<ReconcileIssueKind>>(new Set())
  const [changed, setChanged] = useState(false)

  useEffect(() => {
    fetch('/api/reconcile/exceptions')
      .then((r) => (r.ok ? r.json() : { exceptions: [] }))
      .then((data: { exceptions?: ExceptionRow[] }) => {
        const map: Record<string, string> = {}
        for (const row of data.exceptions || []) map[row.issue_key] = row.id
        setExceptionIds(map)
      })
      .catch(() => {})
  }, [])

  const groups = useMemo(() => {
    const byKind = new Map<ReconcileIssueKind, ReconcileIssue[]>()
    for (const issue of issues) {
      const list = byKind.get(issue.kind) || []
      list.push(issue)
      byKind.set(issue.kind, list)
    }
    return RECONCILE_KIND_ORDER.filter((k) => byKind.has(k)).map((k) => ({ kind: k, items: byKind.get(k)! }))
  }, [issues])

  const selectable = issues.filter((i) => i.action && !results[i.key]?.ok)
  const selectedCount = selectable.filter((i) => selected.has(i.key)).length

  const toggle = (key: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const toggleGroup = (kind: ReconcileIssueKind) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })

  const applySelected = async () => {
    const actions = selectable
      .filter((i) => selected.has(i.key))
      .map((i) => applyActionFromIssue(i, assetTypes[i.key]))
      .filter((a): a is NonNullable<typeof a> => a !== null)
    if (actions.length === 0) return
    setApplying(true)
    setError(null)
    try {
      const res = await fetch('/api/reconcile/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actions }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to apply changes')
      const next = { ...results }
      for (const r of (data.results || []) as ReconcileApplyResult[]) next[r.key] = r
      setResults(next)
      setSelected((prev) => {
        const remaining = new Set(prev)
        for (const r of (data.results || []) as ReconcileApplyResult[]) if (r.ok) remaining.delete(r.key)
        return remaining
      })
      if ((data.results || []).some((r: ReconcileApplyResult) => r.ok)) setChanged(true)
    } catch (e: any) {
      setError(e?.message || 'Failed to apply changes')
    } finally {
      setApplying(false)
    }
  }

  const confirmIgnore = async (issue: ReconcileIssue) => {
    setBusyKey(issue.key)
    setError(null)
    try {
      const res = await fetch('/api/reconcile/exceptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          issue_key: issue.key,
          fingerprint: issue.fingerprint,
          kind: issue.kind,
          label: issue.label,
          reason: ignoreReason,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to ignore')
      setExceptionIds((prev) => ({ ...prev, [issue.key]: data.exception.id }))
      setIssues((prev) => prev.filter((i) => i.key !== issue.key))
      setIgnored((prev) => [{ ...issue, changedSinceIgnored: false }, ...prev])
      setSelected((prev) => {
        const next = new Set(prev)
        next.delete(issue.key)
        return next
      })
      setIgnoringKey(null)
      setIgnoreReason('')
    } catch (e: any) {
      setError(e?.message || 'Failed to ignore')
    } finally {
      setBusyKey(null)
    }
  }

  const unignore = async (issue: ReconcileIssue) => {
    const id = exceptionIds[issue.key]
    if (!id) {
      setError('Could not find this ignore entry. Close and run the check again.')
      return
    }
    setBusyKey(issue.key)
    setError(null)
    try {
      const res = await fetch(`/api/reconcile/exceptions/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Failed to un-ignore')
      }
      setIgnored((prev) => prev.filter((i) => i.key !== issue.key))
      setIssues((prev) => [...prev, issue])
    } catch (e: any) {
      setError(e?.message || 'Failed to un-ignore')
    } finally {
      setBusyKey(null)
    }
  }

  const close = () => {
    if (changed) onApplied()
    onClose()
  }

  const renderEvidence = (issue: ReconcileIssue) => {
    const parts: string[] = []
    if (issue.device) {
      if (issue.device.device_name && issue.device.device_name !== issue.label) {
        parts.push(`EMS name "${issue.device.device_name}"`)
      }
      parts.push(
        `EMS: ${issue.device.employee_name ? `assigned to ${issue.device.employee_name}` : 'unassigned'}${
          issue.device.is_loaner ? ' (loaner)' : ''
        }`
      )
      if (issue.device.serial_number) parts.push(`Serial ${issue.device.serial_number}`)
    }
    if (issue.intune) {
      parts.push(
        `Intune: ${issue.intune.complianceState || 'unknown'}, last check-in ${formatDate(issue.intune.lastSyncDateTime)}`
      )
      if (issue.intune.userPrincipalName) parts.push(`Primary user ${issue.intune.userPrincipalName}`)
      if (!issue.device && issue.intune.serialNumber) parts.push(`Serial ${issue.intune.serialNumber}`)
    }
    if (issue.ninja) parts.push(`NinjaOne last contact ${formatDate(issue.ninja.lastSeen)}`)
    if (issue.entraDevice) {
      parts.push(
        `Entra: ${issue.entraDevice.isManaged ? 'managed' : 'registered, not Intune-managed'}, last sign-in ${formatDate(
          issue.entraDevice.lastSignIn
        )}`
      )
    }
    if (!issue.device && !issue.intune && issue.employee?.email) parts.push(issue.employee.email)
    return parts
  }

  const renderRow = (issue: ReconcileIssue, isIgnored: boolean) => {
    const result = results[issue.key]
    const done = Boolean(result?.ok)
    const suggestion = suggestionText(issue)
    return (
      <li key={issue.key} className={`p-3 rounded-lg border ${done ? 'border-green-200 bg-green-50' : 'border-gray-200'}`}>
        <div className="flex items-start gap-3">
          {!isIgnored && issue.action && !done && (
            <input
              type="checkbox"
              checked={selected.has(issue.key)}
              onChange={() => toggle(issue.key)}
              disabled={applying}
              className="mt-1"
              aria-label={`Select ${issue.label}`}
            />
          )}
          {done && <CheckCircle2 className="w-4 h-4 mt-0.5 text-green-600 flex-shrink-0" />}
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-medium text-gray-900">{issue.label}</p>
              {issue.changedSinceIgnored && !isIgnored && (
                <span
                  className="px-2 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-800"
                  title="You ignored this before, but who EMS or Intune says has it has changed since."
                >
                  Changed since ignored
                </span>
              )}
              {isIgnored && (
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${kindBadgeClass(issue.kind)}`}>
                  {RECONCILE_KIND_LABELS[issue.kind]}
                </span>
              )}
            </div>
            <p className="text-xs text-gray-500 mt-0.5">{renderEvidence(issue).join(' · ')}</p>
            {issue.note && <p className="text-xs text-gray-700 mt-1">{issue.note}</p>}
            {suggestion && !isIgnored && (
              <p className={`text-sm mt-1 ${done ? 'text-green-700' : 'text-gray-700'}`}>
                {done ? 'Done: ' : 'Suggested: '}
                {suggestion}
              </p>
            )}
            {issue.action === 'create' && !done && !isIgnored && (
              <label className="mt-2 inline-flex items-center gap-2 text-sm text-gray-700">
                Asset type
                <select
                  value={assetTypes[issue.key] || 'laptop'}
                  onChange={(e) => setAssetTypes((prev) => ({ ...prev, [issue.key]: e.target.value }))}
                  disabled={applying}
                  className="px-2 py-1 text-sm border border-gray-300 rounded-lg bg-white"
                >
                  {DEVICE_ASSET_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {ASSET_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {result && !result.ok && <p className="text-sm text-red-600 mt-1">{result.error}</p>}
            {ignoringKey === issue.key && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={ignoreReason}
                  onChange={(e) => setIgnoreReason(e.target.value)}
                  placeholder="Reason (optional), e.g. shared conference room PC"
                  className="flex-1 min-w-[200px] px-2 py-1 text-sm border border-gray-300 rounded-lg"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => confirmIgnore(issue)}
                  disabled={busyKey === issue.key}
                  className="px-3 py-1 text-sm bg-gray-800 text-white rounded-lg hover:bg-gray-900 disabled:opacity-50"
                >
                  {busyKey === issue.key ? 'Saving…' : 'Ignore'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIgnoringKey(null)
                    setIgnoreReason('')
                  }}
                  className="px-3 py-1 text-sm border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
          {!done && ignoringKey !== issue.key && (
            <button
              type="button"
              onClick={() => (isIgnored ? unignore(issue) : setIgnoringKey(issue.key))}
              disabled={busyKey === issue.key || applying}
              className="text-xs text-gray-500 hover:text-gray-800 whitespace-nowrap disabled:opacity-50"
            >
              {isIgnored ? (busyKey === issue.key ? 'Restoring…' : 'Un-ignore') : 'Ignore'}
            </button>
          )}
        </div>
      </li>
    )
  }

  const sources = [
    `${report.checked.intune} Intune PCs`,
    `${report.checked.ems} EMS PCs`,
    report.checked.entra ? 'Entra' : null,
    report.checked.ninja ? 'NinjaOne' : null,
  ].filter(Boolean)

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="flex items-start justify-between gap-3 p-6 border-b border-gray-200">
          <div>
            <h2 className="text-xl font-bold text-gray-900">Drift check</h2>
            <p className="text-sm text-gray-600 mt-1">
              {issues.length} {issues.length === 1 ? 'issue' : 'issues'} · compared {sources.join(', ')}
            </p>
          </div>
          <button type="button" onClick={close} disabled={applying} className="text-gray-400 hover:text-gray-600" aria-label="Close">
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {report.warnings.length > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm">
              <button
                type="button"
                onClick={() => setShowWarnings((v) => !v)}
                className="inline-flex items-center gap-1 font-medium text-amber-900"
              >
                {showWarnings ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                {report.warnings.length} {report.warnings.length === 1 ? 'warning' : 'warnings'}
              </button>
              {showWarnings && (
                <ul className="mt-2 list-disc pl-5 text-amber-800 space-y-1">
                  {report.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {issues.length === 0 && (
            <div className="p-4 bg-green-50 border border-green-200 rounded-lg text-sm text-green-800">
              No drift found. EMS matches Intune{report.checked.entra ? ', Entra' : ''}
              {report.checked.ninja ? ' and NinjaOne' : ''}.
            </div>
          )}

          {groups.map(({ kind, items }) => (
            <section key={kind}>
              <button
                type="button"
                onClick={() => toggleGroup(kind)}
                className="w-full flex items-center justify-between gap-2 text-left"
              >
                <span className="inline-flex items-center gap-2">
                  {collapsed.has(kind) ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${kindBadgeClass(kind)}`}>
                    {RECONCILE_KIND_LABELS[kind]}
                  </span>
                  <span className="text-sm text-gray-500">{items.length}</span>
                </span>
              </button>
              {!collapsed.has(kind) && (
                <>
                  <p className="text-xs text-gray-500 mt-1 mb-2 ml-6">{RECONCILE_KIND_HINTS[kind]}</p>
                  <ul className="space-y-2">{items.map((issue) => renderRow(issue, false))}</ul>
                </>
              )}
            </section>
          ))}

          {ignored.length > 0 && (
            <section className="pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setShowIgnored((v) => !v)}
                className="inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900"
              >
                {showIgnored ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                Show ignored ({ignored.length})
              </button>
              {showIgnored && <ul className="space-y-2 mt-2">{ignored.map((issue) => renderRow(issue, true))}</ul>}
            </section>
          )}

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 p-6 border-t border-gray-200">
          <p className="text-sm text-gray-600">
            {selectedCount} of {selectable.length} suggested changes selected
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={close}
              disabled={applying}
              className="px-4 py-2 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              Done
            </button>
            <button
              type="button"
              onClick={applySelected}
              disabled={applying || selectedCount === 0}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 inline-flex items-center gap-2"
            >
              {applying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Applying…
                </>
              ) : (
                `Apply selected (${selectedCount})`
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
