'use client'

import { useSession, signOut } from 'next-auth/react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  Server,
  Network,
  Settings,
  LogOut,
  Menu,
  X,
  Users,
  Package,
  HelpCircle,
} from 'lucide-react'
import { useState } from 'react'
import { canAccessNetwork } from '@/lib/network-access'
import { isAccountingOnly } from '@/lib/roles'

const itNavItems = [
  { href: '/', label: 'Home', icon: null },
  { href: '/employees', label: 'Employees', icon: Users },
  { href: '/devices', label: 'Devices', icon: Server },
  { href: '/stock', label: 'Stock', icon: Package },
  { href: '/network', label: 'Network', icon: Network },
  { href: '/settings', label: 'Settings', icon: Settings },
  { href: '/faq', label: 'FAQ', icon: HelpCircle },
]

export default function AppHeader() {
  const { data: session } = useSession()
  const pathname = usePathname()
  const [mobileOpen, setMobileOpen] = useState(false)

  if (!session) return null

  const visibleNav = isAccountingOnly(session.user?.role)
    ? itNavItems.filter((item) => item.href === '/stock')
    : itNavItems.filter(
        (item) => item.href !== '/network' || canAccessNetwork(session.user?.email)
      )

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/'
    return pathname.startsWith(href)
  }

  return (
    <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
      <div className="container mx-auto px-4">
        <div className="flex items-center justify-between h-14">
          {/* Left: Nav */}
          <nav className="hidden md:flex items-center gap-1">
            {visibleNav.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                  isActive(href)
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                {Icon && <Icon className="w-4 h-4" />}
                {label}
              </Link>
            ))}
          </nav>

          {/* Mobile hamburger */}
          <button
            className="md:hidden p-2 text-gray-600 hover:text-gray-900"
            onClick={() => setMobileOpen(!mobileOpen)}
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          {/* Right: User info */}
          <div className="flex items-center gap-3">
            <div className="text-right hidden sm:block">
              <p className="text-sm font-medium text-gray-900 leading-tight">
                {session.user?.name}
              </p>
              <p className="text-xs text-gray-500 leading-tight">
                {session.user?.email}
              </p>
            </div>
            <button
              onClick={() => signOut({ callbackUrl: '/login' })}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-gray-600 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </div>

      {/* Mobile nav */}
      {mobileOpen && (
        <nav className="md:hidden border-t border-gray-100 bg-white pb-3">
          {visibleNav.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium ${
                isActive(href)
                  ? 'bg-blue-50 text-blue-700'
                  : 'text-gray-600 hover:bg-gray-50'
              }`}
            >
              {Icon && <Icon className="w-4 h-4" />}
              {label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  )
}
