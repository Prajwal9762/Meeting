import { useState } from 'react';
import { ArrowRight, Check, X, AlertCircle } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import { EMPLOYEES } from '../shared/employees.ts';
import type { DashboardResponse, MeetingRecord } from '../shared/types.ts';

interface OverviewDashboardProps {
  dashboard: DashboardResponse | null;
  loading: boolean;
  onOpenNewMeeting: () => void;
  onOpenMeeting: (meetingId: string) => void;
  onNavigate: (tab: 'meetings' | 'proposals' | 'tasks' | 'employees') => void;
  onRefresh: () => Promise<void>;
}

const STATUS_LABEL: Record<MeetingRecord['status'], string> = {
  draft: 'Draft',
  active: 'In Session',
  paused: 'Paused',
  ended: 'Closed',
};

const CATEGORY_LABEL: Record<string, string> = {
  financial: 'Financial',
  external_comms: 'External Comms',
  destructive: 'Destructive',
  strategic_decision: 'Strategic Decision',
  operational: 'Operational',
};

export function OverviewDashboard({
  dashboard,
  loading,
  onOpenNewMeeting,
  onOpenMeeting,
  onNavigate,
  onRefresh,
}: OverviewDashboardProps) {
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function handleProposalDecision(id: string, status: 'approved' | 'rejected') {
    setBusyProposalId(id);
    setActionError(null);
    try {
      await api.decideProposal(id, status);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to update proposal.');
    } finally {
      setBusyProposalId(null);
    }
  }

  if (loading && !dashboard) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((idx) => (
            <div key={idx} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!dashboard) return null;

  const liveMeeting = dashboard.recentMeetings.find(
    (m) => m.status === 'active' || m.status === 'paused' || m.status === 'draft'
  );

  return (
    <div className="space-y-8">
      {!dashboard.geminiConfigured && (
        <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-sm text-amber-950">
            <p className="font-semibold">Gemini API Key Not Configured</p>
            <p className="text-xs text-amber-900 mt-1 leading-relaxed">
              Meetings and historical records remain accessible, but AI agenda drafting, executive turns, and summaries require <span className="font-mono-tabular font-semibold">GEMINI_API_KEY</span> in AI Studio Settings &gt; Secrets (or server <span className="font-mono-tabular">.env</span>).
            </p>
          </div>
        </div>
      )}

      {actionError && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800" role="alert">
          {actionError}
        </div>
      )}

      {/* 4-Column KPI Strip */}
      <section aria-label="Governance summary">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500">Total Board Sessions</div>
            <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
              {dashboard.stats.totalMeetings}
            </div>
            <div className="mt-1 text-xs text-slate-500 font-mono-tabular">
              {dashboard.stats.activeMeetings} active or paused
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500">Pending Chairman Approvals</div>
            <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
              {dashboard.stats.pendingProposals}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Recorded status only · no auto-execution
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500">Internal Tasks</div>
            <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
              {dashboard.stats.activeTasks}
            </div>
            <div className="mt-1 text-xs text-slate-500 font-mono-tabular">
              {dashboard.stats.suggestedTasks} agent-suggested awaiting review
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500">AI Corporate Executives</div>
            <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
              {EMPLOYEES.length}
            </div>
            <div className="mt-1 text-xs text-slate-500 truncate">
              Model · {dashboard.geminiModel}
            </div>
          </div>
        </div>
      </section>

      {/* Primary Active/Latest Meeting Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">
              {liveMeeting ? `Current Session · ${STATUS_LABEL[liveMeeting.status]}` : 'Boardroom Status'}
            </div>
            <h2 className="text-lg font-bold text-slate-900 mt-1">
              {liveMeeting ? liveMeeting.title : 'No active boardroom session'}
            </h2>
            <p className="text-sm text-slate-600 mt-1 max-w-2xl">
              {liveMeeting
                ? liveMeeting.purpose
                : 'Convene a new meeting to select executive attendees, generate a CEO agenda, and run structured deliberation turns.'}
            </p>
            {liveMeeting && (
              <div className="mt-2 text-xs text-slate-500 font-mono-tabular">
                {liveMeeting.attendees.length} executives invited · {liveMeeting.modelCallsUsed}/{liveMeeting.maxModelCalls} model calls used
              </div>
            )}
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {liveMeeting ? (
              <button
                type="button"
                onClick={() => onOpenMeeting(liveMeeting.id)}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
              >
                Enter Boardroom
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenNewMeeting}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
              >
                Convene New Meeting
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Two-Column Split: Pending Proposals + Internal Tasks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Pending Chairman Approvals</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Approvals update recorded status only and do not trigger external actions.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('proposals')}
              className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
            >
              View All
            </button>
          </div>

          {dashboard.pendingProposals.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">
              No proposals are currently awaiting Chairman decision. Proposals raised during meetings appear here automatically.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {dashboard.pendingProposals.slice(0, 5).map((proposal) => (
                <div key={proposal.id} className="p-5 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-slate-500">
                        {proposal.proposedByRole} ({proposal.proposedByName}) · {CATEGORY_LABEL[proposal.category] ?? proposal.category}
                      </div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5">
                        {proposal.title}
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{proposal.description}</p>
                  {proposal.financialImpact && (
                    <div className="text-xs text-slate-500">
                      Financial impact: <span className="text-slate-700 font-medium">{proposal.financialImpact}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyProposalId === proposal.id}
                      onClick={() => handleProposalDecision(proposal.id, 'approved')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyProposalId === proposal.id}
                      onClick={() => handleProposalDecision(proposal.id, 'rejected')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <X className="w-3.5 h-3.5" />
                      Reject
                    </button>
                    {proposal.meetingTitle && (
                      <button
                        type="button"
                        onClick={() => onOpenMeeting(proposal.meetingId)}
                        className="ml-auto text-xs text-slate-500 hover:text-slate-900 truncate max-w-[160px]"
                      >
                        {proposal.meetingTitle}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Active & Suggested Internal Tasks</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Internal planning items only · no shell or external tool execution.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
            >
              Manage Tasks
            </button>
          </div>

          {dashboard.tasks.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">
              No internal tasks yet. Executives can suggest follow-up work during boardroom turns and in closing minutes.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {dashboard.tasks.slice(0, 6).map((task) => (
                <div key={task.id} className="px-5 py-3.5 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{task.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {task.ownerRole} ({task.ownerName}) · Priority: {task.priority} · Status: {task.status}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenMeeting(task.meetingId)}
                    className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
                  >
                    Source
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Executive Boardroom Roster */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Corporate Executive Roster (10 Roles)</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Each executive operates under distinct role instructions and strict Chairman approval gates.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('employees')}
            className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
          >
            Role Authority Matrix
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 divide-y md:divide-y-0 md:gap-px bg-slate-200">
          {EMPLOYEES.map((emp) => (
            <div key={emp.roleId} className="bg-white p-4">
              <div className="text-xs font-semibold text-blue-700">{emp.shortTitle}</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5">{emp.name}</div>
              <div className="text-xs text-slate-500 mt-0.5">{emp.title}</div>
              <p className="text-xs text-slate-600 mt-2 line-clamp-2">{emp.responsibilities[0]}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
