import type {
  AuthSessionResponse,
  DashboardResponse,
  EmployeeProfile,
  ExecutiveRoleId,
  MeetingDetailResponse,
  MeetingRecord,
  ProposalRecord,
  TaskRecord,
  TaskStatus,
  TranscriptEntry,
} from '../shared/types.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly recoveryHint?: string;

  constructor(status: number, code: string, message: string, recoveryHint?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.recoveryHint = recoveryHint;
  }
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof data.code === 'string' ? data.code : 'REQUEST_FAILED',
      typeof data.error === 'string' ? data.error : `Request failed (${res.status})`,
      typeof data.recoveryHint === 'string' ? data.recoveryHint : undefined
    );
  }

  return data as T;
}

export const api = {
  getSession: () => apiFetch<AuthSessionResponse>('/api/auth/session'),

  setupChairman: (username: string, password: string) =>
    apiFetch<{ authenticated: boolean; username: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  login: (username: string, password: string) =>
    apiFetch<{ authenticated: boolean; username: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  logout: () =>
    apiFetch<{ authenticated: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  getEmployees: () => apiFetch<{ employees: EmployeeProfile[] }>('/api/employees'),

  getDashboard: () => apiFetch<DashboardResponse>('/api/dashboard'),

  getMeetings: (status?: string) =>
    apiFetch<{ meetings: MeetingRecord[] }>(
      status && status !== 'all' ? `/api/meetings?status=${encodeURIComponent(status)}` : '/api/meetings'
    ),

  createMeeting: (payload: {
    title: string;
    purpose: string;
    agendaContext: string;
    attendees: ExecutiveRoleId[];
    maxModelCalls: number;
    maxResponseWords: number;
  }) =>
    apiFetch<{ meeting: MeetingRecord }>('/api/meetings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getMeetingDetail: (id: string) =>
    apiFetch<MeetingDetailResponse>(`/api/meetings/${encodeURIComponent(id)}`),

  generateAgenda: (id: string) =>
    apiFetch<{
      meeting: MeetingRecord;
      transcriptEntry: TranscriptEntry;
      items: string[];
    }>(`/api/meetings/${encodeURIComponent(id)}/agenda`, {
      method: 'POST',
    }),

  startMeeting: (id: string) =>
    apiFetch<{ meeting: MeetingRecord }>(`/api/meetings/${encodeURIComponent(id)}/start`, {
      method: 'POST',
    }),

  pauseMeeting: (id: string) =>
    apiFetch<{ meeting: MeetingRecord }>(`/api/meetings/${encodeURIComponent(id)}/pause`, {
      method: 'POST',
    }),

  resumeMeeting: (id: string) =>
    apiFetch<{ meeting: MeetingRecord }>(`/api/meetings/${encodeURIComponent(id)}/resume`, {
      method: 'POST',
    }),

  runExecutiveTurn: (id: string, roleId?: ExecutiveRoleId) =>
    apiFetch<{
      meeting: MeetingRecord;
      transcriptEntry: TranscriptEntry;
      createdProposal: ProposalRecord | null;
      createdTask: TaskRecord | null;
    }>(`/api/meetings/${encodeURIComponent(id)}/turn`, {
      method: 'POST',
      body: JSON.stringify(roleId ? { roleId } : {}),
    }),

  sendChairmanMessage: (id: string, message: string, targetRole: ExecutiveRoleId = 'CEO') =>
    apiFetch<{
      meeting: MeetingRecord;
      chairmanEntry: TranscriptEntry;
      replyEntry: TranscriptEntry;
    }>(`/api/meetings/${encodeURIComponent(id)}/chairman-message`, {
      method: 'POST',
      body: JSON.stringify({ message, targetRole }),
    }),

  endMeeting: (id: string) =>
    apiFetch<MeetingDetailResponse & { warnings?: string[] }>(
      `/api/meetings/${encodeURIComponent(id)}/end`,
      {
        method: 'POST',
      }
    ),

  getProposals: (status = 'all') =>
    apiFetch<{ proposals: ProposalRecord[] }>(
      `/api/proposals?status=${encodeURIComponent(status)}`
    ),

  decideProposal: (id: string, status: 'approved' | 'rejected', chairmanNote?: string) =>
    apiFetch<{ proposal: ProposalRecord }>(`/api/proposals/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, chairmanNote }),
    }),

  getTasks: (status = 'all') =>
    apiFetch<{ tasks: TaskRecord[] }>(`/api/tasks?status=${encodeURIComponent(status)}`),

  updateTaskStatus: (id: string, status: TaskStatus) =>
    apiFetch<{ task: TaskRecord }>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
};
