import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SQLITE_DB_PATH } from './config.ts';
import type {
  CeoSummary,
  ExecutiveRoleId,
  ExecutiveStance,
  MeetingDetailResponse,
  MeetingMinutes,
  MeetingRecord,
  MeetingStatus,
  ProposalCategory,
  ProposalRecord,
  ProposalStatus,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  TranscriptEntry,
  TranscriptEntryType,
} from '../src/shared/types.ts';

const dbDir = path.dirname(SQLITE_DB_PATH);
fs.mkdirSync(dbDir, { recursive: true });

export const db = new DatabaseSync(SQLITE_DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS chairman_credentials (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS meetings (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    purpose TEXT NOT NULL,
    agenda_context TEXT NOT NULL,
    proposed_agenda TEXT,
    status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'ended')),
    attendees_json TEXT NOT NULL,
    max_model_calls INTEGER NOT NULL,
    model_calls_used INTEGER NOT NULL DEFAULT 0,
    max_response_words INTEGER NOT NULL,
    ceo_summary_json TEXT,
    minutes_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    ended_at TEXT
  );

  CREATE TABLE IF NOT EXISTS transcript_entries (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    turn_number INTEGER NOT NULL,
    speaker_role TEXT NOT NULL,
    speaker_name TEXT NOT NULL,
    speaker_title TEXT NOT NULL,
    entry_type TEXT NOT NULL,
    content TEXT NOT NULL,
    stance TEXT,
    model_used TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS proposals (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    proposed_by_role TEXT NOT NULL,
    proposed_by_name TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    financial_impact TEXT,
    risk_assessment TEXT,
    requires_chairman_approval INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    chairman_note TEXT,
    decided_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    owner_role TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
    status TEXT NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'active', 'completed', 'dismissed')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_transcript_meeting ON transcript_entries(meeting_id, turn_number);
  CREATE INDEX IF NOT EXISTS idx_proposals_meeting ON proposals(meeting_id, status);
  CREATE INDEX IF NOT EXISTS idx_tasks_meeting ON tasks(meeting_id, status);
`);

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface RawMeetingRow {
  id: string;
  title: string;
  purpose: string;
  agenda_context: string;
  proposed_agenda: string | null;
  status: string;
  attendees_json: string;
  max_model_calls: number;
  model_calls_used: number;
  max_response_words: number;
  ceo_summary_json: string | null;
  minutes_json: string | null;
  created_at: string;
  updated_at: string;
  ended_at: string | null;
}

function mapMeeting(row: RawMeetingRow): MeetingRecord {
  return {
    id: row.id,
    title: row.title,
    purpose: row.purpose,
    agendaContext: row.agenda_context,
    proposedAgenda: row.proposed_agenda,
    status: row.status as MeetingStatus,
    attendees: safeJsonParse<ExecutiveRoleId[]>(row.attendees_json, []),
    maxModelCalls: row.max_model_calls,
    modelCallsUsed: row.model_calls_used,
    maxResponseWords: row.max_response_words,
    ceoSummary: safeJsonParse<CeoSummary | null>(row.ceo_summary_json, null),
    minutes: safeJsonParse<MeetingMinutes | null>(row.minutes_json, null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
  };
}

interface RawTranscriptRow {
  id: string;
  meeting_id: string;
  turn_number: number;
  speaker_role: string;
  speaker_name: string;
  speaker_title: string;
  entry_type: string;
  content: string;
  stance: string | null;
  model_used: string | null;
  created_at: string;
}

function mapTranscript(row: RawTranscriptRow): TranscriptEntry {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    turnNumber: row.turn_number,
    speakerRole: row.speaker_role as ExecutiveRoleId | 'CHAIRMAN',
    speakerName: row.speaker_name,
    speakerTitle: row.speaker_title,
    entryType: row.entry_type as TranscriptEntryType,
    content: row.content,
    stance: (row.stance as ExecutiveStance | null) ?? null,
    modelUsed: row.model_used,
    createdAt: row.created_at,
  };
}

interface RawProposalRow {
  id: string;
  meeting_id: string;
  meeting_title?: string;
  proposed_by_role: string;
  proposed_by_name: string;
  title: string;
  category: string;
  description: string;
  financial_impact: string | null;
  risk_assessment: string | null;
  requires_chairman_approval: number;
  status: string;
  chairman_note: string | null;
  decided_at: string | null;
  created_at: string;
}

function mapProposal(row: RawProposalRow): ProposalRecord {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    meetingTitle: row.meeting_title,
    proposedByRole: row.proposed_by_role as ExecutiveRoleId,
    proposedByName: row.proposed_by_name,
    title: row.title,
    category: row.category as ProposalCategory,
    description: row.description,
    financialImpact: row.financial_impact,
    riskAssessment: row.risk_assessment,
    requiresChairmanApproval: row.requires_chairman_approval === 1,
    status: row.status as ProposalStatus,
    chairmanNote: row.chairman_note,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
  };
}

interface RawTaskRow {
  id: string;
  meeting_id: string;
  meeting_title?: string;
  title: string;
  description: string;
  owner_role: string;
  owner_name: string;
  priority: string;
  status: string;
  created_at: string;
  updated_at: string;
}

function mapTask(row: RawTaskRow): TaskRecord {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    meetingTitle: row.meeting_title,
    title: row.title,
    description: row.description,
    ownerRole: row.owner_role as ExecutiveRoleId,
    ownerName: row.owner_name,
    priority: row.priority as TaskPriority,
    status: row.status as TaskStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getClaimedCredential(): {
  username: string;
  passwordHash: string;
  salt: string;
} | null {
  const row = db
    .prepare('SELECT username, password_hash, salt FROM chairman_credentials WHERE id = 1')
    .get() as { username: string; password_hash: string; salt: string } | undefined;
  if (!row) return null;
  return {
    username: row.username,
    passwordHash: row.password_hash,
    salt: row.salt,
  };
}

export function saveClaimedCredential(
  username: string,
  passwordHash: string,
  salt: string
): boolean {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO chairman_credentials (id, username, password_hash, salt, created_at)
       VALUES (1, ?, ?, ?, ?)`
    )
    .run(username, passwordHash, salt, now);
  return result.changes > 0;
}

export function listMeetings(statusFilter?: string): MeetingRecord[] {
  const rows = statusFilter
    ? (db
        .prepare('SELECT * FROM meetings WHERE status = ? ORDER BY updated_at DESC')
        .all(statusFilter) as unknown as RawMeetingRow[])
    : (db
        .prepare('SELECT * FROM meetings ORDER BY updated_at DESC')
        .all() as unknown as RawMeetingRow[]);
  return rows.map(mapMeeting);
}

export function getMeetingById(id: string): MeetingRecord | null {
  const row = db
    .prepare('SELECT * FROM meetings WHERE id = ?')
    .get(id) as unknown as RawMeetingRow | undefined;
  return row ? mapMeeting(row) : null;
}

export function createMeeting(input: {
  id: string;
  title: string;
  purpose: string;
  agendaContext: string;
  attendees: ExecutiveRoleId[];
  maxModelCalls: number;
  maxResponseWords: number;
}): MeetingRecord {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO meetings (
      id, title, purpose, agenda_context, status, attendees_json,
      max_model_calls, model_calls_used, max_response_words, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'draft', ?, ?, 0, ?, ?, ?)`
  ).run(
    input.id,
    input.title,
    input.purpose,
    input.agendaContext,
    JSON.stringify(input.attendees),
    input.maxModelCalls,
    input.maxResponseWords,
    now,
    now
  );
  return getMeetingById(input.id)!;
}

export function updateMeetingStatus(id: string, status: MeetingStatus): MeetingRecord | null {
  const now = new Date().toISOString();
  const endedAt = status === 'ended' ? now : null;
  if (status === 'ended') {
    db.prepare(
      'UPDATE meetings SET status = ?, updated_at = ?, ended_at = COALESCE(ended_at, ?) WHERE id = ?'
    ).run(status, now, endedAt, id);
  } else {
    db.prepare('UPDATE meetings SET status = ?, updated_at = ? WHERE id = ?').run(status, now, id);
  }
  return getMeetingById(id);
}

export function setMeetingProposedAgenda(id: string, proposedAgenda: string): MeetingRecord | null {
  const now = new Date().toISOString();
  db.prepare('UPDATE meetings SET proposed_agenda = ?, updated_at = ? WHERE id = ?').run(
    proposedAgenda,
    now,
    id
  );
  return getMeetingById(id);
}

export function tryConsumeModelCall(meetingId: string): {
  allowed: boolean;
  meeting: MeetingRecord | null;
} {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE meetings
       SET model_calls_used = model_calls_used + 1, updated_at = ?
       WHERE id = ? AND model_calls_used < max_model_calls`
    )
    .run(now, meetingId);
  const meeting = getMeetingById(meetingId);
  return {
    allowed: result.changes > 0,
    meeting,
  };
}

export function refundModelCall(meetingId: string): void {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE meetings
     SET model_calls_used = CASE WHEN model_calls_used > 0 THEN model_calls_used - 1 ELSE 0 END,
         updated_at = ?
     WHERE id = ?`
  ).run(now, meetingId);
}

export function saveMeetingSummaryAndMinutes(
  meetingId: string,
  ceoSummary: CeoSummary | null,
  minutes: MeetingMinutes | null
): MeetingRecord | null {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE meetings
     SET ceo_summary_json = COALESCE(?, ceo_summary_json),
         minutes_json = COALESCE(?, minutes_json),
         status = 'ended',
         ended_at = COALESCE(ended_at, ?),
         updated_at = ?
     WHERE id = ?`
  ).run(
    ceoSummary ? JSON.stringify(ceoSummary) : null,
    minutes ? JSON.stringify(minutes) : null,
    now,
    now,
    meetingId
  );
  return getMeetingById(meetingId);
}

export function getTranscriptByMeeting(meetingId: string): TranscriptEntry[] {
  const rows = db
    .prepare('SELECT * FROM transcript_entries WHERE meeting_id = ? ORDER BY turn_number ASC, created_at ASC')
    .all(meetingId) as unknown as RawTranscriptRow[];
  return rows.map(mapTranscript);
}

export function appendTranscriptEntry(input: {
  id: string;
  meetingId: string;
  speakerRole: ExecutiveRoleId | 'CHAIRMAN';
  speakerName: string;
  speakerTitle: string;
  entryType: TranscriptEntryType;
  content: string;
  stance?: ExecutiveStance | null;
  modelUsed?: string | null;
}): TranscriptEntry {
  const maxRow = db
    .prepare('SELECT COALESCE(MAX(turn_number), 0) AS max_turn FROM transcript_entries WHERE meeting_id = ?')
    .get(input.meetingId) as { max_turn: number };
  const turnNumber = (maxRow?.max_turn ?? 0) + 1;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO transcript_entries (
      id, meeting_id, turn_number, speaker_role, speaker_name, speaker_title,
      entry_type, content, stance, model_used, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.meetingId,
    turnNumber,
    input.speakerRole,
    input.speakerName,
    input.speakerTitle,
    input.entryType,
    input.content,
    input.stance ?? null,
    input.modelUsed ?? null,
    now
  );

  db.prepare('UPDATE meetings SET updated_at = ? WHERE id = ?').run(now, input.meetingId);

  const row = db
    .prepare('SELECT * FROM transcript_entries WHERE id = ?')
    .get(input.id) as unknown as RawTranscriptRow;
  return mapTranscript(row);
}

export function createProposal(input: {
  id: string;
  meetingId: string;
  proposedByRole: ExecutiveRoleId;
  proposedByName: string;
  title: string;
  category: ProposalCategory;
  description: string;
  financialImpact?: string | null;
  riskAssessment?: string | null;
}): ProposalRecord {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO proposals (
      id, meeting_id, proposed_by_role, proposed_by_name, title, category,
      description, financial_impact, risk_assessment, requires_chairman_approval, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'pending', ?)`
  ).run(
    input.id,
    input.meetingId,
    input.proposedByRole,
    input.proposedByName,
    input.title,
    input.category,
    input.description,
    input.financialImpact ?? null,
    input.riskAssessment ?? null,
    now
  );

  const row = db
    .prepare(
      `SELECT p.*, m.title AS meeting_title
       FROM proposals p JOIN meetings m ON p.meeting_id = m.id
       WHERE p.id = ?`
    )
    .get(input.id) as unknown as RawProposalRow;
  return mapProposal(row);
}

export function listProposals(statusFilter?: string, meetingId?: string): ProposalRecord[] {
  const conditions: string[] = [];
  const params: string[] = [];

  if (statusFilter && statusFilter !== 'all') {
    conditions.push('p.status = ?');
    params.push(statusFilter);
  }
  if (meetingId) {
    conditions.push('p.meeting_id = ?');
    params.push(meetingId);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT p.*, m.title AS meeting_title
       FROM proposals p
       JOIN meetings m ON p.meeting_id = m.id
       ${whereClause}
       ORDER BY CASE WHEN p.status = 'pending' THEN 0 ELSE 1 END, p.created_at DESC`
    )
    .all(...params) as unknown as RawProposalRow[];

  return rows.map(mapProposal);
}

export function decideProposal(
  id: string,
  status: 'approved' | 'rejected',
  chairmanNote: string | null
): ProposalRecord | null {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE proposals
       SET status = ?, chairman_note = ?, decided_at = ?
       WHERE id = ?`
    )
    .run(status, chairmanNote, now, id);
  if (result.changes === 0) return null;

  const row = db
    .prepare(
      `SELECT p.*, m.title AS meeting_title
       FROM proposals p JOIN meetings m ON p.meeting_id = m.id
       WHERE p.id = ?`
    )
    .get(id) as unknown as RawProposalRow | undefined;
  return row ? mapProposal(row) : null;
}

export function createTask(input: {
  id: string;
  meetingId: string;
  title: string;
  description: string;
  ownerRole: ExecutiveRoleId;
  ownerName: string;
  priority: TaskPriority;
  status?: TaskStatus;
}): TaskRecord {
  const now = new Date().toISOString();
  const status = input.status ?? 'suggested';
  db.prepare(
    `INSERT INTO tasks (
      id, meeting_id, title, description, owner_role, owner_name,
      priority, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.meetingId,
    input.title,
    input.description,
    input.ownerRole,
    input.ownerName,
    input.priority,
    status,
    now,
    now
  );

  const row = db
    .prepare(
      `SELECT t.*, m.title AS meeting_title
       FROM tasks t JOIN meetings m ON t.meeting_id = m.id
       WHERE t.id = ?`
    )
    .get(input.id) as unknown as RawTaskRow;
  return mapTask(row);
}

export function listTasks(statusFilter?: string, meetingId?: string): TaskRecord[] {
  const conditions: string[] = [];
  const params: string[] = [];

  if (statusFilter && statusFilter !== 'all') {
    conditions.push('t.status = ?');
    params.push(statusFilter);
  }
  if (meetingId) {
    conditions.push('t.meeting_id = ?');
    params.push(meetingId);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT t.*, m.title AS meeting_title
       FROM tasks t
       JOIN meetings m ON t.meeting_id = m.id
       ${whereClause}
       ORDER BY t.updated_at DESC`
    )
    .all(...params) as unknown as RawTaskRow[];

  return rows.map(mapTask);
}

export function updateTaskStatus(id: string, status: TaskStatus): TaskRecord | null {
  const now = new Date().toISOString();
  const result = db
    .prepare('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?')
    .run(status, now, id);
  if (result.changes === 0) return null;

  const row = db
    .prepare(
      `SELECT t.*, m.title AS meeting_title
       FROM tasks t JOIN meetings m ON t.meeting_id = m.id
       WHERE t.id = ?`
    )
    .get(id) as unknown as RawTaskRow | undefined;
  return row ? mapTask(row) : null;
}

export function getMeetingDetail(id: string): MeetingDetailResponse | null {
  const meeting = getMeetingById(id);
  if (!meeting) return null;
  return {
    meeting,
    transcript: getTranscriptByMeeting(id),
    proposals: listProposals('all', id),
    tasks: listTasks('all', id),
  };
}

export function getDashboardStats() {
  const totalMeetings = (
    db.prepare('SELECT COUNT(*) AS count FROM meetings').get() as { count: number }
  ).count;
  const activeMeetings = (
    db.prepare("SELECT COUNT(*) AS count FROM meetings WHERE status IN ('active', 'paused')").get() as {
      count: number;
    }
  ).count;
  const pendingProposals = (
    db.prepare("SELECT COUNT(*) AS count FROM proposals WHERE status = 'pending'").get() as {
      count: number;
    }
  ).count;
  const activeTasks = (
    db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'active'").get() as {
      count: number;
    }
  ).count;
  const suggestedTasks = (
    db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'suggested'").get() as {
      count: number;
    }
  ).count;

  return {
    totalMeetings,
    activeMeetings,
    pendingProposals,
    activeTasks,
    suggestedTasks,
  };
}
