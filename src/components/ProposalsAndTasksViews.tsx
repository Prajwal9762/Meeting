import { useEffect, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import { EMPLOYEES } from '../shared/employees.ts';
import type { MeetingRecord, ProposalRecord, TaskRecord, TaskStatus } from '../shared/types.ts';

export function MeetingsHistoryView({
  onOpenMeeting,
  onOpenNewMeeting,
}: {
  onOpenMeeting: (id: string) => void;
  onOpenNewMeeting: () => void;
}) {
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await api.getMeetings(statusFilter);
      setMeetings(res.meetings);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [statusFilter]);

  const filtered = meetings.filter(
    (m) =>
      m.title.toLowerCase().includes(query.toLowerCase()) ||
      m.purpose.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {(['all', 'active', 'paused', 'draft', 'ended'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                statusFilter === status
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {status}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search meetings..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm text-slate-600">No boardroom sessions match this view.</p>
            <button
              type="button"
              onClick={onOpenNewMeeting}
              className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Convene First Meeting
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 bg-slate-50">
                  <th className="py-3 px-5">Session Title</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Calls Used</th>
                  <th className="py-3 px-4 text-right">Attendees</th>
                  <th className="py-3 px-5 text-right">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filtered.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => onOpenMeeting(m.id)}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 px-5">
                      <div className="font-semibold text-slate-900">{m.title}</div>
                      <div className="text-xs text-slate-500 truncate max-w-md">{m.purpose}</div>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium capitalize text-slate-700">
                      {m.status}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-right font-mono-tabular text-slate-700">
                      {m.modelCallsUsed}/{m.maxModelCalls}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-right font-mono-tabular text-slate-700">
                      {m.attendees.length}
                    </td>
                    <td className="py-3.5 px-5 text-xs text-right font-mono-tabular text-slate-500">
                      {new Date(m.updatedAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function ProposalsView({
  onOpenMeeting,
  onChanged,
}: {
  onOpenMeeting: (id: string) => void;
  onChanged: () => Promise<void>;
}) {
  const [proposals, setProposals] = useState<ProposalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await api.getProposals(statusFilter);
      setProposals(res.proposals);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [statusFilter]);

  async function handleDecision(id: string, decision: 'approved' | 'rejected') {
    setBusyId(id);
    setError(null);
    try {
      await api.decideProposal(id, decision, notes[id]);
      await load();
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save proposal decision.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="p-4 rounded-xl border border-slate-200 bg-white text-xs text-slate-600">
        <span className="font-semibold text-slate-900">Governance Policy: </span>
        Approving or rejecting a proposal updates its recorded governance status in SQLite only. This application never executes financial transfers, external messages, purchases, or destructive operations automatically.
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">{error}</div>
      )}

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start w-fit">
        {(['all', 'pending', 'approved', 'rejected'] as const).map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(status)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
              statusFilter === status
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {status}
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-20 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : proposals.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No proposals found for this filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {proposals.map((p) => (
              <div key={p.id} className="p-6 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-slate-500">
                      {p.proposedByRole} ({p.proposedByName}) · {p.category} ·{' '}
                      <span
                        className={`font-semibold capitalize ${
                          p.status === 'approved'
                            ? 'text-emerald-700'
                            : p.status === 'rejected'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900 mt-0.5">{p.title}</h3>
                  </div>
                  {p.meetingTitle && (
                    <button
                      type="button"
                      onClick={() => onOpenMeeting(p.meetingId)}
                      className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      {p.meetingTitle}
                    </button>
                  )}
                </div>

                <p className="text-sm text-slate-700 leading-relaxed">{p.description}</p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div>
                    <span className="font-semibold text-slate-700">Financial Impact: </span>
                    <span className="text-slate-600">{p.financialImpact || 'Unspecified'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-700">Risk Assessment: </span>
                    <span className="text-slate-600">{p.riskAssessment || 'Pending review'}</span>
                  </div>
                </div>

                {p.status === 'pending' ? (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                    <input
                      type="text"
                      value={notes[p.id] ?? ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      placeholder="Optional Chairman decision note..."
                      className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === p.id}
                        onClick={() => handleDecision(p.id, 'approved')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busyId === p.id}
                        onClick={() => handleDecision(p.id, 'rejected')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">
                    Decided{' '}
                    <span className="font-mono-tabular">
                      {p.decidedAt ? new Date(p.decidedAt).toLocaleString() : '—'}
                    </span>
                    {p.chairmanNote ? ` · Note: "${p.chairmanNote}"` : ''}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function TasksView({
  onOpenMeeting,
  onChanged,
}: {
  onOpenMeeting: (id: string) => void;
  onChanged: () => Promise<void>;
}) {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await api.getTasks(statusFilter);
      setTasks(res.tasks);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [statusFilter]);

  async function handleStatus(id: string, status: TaskStatus) {
    setBusyId(id);
    try {
      await api.updateTaskStatus(id, status);
      await load();
      await onChanged();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start w-fit">
        {(['all', 'suggested', 'active', 'completed', 'dismissed'] as const).map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(status)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
              statusFilter === status
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {status}
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : tasks.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No internal tasks recorded for this filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {tasks.map((task) => (
              <div key={task.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-xs text-slate-500">
                    {task.ownerRole} ({task.ownerName}) · Priority: {task.priority} · Status:{' '}
                    <span className="font-semibold text-slate-800 capitalize">{task.status}</span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">{task.title}</div>
                  <p className="text-xs text-slate-600 mt-1">{task.description}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {task.meetingTitle && (
                    <button
                      type="button"
                      onClick={() => onOpenMeeting(task.meetingId)}
                      className="text-xs font-medium text-blue-700 hover:underline mr-2 whitespace-nowrap"
                    >
                      Source Meeting
                    </button>
                  )}
                  {task.status === 'suggested' && (
                    <button
                      type="button"
                      disabled={busyId === task.id}
                      onClick={() => handleStatus(task.id, 'active')}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                    >
                      Activate
                    </button>
                  )}
                  {task.status === 'active' && (
                    <button
                      type="button"
                      disabled={busyId === task.id}
                      onClick={() => handleStatus(task.id, 'completed')}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                    >
                      Mark Completed
                    </button>
                  )}
                  {task.status !== 'dismissed' && task.status !== 'completed' && (
                    <button
                      type="button"
                      disabled={busyId === task.id}
                      onClick={() => handleStatus(task.id, 'dismissed')}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg whitespace-nowrap"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ExecutivesDirectoryView() {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
      {EMPLOYEES.map((emp) => (
        <section key={emp.roleId} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-blue-700">{emp.shortTitle}</div>
              <h3 className="text-base font-bold text-slate-900 mt-0.5">{emp.name}</h3>
            </div>
            <span className="text-xs text-slate-500">{emp.title}</span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            <span className="font-semibold text-slate-800">Communication Style: </span>
            {emp.communicationStyle}
          </p>

          <div>
            <div className="text-xs font-semibold text-slate-800 mb-1">Core Responsibilities</div>
            <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600">
              {emp.responsibilities.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>

          <div className="pt-3 border-t border-slate-200 space-y-1.5 text-xs">
            <div>
              <span className="font-semibold text-slate-800">Decision Authority: </span>
              <span className="text-slate-600">{emp.decisionAuthority}</span>
            </div>
            <div>
              <span className="font-semibold text-amber-800">Approval Boundary: </span>
              <span className="text-slate-600">{emp.approvalConstraints}</span>
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}
