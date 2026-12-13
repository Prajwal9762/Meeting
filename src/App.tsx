import { useCallback, useEffect, useState } from 'react';
import {
  Briefcase,
  CheckSquare,
  ClipboardList,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  Users,
  X,
} from 'lucide-react';
import { AuthGate } from './components/AuthGate.tsx';
import { BoardroomWorkspace } from './components/BoardroomWorkspace.tsx';
import { CreateMeetingModal } from './components/CreateMeetingModal.tsx';
import { OverviewDashboard } from './components/OverviewDashboard.tsx';
import {
  ExecutivesDirectoryView,
  MeetingsHistoryView,
  ProposalsView,
  TasksView,
} from './components/ProposalsAndTasksViews.tsx';
import { api } from './lib/api.ts';
import type { AuthSessionResponse, DashboardResponse, MeetingRecord } from './shared/types.ts';

type NavTab = 'overview' | 'boardroom' | 'meetings' | 'proposals' | 'tasks' | 'employees';

export default function App() {
  const [session, setSession] = useState<AuthSessionResponse | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const loadSession = useCallback(async () => {
    setSessionLoading(true);
    try {
      const s = await api.getSession();
      setSession(s);
    } finally {
      setSessionLoading(false);
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    setDashboardLoading(true);
    try {
      const d = await api.getDashboard();
      setDashboard(d);
      setSelectedMeetingId((prev) => {
        if (prev) return prev;
        return d.recentMeetings[0]?.id ?? null;
      });
    } finally {
      setDashboardLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  useEffect(() => {
    if (session?.authenticated) {
      loadDashboard();
    }
  }, [session?.authenticated, loadDashboard]);

  async function handleAuthenticated() {
    await loadSession();
  }

  async function handleLogout() {
    await api.logout();
    setDashboard(null);
    setSelectedMeetingId(null);
    setActiveTab('overview');
    await loadSession();
  }

  function openMeeting(id: string) {
    setSelectedMeetingId(id);
    setActiveTab('boardroom');
    setMobileMenuOpen(false);
  }

  function handleMeetingCreated(meeting: MeetingRecord) {
    setCreateOpen(false);
    loadDashboard();
    openMeeting(meeting.id);
  }

  if (sessionLoading || !session) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm text-slate-500">Loading AI Corporate Boardroom...</div>
      </div>
    );
  }

  if (!session.authenticated) {
    return <AuthGate session={session} onAuthenticated={handleAuthenticated} />;
  }

  const navItems: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard; count?: number }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'boardroom', label: 'Live Boardroom', icon: MessageSquare },
    { id: 'meetings', label: 'Meeting History', icon: History },
    {
      id: 'proposals',
      label: 'Proposals',
      icon: CheckSquare,
      count: dashboard?.stats.pendingProposals,
    },
    {
      id: 'tasks',
      label: 'Internal Tasks',
      icon: ClipboardList,
      count: dashboard?.stats.activeTasks,
    },
    { id: 'employees', label: 'Executives', icon: Users },
  ];

  const breadcrumbTitle: Record<NavTab, string> = {
    overview: 'Executive Overview',
    boardroom: 'Live Boardroom',
    meetings: 'Meeting History',
    proposals: 'Chairman Proposals',
    tasks: 'Internal Tasks',
    employees: 'Executive Roster',
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200">
        <div className="px-6 py-5 border-b border-slate-200 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Briefcase className="w-4 h-4" />
          </div>
          <span className="font-display font-bold text-sm tracking-tight text-slate-900 whitespace-nowrap">
            AI Corporate Boardroom
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`text-xs font-mono-tabular ${
                      active ? 'text-slate-200' : 'text-slate-500'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="text-xs text-slate-500">
            Signed in as <span className="font-semibold text-slate-900">{session.username}</span>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 w-64 bg-white h-full flex flex-col border-r border-slate-200">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <span className="font-display font-bold text-sm text-slate-900">
                AI Corporate Boardroom
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="p-1.5 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-lg whitespace-nowrap ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">Boardroom</span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">/</span>
              <h1 className="font-display font-bold text-slate-900 truncate">
                {breadcrumbTitle[activeTab]}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            New Meeting
          </button>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewDashboard
              dashboard={dashboard}
              loading={dashboardLoading}
              onOpenNewMeeting={() => setCreateOpen(true)}
              onOpenMeeting={openMeeting}
              onNavigate={(tab) => setActiveTab(tab)}
              onRefresh={loadDashboard}
            />
          )}

          {activeTab === 'boardroom' &&
            (selectedMeetingId ? (
              <BoardroomWorkspace
                meetingId={selectedMeetingId}
                geminiConfigured={session.geminiConfigured}
                onChanged={loadDashboard}
                onBackToHistory={() => setActiveTab('meetings')}
              />
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                <h2 className="text-base font-bold text-slate-900">No Boardroom Session Selected</h2>
                <p className="text-sm text-slate-500 mt-1">
                  Convene a new meeting or pick a saved session from Meeting History.
                </p>
                <div className="mt-5 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                  >
                    New Meeting
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('meetings')}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg"
                  >
                    View History
                  </button>
                </div>
              </div>
            ))}

          {activeTab === 'meetings' && (
            <MeetingsHistoryView
              onOpenMeeting={openMeeting}
              onOpenNewMeeting={() => setCreateOpen(true)}
            />
          )}

          {activeTab === 'proposals' && (
            <ProposalsView onOpenMeeting={openMeeting} onChanged={loadDashboard} />
          )}

          {activeTab === 'tasks' && (
            <TasksView onOpenMeeting={openMeeting} onChanged={loadDashboard} />
          )}

          {activeTab === 'employees' && <ExecutivesDirectoryView />}
        </main>
      </div>

      <CreateMeetingModal
        open={createOpen}
        defaultMaxCalls={dashboard?.limits.defaultMaxModelCalls ?? 25}
        hardMaxCalls={dashboard?.limits.hardMaxModelCalls ?? 50}
        defaultMaxWords={dashboard?.limits.defaultMaxResponseWords ?? 180}
        onClose={() => setCreateOpen(false)}
        onCreated={handleMeetingCreated}
      />
    </div>
  );
}
