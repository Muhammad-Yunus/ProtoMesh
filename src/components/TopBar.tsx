import { useState } from 'react';
import { Bell, ChevronDown, HelpCircle, LogOut, Menu, User, Zap } from 'lucide-react';
import type { NotificationItem, ProjectItem, UserProfile } from '../types/protomesh.ts';

interface TopBarProps {
  user: UserProfile | null;
  projects: ProjectItem[];
  activeProjectId: number | null;
  activeView: 'workspace' | 'home';
  notifications: NotificationItem[];
  unreadCount: number;
  onSelectView: (view: 'workspace' | 'home') => void;
  onSelectProject: (projectId: number | null) => void;
  onOpenHelp: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  onMarkNotificationsRead: () => void;
  onToggleMobileLeft: () => void;
  onToggleMobileRight: () => void;
}

export function TopBar({
  user,
  projects = [],
  activeProjectId,
  activeView,
  notifications = [],
  unreadCount = 0,
  onSelectView,
  onSelectProject,
  onOpenHelp,
  onOpenAuth,
  onLogout,
  onMarkNotificationsRead,
  onToggleMobileLeft,
  onToggleMobileRight,
}: TopBarProps) {
  const [wsOpen, setWsOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const safeProjects = Array.isArray(projects) ? projects : [];
  const safeNotifications = Array.isArray(notifications) ? notifications : [];
  const activeProject = safeProjects.find((p) => p.id === activeProjectId);

  return (
    <header className="relative z-40 flex h-[52px] shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#121318] px-3 sm:px-4">
      {/* Left Zone: Mobile Menu + Brand + Workspace Dropdown + Nav Links */}
      <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
        <button
          type="button"
          onClick={onToggleMobileLeft}
          className="inline-flex lg:hidden h-8 w-8 items-center justify-center rounded-lg bg-[#1d1e24] text-zinc-300 hover:text-white transition-colors"
          aria-label="Toggle Generate Panel"
        >
          <Menu className="h-4 w-4" />
        </button>

        {/* Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectView('workspace')}
          className="flex items-center gap-2 whitespace-nowrap shrink-0 focus:outline-none"
        >
          <svg width="20" height="18" viewBox="0 0 42 38" fill="none" aria-hidden="true">
            <path d="M6 7L21 33L36 7H27.5L21 18.8L14.5 7H6Z" fill="#F5C518" />
            <path d="M15.5 7L21 16.5L26.5 7H15.5Z" fill="#FFF2B2" />
          </svg>
          <span className="text-[15px] font-bold tracking-[0.06em] text-white uppercase">
            ProtoMesh
          </span>
        </button>

        {/* 3D Workspace Amber Selector */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setWsOpen((v) => !v);
              setNotifOpen(false);
              setUserMenuOpen(false);
            }}
            className="flex items-center gap-1.5 rounded-full bg-[#262317] px-3 py-1.5 text-xs font-medium text-[#f5c518] hover:bg-[#312d1d] transition-colors whitespace-nowrap shrink-0"
          >
            <span className="max-w-[130px] truncate">
              {activeProject ? activeProject.name : '3D Workspace'}
            </span>
            <ChevronDown className="h-3.5 w-3.5 opacity-80" />
          </button>

          {wsOpen && (
            <div className="absolute left-0 top-full mt-2 w-56 rounded-xl border border-white/10 bg-[#1b1c22] p-1.5 shadow-2xl">
              <button
                type="button"
                onClick={() => {
                  onSelectProject(null);
                  onSelectView('workspace');
                  setWsOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs transition-colors ${
                  activeProjectId === null
                    ? 'bg-[#262317] text-[#f5c518] font-medium'
                    : 'text-zinc-300 hover:bg-white/[0.06]'
                }`}
              >
                <span>All 3D Workspace</span>
              </button>
              {safeProjects.map((proj) => (
                <button
                  key={proj.id}
                  type="button"
                  onClick={() => {
                    onSelectProject(proj.id);
                    onSelectView('workspace');
                    setWsOpen(false);
                  }}
                  className={`mt-0.5 flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs transition-colors ${
                    activeProjectId === proj.id
                      ? 'bg-[#262317] text-[#f5c518] font-medium'
                      : 'text-zinc-300 hover:bg-white/[0.06]'
                  }`}
                >
                  <span className="truncate">{proj.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <span className="hidden sm:block h-4 w-px bg-white/10" aria-hidden="true" />

        {/* Home & Help Links */}
        <nav className="hidden md:flex items-center gap-5 text-[13px] font-medium">
          <button
            type="button"
            onClick={() => onSelectView(activeView === 'home' ? 'workspace' : 'home')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              activeView === 'home' ? 'text-[#f5c518]' : 'text-zinc-300 hover:text-white'
            }`}
          >
            Home
          </button>
          <button
            type="button"
            onClick={onOpenHelp}
            className="whitespace-nowrap shrink-0 text-zinc-300 hover:text-white transition-colors"
          >
            Help
          </button>
        </nav>
      </div>

      {/* Right Zone: Credits, Notifications, Help, User Avatar */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Credits Button */}
        <button
          type="button"
          onClick={() => {
            if (!user) onOpenAuth();
            else setUserMenuOpen((v) => !v);
          }}
          title={user ? `${user.credits} Generation Credits` : 'Sign in to track credits'}
          className="flex h-8 items-center gap-1.5 rounded-full bg-[#1e2027] px-2.5 text-xs font-medium text-[#f5c518] hover:bg-[#272932] transition-colors whitespace-nowrap shrink-0"
        >
          <Zap className="h-3.5 w-3.5 fill-[#f5c518] text-[#f5c518]" />
          <span className="tabular-nums">{user ? user.credits : 'Sign In'}</span>
        </button>

        {/* Notifications Bell */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              if (!user) {
                onOpenAuth();
                return;
              }
              const next = !notifOpen;
              setNotifOpen(next);
              setUserMenuOpen(false);
              setWsOpen(false);
              if (next && unreadCount > 0) {
                onMarkNotificationsRead();
              }
            }}
            className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[#1e2027] text-zinc-300 hover:bg-[#272932] hover:text-white transition-colors"
            aria-label="Notifications"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white tabular-nums">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 top-full mt-2 w-72 rounded-xl border border-white/10 bg-[#1b1c22] p-2 shadow-2xl">
              <div className="flex items-center justify-between px-2 py-1.5 border-b border-white/[0.06]">
                <span className="text-xs font-semibold text-white">Notifications</span>
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  {safeNotifications.length} total
                </span>
              </div>
              <div className="max-h-64 overflow-y-auto proto-scroll mt-1 space-y-1">
                {safeNotifications.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-zinc-500">
                    No activity notifications yet.
                  </p>
                ) : (
                  safeNotifications.map((n) => (
                    <div key={n.id} className="rounded-lg bg-white/[0.03] px-2.5 py-2">
                      <p className="text-xs font-medium text-zinc-200">{n.title}</p>
                      <p className="mt-0.5 text-[11px] text-zinc-400 leading-snug">{n.message}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Help ? Circle */}
        <button
          type="button"
          onClick={onOpenHelp}
          className="hidden sm:flex h-8 w-8 items-center justify-center rounded-full bg-[#1e2027] text-zinc-300 hover:bg-[#272932] hover:text-white transition-colors"
          aria-label="Help & Shortcuts"
        >
          <HelpCircle className="h-4 w-4" />
        </button>

        {/* User Avatar */}
        <div className="relative">
          {(() => {
            const displayLabel = user?.displayName || user?.email || 'User';
            return (
              <button
                type="button"
                onClick={() => {
                  if (!user) onOpenAuth();
                  else {
                    setUserMenuOpen((v) => !v);
                    setNotifOpen(false);
                    setWsOpen(false);
                  }
                }}
                className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-white ring-1 ring-white/15 transition-transform hover:scale-105"
                style={{ backgroundColor: user?.avatarColor || '#272830' }}
                aria-label={user ? displayLabel : 'Sign In'}
              >
                {user ? displayLabel.slice(0, 1).toUpperCase() : <User className="h-4 w-4 text-zinc-300" />}
              </button>
            );
          })()}

          {user && userMenuOpen && (
            <div className="absolute right-0 top-full mt-2 w-56 rounded-xl border border-white/10 bg-[#1b1c22] p-2 shadow-2xl">
              <div className="px-2.5 py-2 border-b border-white/[0.06]">
                <p className="text-xs font-semibold text-white truncate">
                  {user.displayName || user.email || 'User'}
                </p>
                <p className="text-[11px] text-zinc-400 truncate">{user.email || ''}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setUserMenuOpen(false);
                  onLogout();
                }}
                className="mt-1.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-red-400 hover:bg-red-500/10 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>

        {/* Mobile Assets Drawer Toggle */}
        <button
          type="button"
          onClick={onToggleMobileRight}
          className="inline-flex lg:hidden h-8 px-2.5 items-center justify-center rounded-lg bg-[#1d1e24] text-xs font-medium text-zinc-200 hover:text-white"
        >
          Assets
        </button>
      </div>
    </header>
  );
}
