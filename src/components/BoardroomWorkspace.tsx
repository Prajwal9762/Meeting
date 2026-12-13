import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  FileText,
  Pause,
  Play,
  Send,
  Square,
  Users,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import { EMPLOYEE_BY_ROLE } from '../shared/employees.ts';
import type {
  ExecutiveRoleId,
  MeetingDetailResponse,
  ProposalRecord,
  TaskStatus,
} from '../shared/types.ts';

interface BoardroomWorkspaceProps {
  meetingId: string;
  geminiConfigured: boolean;
  onChanged: () => Promise<void>;
  onBackToHistory: () => void;
}

const STANCE_LABELS: Record<string, string> = {
  support: 'Supportive',
  concern: 'Raises Concern',
  counterproposal: 'Counterproposal',
  challenge: 'Challenges Assumption',
  neutral: 'Observation',
};

const ENTRY_TYPE_LABELS: Record<string, string> = {
  agenda: 'Proposed Agenda',
  executive_turn: 'Executive Turn',
  chairman_message: 'Chairman Directive / Question',
  ceo_answer: 'Executive Reply to Chairman',
  summary: 'CEO Closing Summary',
  minutes: 'Company Secretary Record',
};

export function BoardroomWorkspace({
  meetingId,
  geminiConfigured,
  onChanged,
  onBackToHistory,
}: BoardroomWorkspaceProps) {
  const [detail, setDetail] = useState<MeetingDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'transcript' | 'summary' | 'proposals' | 'tasks'>('transcript');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [roundRunning, setRoundRunning] = useState(false);
  const roundAbortRef = useRef(false);
  const [errorBanner, setErrorBanner] = useState<{ message: string; hint?: string; code?: string } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const [chairmanMessage, setChairmanMessage] = useState('');
  const [targetRole, setTargetRole] = useState<ExecutiveRoleId>('CEO');
  const [proposalNotes, setProposalNotes] = useState<Record<string, string>>({});

  async function loadDetail(silent = false) {
    if (!silent) setLoading(true);
    try {
      const data = await api.getMeetingDetail(meetingId);
      setDetail(data);
    } catch (err) {
      setErrorBanner({
        message: err instanceof ApiError ? err.message : 'Unable to load meeting record.',
      });
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    roundAbortRef.current = true;
    setRoundRunning(false);
    setErrorBanner(null);
    setWarnings([]);
    loadDetail();
  }, [meetingId]);

  if (loading && !detail) {
    return (
      <div className="space-y-4">
        <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="h-96 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
        <p className="text-sm text-slate-600">Meeting record could not be loaded.</p>
        <button
          type="button"
          onClick={onBackToHistory}
          className="mt-4 px-4 py-2 text-sm font-medium text-blue-700 hover:underline"
        >
          Return to Meeting History
        </button>
      </div>
    );
  }

  const { meeting, transcript, proposals, tasks } = detail;
  const limitReached = meeting.modelCallsUsed >= meeting.maxModelCalls;
  const isEnded = meeting.status === 'ended';
  const isPaused = meeting.status === 'paused';

  async function runAction(label: string, fn: () => Promise<void>) {
    setBusyAction(label);
    setErrorBanner(null);
    try {
      await fn();
      await loadDetail(true);
      await onChanged();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorBanner({
          message: err.message,
          hint: err.recoveryHint,
          code: err.code,
        });
        await loadDetail(true);
      } else {
        setErrorBanner({ message: 'Unexpected error communicating with the server.' });
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleGenerateAgenda() {
    await runAction('agenda', async () => {
      await api.generateAgenda(meeting.id);
    });
  }

  async function handleStartOrResume() {
    await runAction('status', async () => {
      if (meeting.status === 'paused') {
        await api.resumeMeeting(meeting.id);
      } else {
        await api.startMeeting(meeting.id);
      }
    });
  }

  async function handlePause() {
    roundAbortRef.current = true;
    setRoundRunning(false);
    await runAction('pause', async () => {
      await api.pauseMeeting(meeting.id);
    });
  }

  async function handleNextTurn(specificRole?: ExecutiveRoleId) {
    await runAction(specificRole ? `turn-${specificRole}` : 'turn', async () => {
      await api.runExecutiveTurn(meeting.id, specificRole);
    });
  }

  async function handleFullRound() {
    if (roundRunning) {
      roundAbortRef.current = true;
      setRoundRunning(false);
      return;
    }

    setErrorBanner(null);
    setRoundRunning(true);
    roundAbortRef.current = false;

    try {
      for (const roleId of meeting.attendees) {
        if (roundAbortRef.current) break;
        setBusyAction(`turn-${roleId}`);
        await api.runExecutiveTurn(meeting.id, roleId);
        await loadDetail(true);
        await onChanged();
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorBanner({
          message: err.message,
          hint: err.recoveryHint,
          code: err.code,
        });
        await loadDetail(true);
      } else {
        setErrorBanner({ message: 'Round stopped due to a server error.' });
      }
    } finally {
      setBusyAction(null);
      setRoundRunning(false);
      roundAbortRef.current = false;
    }
  }

  async function handleSendChairmanMessage(e: FormEvent) {
    e.preventDefault();
    const trimmed = chairmanMessage.trim();
    if (!trimmed) return;
    await runAction('chairman', async () => {
      await api.sendChairmanMessage(meeting.id, trimmed, targetRole);
      setChairmanMessage('');
    });
  }

  async function handleEndMeeting() {
    roundAbortRef.current = true;
    setRoundRunning(false);
    setBusyAction('end');
    setErrorBanner(null);
    try {
      const result = await api.endMeeting(meeting.id);
      setDetail(result);
      if (result.warnings && result.warnings.length > 0) {
        setWarnings(result.warnings);
      }
      setActiveTab('summary');
      await onChanged();
    } catch (err) {
      setErrorBanner({
        message: err instanceof ApiError ? err.message : 'Unable to end meeting cleanly.',
        hint: err instanceof ApiError ? err.recoveryHint : undefined,
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleProposalDecision(proposal: ProposalRecord, decision: 'approved' | 'rejected') {
    await runAction(`proposal-${proposal.id}`, async () => {
      await api.decideProposal(proposal.id, decision, proposalNotes[proposal.id]);
    });
  }

  async function handleTaskUpdate(taskId: string, status: TaskStatus) {
    await runAction(`task-${taskId}`, async () => {
      await api.updateTaskStatus(taskId, status);
    });
  }

  const pendingProposalsCount = proposals.filter((p) => p.status === 'pending').length;

  return (
    <div className="space-y-6">
      {/* Top Meeting Control Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-slate-700 capitalize">{meeting.status}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                {meeting.modelCallsUsed}/{meeting.maxModelCalls} model calls used
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">Max {meeting.maxResponseWords} words/turn</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{meeting.attendees.length} executives</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900 mt-1.5">{meeting.title}</h2>
            <p className="text-sm text-slate-600 mt-1 max-w-3xl">{meeting.purpose}</p>
            {meeting.agendaContext && (
              <p className="text-xs text-slate-500 mt-2 max-w-3xl">
                Context: {meeting.agendaContext}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isEnded && (
              <>
                <button
                  type="button"
                  disabled={Boolean(busyAction) || limitReached || !geminiConfigured}
                  onClick={handleGenerateAgenda}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  {busyAction === 'agenda'
                    ? 'Drafting Agenda...'
                    : meeting.proposedAgenda
                      ? 'Regenerate Agenda'
                      : 'Propose CEO Agenda'}
                </button>

                {meeting.status === 'active' ? (
                  <button
                    type="button"
                    disabled={Boolean(busyAction) && !roundRunning}
                    onClick={handlePause}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pause Meeting
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={handleStartOrResume}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {isPaused ? 'Resume Meeting' : 'Start Meeting'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={handleEndMeeting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5" />
                  {busyAction === 'end' ? 'Closing & Summarizing...' : 'End & Draft Minutes'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Alerts for unconfigured Gemini, model call limits, or action errors */}
        {!geminiConfigured && (
          <div className="mt-4 p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-950 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Gemini API not configured:</span> AI turns, agenda drafting, and automated minutes are disabled. Add <span className="font-mono-tabular">GEMINI_API_KEY</span> in Settings &gt; Secrets (or server <span className="font-mono-tabular">.env</span>).
            </div>
          </div>
        )}

        {limitReached && !isEnded && (
          <div className="mt-4 p-3.5 rounded-lg border border-amber-300 bg-amber-50 text-xs text-amber-950 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Per-meeting model call limit reached ({meeting.modelCallsUsed}/{meeting.maxModelCalls}):</span> Further Gemini API calls are stopped for cost safety. You may still review the transcript, decide pending proposals, or close the meeting.
            </div>
          </div>
        )}

        {errorBanner && (
          <div className="mt-4 p-3.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-900 flex items-start gap-2.5" role="alert">
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">{errorBanner.message}</div>
              {errorBanner.hint && <div className="mt-1 text-red-800">{errorBanner.hint}</div>}
            </div>
          </div>
        )}

        {warnings.length > 0 && (
          <div className="mt-4 p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 space-y-1">
            {warnings.map((w, idx) => (
              <div key={idx}>{w}</div>
            ))}
          </div>
        )}

        {/* Section Tabs */}
        <div className="mt-6 pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('transcript')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'transcript'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Deliberation ({transcript.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('summary')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'summary'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Summary & Minutes
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('proposals')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'proposals'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Proposals ({proposals.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('tasks')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'tasks'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tasks ({tasks.length})
            </button>
          </div>

          {pendingProposalsCount > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('proposals')}
              className="text-xs font-semibold text-amber-800 hover:underline whitespace-nowrap"
            >
              {pendingProposalsCount} proposal(s) awaiting Chairman approval
            </button>
          )}
        </div>
      </section>

      {/* Main Content Area */}
      {activeTab === 'transcript' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
          {/* Left 2 Columns: Transcript + Controls */}
          <div className="xl:col-span-2 space-y-4">
            {meeting.proposedAgenda && (
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs font-semibold text-slate-500">
                  CEO Proposed Agenda · {EMPLOYEE_BY_ROLE.CEO.name}
                </div>
                <pre className="mt-2 text-sm text-slate-800 whitespace-pre-wrap font-sans leading-relaxed">
                  {meeting.proposedAgenda}
                </pre>
              </div>
            )}

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Boardroom Transcript</h3>
                  <p className="text-xs text-slate-500">
                    Text-only deliberation · every turn is saved to SQLite immediately.
                  </p>
                </div>

                {!isEnded && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(busyAction) || isPaused || limitReached || !geminiConfigured}
                      onClick={() => handleNextTurn()}
                      className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {busyAction?.startsWith('turn') && !roundRunning
                        ? 'Generating Turn...'
                        : 'Run Next Executive Turn'}
                    </button>
                    <button
                      type="button"
                      disabled={
                        (!roundRunning && (Boolean(busyAction) || isPaused || limitReached || !geminiConfigured))
                      }
                      onClick={handleFullRound}
                      className="px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {roundRunning ? 'Stop Round' : `Run Full Round (${meeting.attendees.length})`}
                    </button>
                  </div>
                )}
              </div>

              {transcript.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  <p>No deliberation turns recorded yet.</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Start by proposing a CEO agenda, running an executive turn, or sending a Chairman prompt below.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {transcript.map((entry) => {
                    const isChairman = entry.speakerRole === 'CHAIRMAN';
                    return (
                      <article
                        key={entry.id}
                        className={`p-5 ${isChairman ? 'bg-slate-50' : 'bg-white'}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono-tabular text-slate-400">
                              #{entry.turnNumber}
                            </span>
                            <span className="font-bold text-slate-900">
                              {entry.speakerName}
                            </span>
                            <span className="text-slate-500">
                              {entry.speakerRole} · {ENTRY_TYPE_LABELS[entry.entryType] ?? entry.entryType}
                            </span>
                            {entry.stance && entry.stance !== 'neutral' && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span
                                  className={`font-semibold ${
                                    entry.stance === 'challenge' || entry.stance === 'concern'
                                      ? 'text-amber-700'
                                      : entry.stance === 'counterproposal'
                                        ? 'text-blue-700'
                                        : 'text-emerald-700'
                                  }`}
                                >
                                  {STANCE_LABELS[entry.stance] ?? entry.stance}
                                </span>
                              </>
                            )}
                          </div>
                          <time className="text-xs text-slate-400 font-mono-tabular">
                            {new Date(entry.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </time>
                        </div>
                        <div className="mt-2 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                          {entry.content}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {/* Chairman Message Composer */}
              {!isEnded && (
                <form
                  onSubmit={handleSendChairmanMessage}
                  className="p-5 border-t border-slate-200 bg-slate-50 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="chairman-msg-input" className="text-xs font-semibold text-slate-800">
                      Chairman Intervention / Question
                    </label>
                    <div className="flex items-center gap-2">
                      <label htmlFor="target-exec" className="text-xs text-slate-500">
                        Address to:
                      </label>
                      <select
                        id="target-exec"
                        value={targetRole}
                        onChange={(e) => setTargetRole(e.target.value as ExecutiveRoleId)}
                        className="text-xs bg-white border border-slate-300 rounded-md px-2.5 py-1 text-slate-800"
                      >
                        {meeting.attendees.map((roleId) => {
                          const emp = EMPLOYEE_BY_ROLE[roleId];
                          return (
                            <option key={roleId} value={roleId}>
                              {emp ? `${emp.shortTitle} (${emp.name})` : roleId}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      id="chairman-msg-input"
                      type="text"
                      value={chairmanMessage}
                      onChange={(e) => setChairmanMessage(e.target.value)}
                      disabled={Boolean(busyAction)}
                      placeholder="Ask a question, challenge an assumption, or direct the boardroom..."
                      className="flex-1 px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <button
                      type="submit"
                      disabled={Boolean(busyAction) || !chairmanMessage.trim()}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {busyAction === 'chairman' ? 'Sending...' : 'Send to Boardroom'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          {/* Right Rail: Invited Attendees + Live Proposals */}
          <aside className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-500" />
                <h3 className="text-xs font-bold text-slate-900">
                  Invited Executives ({meeting.attendees.length})
                </h3>
              </div>
              <div className="divide-y divide-slate-200">
                {meeting.attendees.map((roleId) => {
                  const emp = EMPLOYEE_BY_ROLE[roleId];
                  if (!emp) return null;
                  const turnCount = transcript.filter(
                    (t) => t.speakerRole === roleId && t.entryType === 'executive_turn'
                  ).length;
                  return (
                    <div key={roleId} className="px-5 py-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {emp.shortTitle} · {emp.name}
                        </div>
                        <div className="text-xs text-slate-500 font-mono-tabular">
                          {turnCount} turn{turnCount === 1 ? '' : 's'} recorded
                        </div>
                      </div>
                      {!isEnded && (
                        <button
                          type="button"
                          disabled={Boolean(busyAction) || isPaused || limitReached || !geminiConfigured}
                          onClick={() => handleNextTurn(roleId)}
                          className="px-2.5 py-1 text-xs font-medium border border-slate-200 hover:bg-slate-50 text-slate-700 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap shrink-0"
                        >
                          {busyAction === `turn-${roleId}` ? 'Speaking...' : 'Call On'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900">
                  Session Proposals ({proposals.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('proposals')}
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  Open Queue
                </button>
              </div>
              {proposals.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">
                  No formal Chairman approval proposals raised yet in this session.
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {proposals.slice(0, 4).map((p) => (
                    <div key={p.id} className="p-4 space-y-2">
                      <div className="text-xs text-slate-500">
                        {p.proposedByRole} · Status: <span className="font-semibold text-slate-800 capitalize">{p.status}</span>
                      </div>
                      <div className="text-xs font-semibold text-slate-900">{p.title}</div>
                      {p.status === 'pending' && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={Boolean(busyAction)}
                            onClick={() => handleProposalDecision(p, 'approved')}
                            className="px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyAction)}
                            onClick={() => handleProposalDecision(p, 'rejected')}
                            className="px-2.5 py-1 text-xs font-semibold text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-md whitespace-nowrap"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {activeTab === 'summary' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h3 className="text-base font-bold text-slate-900">CEO Closing Summary</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {EMPLOYEE_BY_ROLE.CEO.name} · Chief Executive Officer
              </p>
            </div>

            {!meeting.ceoSummary ? (
              <p className="text-sm text-slate-500">
                The CEO closing summary is generated automatically when you click "End & Draft Minutes".
              </p>
            ) : (
              <div className="space-y-5 text-sm text-slate-800">
                <p className="leading-relaxed">{meeting.ceoSummary.executiveSummary}</p>

                <div>
                  <h4 className="text-xs font-bold text-slate-900 mb-2">Key Proposals</h4>
                  {meeting.ceoSummary.keyProposals.length === 0 ? (
                    <p className="text-xs text-slate-500">None recorded.</p>
                  ) : (
                    <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700">
                      {meeting.ceoSummary.keyProposals.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-900 mb-2">Executive Disagreements</h4>
                  {meeting.ceoSummary.disagreements.length === 0 ? (
                    <p className="text-xs text-slate-500">No material disagreements noted.</p>
                  ) : (
                    <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700">
                      {meeting.ceoSummary.disagreements.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-900 mb-2">Identified Risks</h4>
                  {meeting.ceoSummary.identifiedRisks.length === 0 ? (
                    <p className="text-xs text-slate-500">None flagged.</p>
                  ) : (
                    <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700">
                      {meeting.ceoSummary.identifiedRisks.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-900 mb-2">Requested Chairman Approvals</h4>
                  {meeting.ceoSummary.requestedChairmanApprovals.length === 0 ? (
                    <p className="text-xs text-slate-500">No approvals requested.</p>
                  ) : (
                    <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700">
                      {meeting.ceoSummary.requestedChairmanApprovals.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h3 className="text-base font-bold text-slate-900">Company Secretary Minutes</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {EMPLOYEE_BY_ROLE.SECRETARY.name} · Official Corporate Record
              </p>
            </div>

            {!meeting.minutes ? (
              <p className="text-sm text-slate-500">
                Formal minutes and action items are drafted by the Company Secretary when the session ends.
              </p>
            ) : (
              <div className="space-y-5 text-sm text-slate-800">
                <div className="text-xs text-slate-500 font-mono-tabular">
                  Recorded {new Date(meeting.minutes.dateRecorded).toLocaleString()}
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-900 mb-1.5">Attendance</h4>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    {meeting.minutes.attendeesPresent.join(' · ')}
                  </p>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-900 mb-2">Agenda Covered</h4>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700">
                    {meeting.minutes.agendaCovered.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-900 mb-2">Key Discussions</h4>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700">
                    {meeting.minutes.keyDiscussions.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-900 mb-2">Decisions & Resolutions</h4>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700">
                    {meeting.minutes.decisionsRecorded.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-900 mb-2">Action Items Recorded</h4>
                  {meeting.minutes.actionItems.length === 0 ? (
                    <p className="text-xs text-slate-500">None recorded.</p>
                  ) : (
                    <ul className="space-y-2 text-xs text-slate-700">
                      {meeting.minutes.actionItems.map((item, i) => (
                        <li key={i} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50">
                          <div className="font-semibold text-slate-900">{item.title}</div>
                          <div className="text-slate-500 mt-0.5">
                            Owner: {item.ownerRole} · Priority: {item.priority}
                          </div>
                          {item.rationale && <div className="mt-1">{item.rationale}</div>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">Governance Notice: </span>
                  {meeting.minutes.governanceNote}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'proposals' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">Proposals Requiring Chairman Approval</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Approving or rejecting updates the governance record only. No financial transactions, external messages, or destructive operations are executed.
            </p>
          </div>

          {proposals.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">
              No proposals have been raised in this meeting yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {proposals.map((p) => (
                <div key={p.id} className="p-6 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-slate-500">
                        {p.proposedByRole} ({p.proposedByName}) · Category: {p.category} · Status:{' '}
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
                      <h4 className="text-base font-bold text-slate-900 mt-1">{p.title}</h4>
                    </div>
                  </div>

                  <p className="text-sm text-slate-700 leading-relaxed">{p.description}</p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3.5">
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
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                      <input
                        type="text"
                        value={proposalNotes[p.id] ?? ''}
                        onChange={(e) =>
                          setProposalNotes((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        placeholder="Optional Chairman decision note..."
                        className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900"
                      />
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() => handleProposalDecision(p, 'approved')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve Record
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() => handleProposalDecision(p, 'rejected')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 rounded-lg whitespace-nowrap"
                        >
                          <X className="w-3.5 h-3.5" />
                          Reject Record
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-slate-500">
                      Recorded {p.status} on{' '}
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
        </section>
      )}

      {activeTab === 'tasks' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">Session Internal Tasks</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Internal planning and review items suggested by executives. Agents cannot execute tasks outside this ledger.
            </p>
          </div>
          {tasks.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">No internal tasks recorded for this session.</div>
          ) : (
            <div className="divide-y divide-slate-200">
              {tasks.map((task) => (
                <div key={task.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="text-xs text-slate-500">
                      Owner: {task.ownerRole} ({task.ownerName}) · Priority: {task.priority} · Status:{' '}
                      <span className="font-semibold text-slate-800 capitalize">{task.status}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5">{task.title}</div>
                    <p className="text-xs text-slate-600 mt-1">{task.description}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {task.status === 'suggested' && (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => handleTaskUpdate(task.id, 'active')}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                      >
                        Activate
                      </button>
                    )}
                    {task.status === 'active' && (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => handleTaskUpdate(task.id, 'completed')}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                      >
                        Complete
                      </button>
                    )}
                    {task.status !== 'dismissed' && task.status !== 'completed' && (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => handleTaskUpdate(task.id, 'dismissed')}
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
        </section>
      )}
    </div>
  );
}
