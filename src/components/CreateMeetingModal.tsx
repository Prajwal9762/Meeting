import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import { DEFAULT_ATTENDEES, EMPLOYEES } from '../shared/employees.ts';
import type { ExecutiveRoleId, MeetingRecord } from '../shared/types.ts';

interface CreateMeetingModalProps {
  open: boolean;
  defaultMaxCalls: number;
  hardMaxCalls: number;
  defaultMaxWords: number;
  onClose: () => void;
  onCreated: (meeting: MeetingRecord) => void;
}

export function CreateMeetingModal({
  open,
  defaultMaxCalls,
  hardMaxCalls,
  defaultMaxWords,
  onClose,
  onCreated,
}: CreateMeetingModalProps) {
  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState('');
  const [agendaContext, setAgendaContext] = useState('');
  const [attendees, setAttendees] = useState<ExecutiveRoleId[]>(DEFAULT_ATTENDEES);
  const [maxModelCalls, setMaxModelCalls] = useState(defaultMaxCalls);
  const [maxResponseWords, setMaxResponseWords] = useState(defaultMaxWords);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  function toggleAttendee(roleId: ExecutiveRoleId) {
    setAttendees((prev) =>
      prev.includes(roleId) ? prev.filter((r) => r !== roleId) : [...prev, roleId]
    );
  }

  function applyPreset(preset: 'full' | 'core' | 'finance_tech') {
    if (preset === 'full') {
      setAttendees(DEFAULT_ATTENDEES);
    } else if (preset === 'core') {
      setAttendees(['CEO', 'COO', 'CFO', 'CTO', 'CPO', 'ADVISOR', 'SECRETARY']);
    } else {
      setAttendees(['CEO', 'CFO', 'CTO', 'CSO', 'ADVISOR', 'SECRETARY']);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (attendees.length === 0) {
      setError('Select at least one executive attendee.');
      return;
    }
    setSubmitting(true);
    try {
      const { meeting } = await api.createMeeting({
        title,
        purpose,
        agendaContext,
        attendees,
        maxModelCalls,
        maxResponseWords,
      });
      setTitle('');
      setPurpose('');
      setAgendaContext('');
      onCreated(meeting);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create meeting.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-meeting-heading"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 id="create-meeting-heading" className="text-lg font-bold text-slate-900">
              Convene Boardroom Session
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure session scope, invited executives, and model usage caps.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800" role="alert">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="meeting-title" className="block text-xs font-medium text-slate-700 mb-1.5">
              Meeting Title
            </label>
            <input
              id="meeting-title"
              type="text"
              required
              minLength={3}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Q3 Capital Allocation & Enterprise Launch Review"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="meeting-purpose" className="block text-xs font-medium text-slate-700 mb-1.5">
              Meeting Purpose
            </label>
            <textarea
              id="meeting-purpose"
              required
              minLength={5}
              maxLength={1200}
              rows={2}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="State the core decision or strategic question for the executives to evaluate."
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="meeting-context" className="block text-xs font-medium text-slate-700 mb-1.5">
              Agenda Context & Constraints (Optional)
            </label>
            <textarea
              id="meeting-context"
              rows={3}
              value={agendaContext}
              onChange={(e) => setAgendaContext(e.target.value)}
              placeholder="Include relevant numbers, constraints, customer feedback, or specific options to weigh."
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-medium text-slate-700">
                Invited Executives ({attendees.length}/10)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPreset('full')}
                  className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  All 10 Roles
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('core')}
                  className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Core Committee
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('finance_tech')}
                  className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Finance & Tech
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {EMPLOYEES.map((emp) => {
                const selected = attendees.includes(emp.roleId);
                return (
                  <label
                    key={emp.roleId}
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                      selected
                        ? 'border-blue-600 bg-blue-50/40'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleAttendee(emp.roleId)}
                      className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">
                        {emp.shortTitle} · {emp.name}
                      </div>
                      <div className="text-xs text-slate-500 truncate">{emp.title}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
            <div>
              <label htmlFor="max-calls" className="block text-xs font-medium text-slate-700 mb-1">
                Max Gemini Model Calls (1–{hardMaxCalls})
              </label>
              <input
                id="max-calls"
                type="number"
                min={1}
                max={hardMaxCalls}
                value={maxModelCalls}
                onChange={(e) => setMaxModelCalls(Number(e.target.value) || defaultMaxCalls)}
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg text-slate-900"
              />
              <p className="text-xs text-slate-500 mt-1">
                Stops AI turns automatically when cap is reached.
              </p>
            </div>
            <div>
              <label htmlFor="max-words" className="block text-xs font-medium text-slate-700 mb-1">
                Max Response Length (Words)
              </label>
              <input
                id="max-words"
                type="number"
                min={50}
                max={450}
                value={maxResponseWords}
                onChange={(e) => setMaxResponseWords(Number(e.target.value) || defaultMaxWords)}
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg text-slate-900"
              />
              <p className="text-xs text-slate-500 mt-1">
                Guides executive conciseness per turn (50–450 words).
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {submitting ? 'Creating Session...' : 'Create Meeting'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
