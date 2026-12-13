import crypto from 'node:crypto';
import express from 'express';
import {
  claimInitialChairmanCredential,
  clearSessionCookie,
  getAuthStatus,
  getAuthenticatedUser,
  issueSessionCookie,
  isRequestHttps,
  requireChairmanAuth,
  verifyChairmanCredentials,
  verifyCsrfOrigin,
} from './auth.ts';
import {
  ALLOW_INSECURE_LOCAL_HTTP,
  DEFAULT_MAX_MODEL_CALLS_PER_MEETING,
  DEFAULT_MAX_RESPONSE_WORDS,
  GEMINI_MODEL,
  HARD_MAX_MODEL_CALLS_CAP,
  getGeminiApiKey,
  isProduction,
} from './config.ts';
import {
  appendTranscriptEntry,
  createMeeting,
  createProposal,
  createTask,
  decideProposal,
  getDashboardStats,
  getMeetingById,
  getMeetingDetail,
  getTranscriptByMeeting,
  listMeetings,
  listProposals,
  listTasks,
  refundModelCall,
  saveMeetingSummaryAndMinutes,
  setMeetingProposedAgenda,
  tryConsumeModelCall,
  updateMeetingStatus,
  updateTaskStatus,
} from './db.ts';
import {
  BoardroomAiError,
  generateCeoFinalSummary,
  generateChairmanAnswer,
  generateExecutiveTurn,
  generateProposedAgenda,
  generateSecretaryMinutes,
} from './gemini.ts';
import { DEFAULT_ATTENDEES, EMPLOYEE_BY_ROLE, EMPLOYEES } from '../src/shared/employees.ts';
import type { ExecutiveRoleId, ProposalStatus, TaskStatus } from '../src/shared/types.ts';

export const apiRouter = express.Router();

apiRouter.use(verifyCsrfOrigin);

function handleRouteError(res: express.Response, err: unknown): void {
  if (err instanceof BoardroomAiError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      recoveryHint: err.recoveryHint,
    });
    return;
  }
  console.error('[API Error]', err instanceof Error ? err.message : 'Unexpected server error');
  res.status(500).json({
    error: 'Internal server error.',
    code: 'INTERNAL_ERROR',
  });
}

// Public health check (contains zero secrets)
apiRouter.get('/health', (_req, res) => {
  const authStatus = getAuthStatus();
  res.json({
    status: 'ok',
    geminiConfigured: Boolean(getGeminiApiKey()),
    geminiModel: GEMINI_MODEL,
    authSource: authStatus.authSource,
  });
});

// Authentication routes
apiRouter.get('/auth/session', (req, res) => {
  const authStatus = getAuthStatus();
  const user = getAuthenticatedUser(req);
  res.json({
    authenticated: Boolean(user),
    username: user,
    setupRequired: authStatus.setupRequired,
    authSource: authStatus.authSource,
    geminiConfigured: Boolean(getGeminiApiKey()),
    geminiModel: GEMINI_MODEL,
    httpsRequiredWarning: isProduction && !ALLOW_INSECURE_LOCAL_HTTP && !isRequestHttps(req),
  });
});

apiRouter.post('/auth/setup', (req, res) => {
  const { username, password } = req.body as { username?: unknown; password?: unknown };
  if (typeof username !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Username and password are required.', code: 'INVALID_INPUT' });
    return;
  }

  const result = claimInitialChairmanCredential(username, password);
  if (!result.ok) {
    res.status(400).json({ error: result.error, code: 'SETUP_REJECTED' });
    return;
  }

  issueSessionCookie(req, res, username.trim());
  res.status(201).json({
    authenticated: true,
    username: username.trim(),
  });
});

apiRouter.post('/auth/login', (req, res) => {
  const { username, password } = req.body as { username?: unknown; password?: unknown };
  if (typeof username !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Username and password are required.', code: 'INVALID_INPUT' });
    return;
  }

  const verified = verifyChairmanCredentials(username, password);
  if (!verified.valid || !verified.canonicalUsername) {
    res.status(401).json({ error: 'Invalid Chairman credentials.', code: 'INVALID_CREDENTIALS' });
    return;
  }

  issueSessionCookie(req, res, verified.canonicalUsername);
  res.json({
    authenticated: true,
    username: verified.canonicalUsername,
  });
});

apiRouter.post('/auth/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ authenticated: false });
});

// All routes below require authenticated Chairman session
apiRouter.use(requireChairmanAuth);

apiRouter.get('/employees', (_req, res) => {
  res.json({ employees: EMPLOYEES });
});

apiRouter.get('/dashboard', (_req, res) => {
  res.json({
    stats: getDashboardStats(),
    recentMeetings: listMeetings().slice(0, 8),
    pendingProposals: listProposals('pending').slice(0, 12),
    tasks: listTasks('all').filter((t) => t.status === 'active' || t.status === 'suggested').slice(0, 15),
    geminiConfigured: Boolean(getGeminiApiKey()),
    geminiModel: GEMINI_MODEL,
    limits: {
      defaultMaxModelCalls: DEFAULT_MAX_MODEL_CALLS_PER_MEETING,
      hardMaxModelCalls: HARD_MAX_MODEL_CALLS_CAP,
      defaultMaxResponseWords: DEFAULT_MAX_RESPONSE_WORDS,
    },
  });
});

apiRouter.get('/meetings', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const allowed = ['draft', 'active', 'paused', 'ended'];
  const meetings = status && allowed.includes(status) ? listMeetings(status) : listMeetings();
  res.json({ meetings });
});

apiRouter.post('/meetings', (req, res) => {
  const body = req.body as {
    title?: unknown;
    purpose?: unknown;
    agendaContext?: unknown;
    attendees?: unknown;
    maxModelCalls?: unknown;
    maxResponseWords?: unknown;
  };

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const purpose = typeof body.purpose === 'string' ? body.purpose.trim() : '';
  const agendaContext = typeof body.agendaContext === 'string' ? body.agendaContext.trim() : '';

  if (title.length < 3 || title.length > 160) {
    res.status(400).json({ error: 'Meeting title must be 3 to 160 characters.', code: 'INVALID_TITLE' });
    return;
  }
  if (purpose.length < 5 || purpose.length > 1200) {
    res.status(400).json({ error: 'Meeting purpose must be 5 to 1200 characters.', code: 'INVALID_PURPOSE' });
    return;
  }

  let attendees: ExecutiveRoleId[] = DEFAULT_ATTENDEES;
  if (Array.isArray(body.attendees) && body.attendees.length > 0) {
    const valid = body.attendees.filter(
      (role): role is ExecutiveRoleId =>
        typeof role === 'string' && Boolean(EMPLOYEE_BY_ROLE[role as ExecutiveRoleId])
    );
    attendees = Array.from(new Set(valid));
  }
  if (attendees.length === 0) {
    res.status(400).json({ error: 'Select at least one executive attendee.', code: 'NO_ATTENDEES' });
    return;
  }

  const rawMaxCalls =
    typeof body.maxModelCalls === 'number'
      ? Math.floor(body.maxModelCalls)
      : DEFAULT_MAX_MODEL_CALLS_PER_MEETING;
  const maxModelCalls = Math.max(1, Math.min(HARD_MAX_MODEL_CALLS_CAP, rawMaxCalls));

  const rawMaxWords =
    typeof body.maxResponseWords === 'number'
      ? Math.floor(body.maxResponseWords)
      : DEFAULT_MAX_RESPONSE_WORDS;
  const maxResponseWords = Math.max(50, Math.min(450, rawMaxWords));

  const meeting = createMeeting({
    id: crypto.randomUUID(),
    title,
    purpose,
    agendaContext,
    attendees,
    maxModelCalls,
    maxResponseWords,
  });

  res.status(201).json({ meeting });
});

apiRouter.get('/meetings/:id', (req, res) => {
  const detail = getMeetingDetail(req.params.id);
  if (!detail) {
    res.status(404).json({ error: 'Meeting not found.', code: 'NOT_FOUND' });
    return;
  }
  res.json(detail);
});

apiRouter.post('/meetings/:id/agenda', async (req, res) => {
  try {
    const existing = getMeetingById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Meeting not found.', code: 'NOT_FOUND' });
      return;
    }
    if (existing.status === 'ended') {
      res.status(400).json({ error: 'Cannot generate agenda for an ended meeting.', code: 'MEETING_ENDED' });
      return;
    }
    if (!getGeminiApiKey()) {
      throw new BoardroomAiError(
        'GEMINI_NOT_CONFIGURED',
        503,
        'Gemini API is not configured on the server.',
        'Configure GEMINI_API_KEY in AI Studio Settings > Secrets or server .env before generating an agenda.'
      );
    }

    const quota = tryConsumeModelCall(existing.id);
    if (!quota.allowed) {
      res.status(429).json({
        error: `Model call limit reached (${existing.maxModelCalls}/${existing.maxModelCalls}). No further AI calls will be made for this meeting.`,
        code: 'MEETING_CALL_LIMIT_REACHED',
      });
      return;
    }

    let agendaResult: { agendaMarkdown: string; items: string[] };
    try {
      agendaResult = await generateProposedAgenda(existing);
    } catch (err) {
      refundModelCall(existing.id);
      throw err;
    }

    const updatedMeeting = setMeetingProposedAgenda(existing.id, agendaResult.agendaMarkdown);
    const ceo = EMPLOYEE_BY_ROLE.CEO;
    const entry = appendTranscriptEntry({
      id: crypto.randomUUID(),
      meetingId: existing.id,
      speakerRole: 'CEO',
      speakerName: ceo.name,
      speakerTitle: ceo.title,
      entryType: 'agenda',
      content: agendaResult.agendaMarkdown,
      stance: 'neutral',
      modelUsed: GEMINI_MODEL,
    });

    res.json({
      meeting: updatedMeeting,
      transcriptEntry: entry,
      items: agendaResult.items,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

apiRouter.post('/meetings/:id/start', (req, res) => {
  const meeting = getMeetingById(req.params.id);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found.', code: 'NOT_FOUND' });
    return;
  }
  if (meeting.status === 'ended') {
    res.status(400).json({ error: 'Ended meetings cannot be restarted.', code: 'MEETING_ENDED' });
    return;
  }
  const updated = updateMeetingStatus(meeting.id, 'active');
  res.json({ meeting: updated });
});

apiRouter.post('/meetings/:id/pause', (req, res) => {
  const meeting = getMeetingById(req.params.id);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found.', code: 'NOT_FOUND' });
    return;
  }
  if (meeting.status !== 'active') {
    res.status(400).json({ error: 'Only active meetings can be paused.', code: 'INVALID_STATE' });
    return;
  }
  const updated = updateMeetingStatus(meeting.id, 'paused');
  res.json({ meeting: updated });
});

apiRouter.post('/meetings/:id/resume', (req, res) => {
  const meeting = getMeetingById(req.params.id);
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found.', code: 'NOT_FOUND' });
    return;
  }
  if (meeting.status !== 'paused' && meeting.status !== 'draft') {
    res.status(400).json({ error: 'Only paused or draft meetings can be resumed.', code: 'INVALID_STATE' });
    return;
  }
  const updated = updateMeetingStatus(meeting.id, 'active');
  res.json({ meeting: updated });
});

function pickNextSpeaker(meeting: { attendees: ExecutiveRoleId[] }, transcript: ReturnType<typeof getTranscriptByMeeting>, requestedRole?: string): ExecutiveRoleId | null {
  if (requestedRole && meeting.attendees.includes(requestedRole as ExecutiveRoleId)) {
    return requestedRole as ExecutiveRoleId;
  }
  const turnEntries = transcript.filter((t) => t.entryType === 'executive_turn');
  if (turnEntries.length === 0) {
    return meeting.attendees[0] ?? null;
  }
  const lastSpeaker = turnEntries[turnEntries.length - 1].speakerRole as ExecutiveRoleId;
  const idx = meeting.attendees.indexOf(lastSpeaker);
  if (idx === -1) {
    return meeting.attendees[0] ?? null;
  }
  return meeting.attendees[(idx + 1) % meeting.attendees.length];
}

apiRouter.post('/meetings/:id/turn', async (req, res) => {
  try {
    const meeting = getMeetingById(req.params.id);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.', code: 'NOT_FOUND' });
      return;
    }
    if (meeting.status === 'ended') {
      res.status(400).json({ error: 'Meeting has ended.', code: 'MEETING_ENDED' });
      return;
    }
    if (meeting.status === 'paused') {
      res.status(400).json({ error: 'Meeting is paused. Resume the meeting before running turns.', code: 'MEETING_PAUSED' });
      return;
    }
    if (meeting.status === 'draft') {
      updateMeetingStatus(meeting.id, 'active');
    }

    if (!getGeminiApiKey()) {
      throw new BoardroomAiError(
        'GEMINI_NOT_CONFIGURED',
        503,
        'Gemini API is not configured on the server.',
        'Configure GEMINI_API_KEY in AI Studio Settings > Secrets or server .env before running executive turns.'
      );
    }

    const body = req.body as { roleId?: unknown };
    const requestedRole = typeof body?.roleId === 'string' ? body.roleId : undefined;
    const transcript = getTranscriptByMeeting(meeting.id);
    const nextRole = pickNextSpeaker(meeting, transcript, requestedRole);

    if (!nextRole || !EMPLOYEE_BY_ROLE[nextRole]) {
      res.status(400).json({ error: 'No valid invited attendee available for this turn.', code: 'NO_ATTENDEE' });
      return;
    }

    const quota = tryConsumeModelCall(meeting.id);
    if (!quota.allowed) {
      res.status(429).json({
        error: `Model call limit reached (${meeting.maxModelCalls}/${meeting.maxModelCalls}). Further AI turns are stopped for this meeting.`,
        code: 'MEETING_CALL_LIMIT_REACHED',
      });
      return;
    }

    const employee = EMPLOYEE_BY_ROLE[nextRole];
    const existingProposals = listProposals('all', meeting.id);

    let turnOutput;
    try {
      turnOutput = await generateExecutiveTurn(meeting, transcript, employee, existingProposals);
    } catch (err) {
      refundModelCall(meeting.id);
      throw err;
    }

    const transcriptEntry = appendTranscriptEntry({
      id: crypto.randomUUID(),
      meetingId: meeting.id,
      speakerRole: employee.roleId,
      speakerName: employee.name,
      speakerTitle: employee.title,
      entryType: 'executive_turn',
      content: turnOutput.content,
      stance: turnOutput.stance,
      modelUsed: GEMINI_MODEL,
    });

    let createdProposal = null;
    if (turnOutput.proposedProposal) {
      const duplicate = existingProposals.some(
        (p) => p.title.toLowerCase() === turnOutput.proposedProposal!.title.toLowerCase()
      );
      if (!duplicate) {
        createdProposal = createProposal({
          id: crypto.randomUUID(),
          meetingId: meeting.id,
          proposedByRole: employee.roleId,
          proposedByName: employee.name,
          title: turnOutput.proposedProposal.title,
          category: turnOutput.proposedProposal.category,
          description: turnOutput.proposedProposal.description,
          financialImpact: turnOutput.proposedProposal.financialImpact,
          riskAssessment: turnOutput.proposedProposal.riskAssessment,
        });
      }
    }

    let createdTask = null;
    if (turnOutput.suggestedTask) {
      const owner = EMPLOYEE_BY_ROLE[turnOutput.suggestedTask.ownerRole] ?? employee;
      createdTask = createTask({
        id: crypto.randomUUID(),
        meetingId: meeting.id,
        title: turnOutput.suggestedTask.title,
        description: turnOutput.suggestedTask.description,
        ownerRole: owner.roleId,
        ownerName: owner.name,
        priority: turnOutput.suggestedTask.priority,
        status: 'suggested',
      });
    }

    res.json({
      meeting: getMeetingById(meeting.id),
      transcriptEntry,
      createdProposal,
      createdTask,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

apiRouter.post('/meetings/:id/chairman-message', async (req, res) => {
  try {
    const meeting = getMeetingById(req.params.id);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.', code: 'NOT_FOUND' });
      return;
    }
    if (meeting.status === 'ended') {
      res.status(400).json({ error: 'Cannot send messages to an ended meeting.', code: 'MEETING_ENDED' });
      return;
    }
    if (meeting.status === 'draft') {
      updateMeetingStatus(meeting.id, 'active');
    }

    const body = req.body as { message?: unknown; targetRole?: unknown };
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (message.length < 2 || message.length > 2000) {
      res.status(400).json({ error: 'Message must be between 2 and 2000 characters.', code: 'INVALID_MESSAGE' });
      return;
    }

    const requestedTarget = typeof body.targetRole === 'string' ? (body.targetRole as ExecutiveRoleId) : 'CEO';
    const responder = EMPLOYEE_BY_ROLE[requestedTarget] ?? EMPLOYEE_BY_ROLE.CEO;

    // Record the Chairman's message immediately in SQLite
    const chairmanEntry = appendTranscriptEntry({
      id: crypto.randomUUID(),
      meetingId: meeting.id,
      speakerRole: 'CHAIRMAN',
      speakerName: 'Chairman',
      speakerTitle: 'Chairman of the Board',
      entryType: 'chairman_message',
      content: message,
      stance: null,
      modelUsed: null,
    });

    if (!getGeminiApiKey()) {
      res.status(503).json({
        error: 'Your message was recorded, but Gemini API is not configured so no executive reply could be generated.',
        code: 'GEMINI_NOT_CONFIGURED',
        recoveryHint: 'Configure GEMINI_API_KEY in AI Studio Settings > Secrets or server .env.',
        chairmanEntry,
        meeting: getMeetingById(meeting.id),
      });
      return;
    }

    const quota = tryConsumeModelCall(meeting.id);
    if (!quota.allowed) {
      res.status(429).json({
        error: `Your message was recorded, but the model call limit (${meeting.maxModelCalls}/${meeting.maxModelCalls}) has been reached.`,
        code: 'MEETING_CALL_LIMIT_REACHED',
        chairmanEntry,
        meeting: getMeetingById(meeting.id),
      });
      return;
    }

    const updatedTranscript = getTranscriptByMeeting(meeting.id);
    let replyText: string;
    try {
      replyText = await generateChairmanAnswer(meeting, updatedTranscript, responder, message);
    } catch (err) {
      refundModelCall(meeting.id);
      throw err;
    }

    const replyEntry = appendTranscriptEntry({
      id: crypto.randomUUID(),
      meetingId: meeting.id,
      speakerRole: responder.roleId,
      speakerName: responder.name,
      speakerTitle: responder.title,
      entryType: 'ceo_answer',
      content: replyText,
      stance: 'neutral',
      modelUsed: GEMINI_MODEL,
    });

    res.json({
      meeting: getMeetingById(meeting.id),
      chairmanEntry,
      replyEntry,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

apiRouter.post('/meetings/:id/end', async (req, res) => {
  try {
    const meeting = getMeetingById(req.params.id);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.', code: 'NOT_FOUND' });
      return;
    }
    if (meeting.status === 'ended') {
      res.json(getMeetingDetail(meeting.id));
      return;
    }

    const transcript = getTranscriptByMeeting(meeting.id);
    const existingProposals = listProposals('all', meeting.id);
    const warnings: string[] = [];

    let ceoSummary = null;
    let minutes = null;

    if (!getGeminiApiKey()) {
      updateMeetingStatus(meeting.id, 'ended');
      res.status(200).json({
        ...getMeetingDetail(meeting.id),
        warnings: [
          'Meeting closed without AI summary or minutes because GEMINI_API_KEY is not configured.',
        ],
      });
      return;
    }

    // 1. CEO Final Summary (1 model call)
    const ceoQuota = tryConsumeModelCall(meeting.id);
    if (!ceoQuota.allowed) {
      warnings.push(
        `Model call limit (${meeting.maxModelCalls}/${meeting.maxModelCalls}) was reached before generating the CEO closing summary.`
      );
    } else {
      try {
        const ceoResult = await generateCeoFinalSummary(meeting, transcript, existingProposals);
        ceoSummary = ceoResult.summary;

        for (const newProp of ceoResult.additionalProposals) {
          const dup = listProposals('all', meeting.id).some(
            (p) => p.title.toLowerCase() === newProp.title.toLowerCase()
          );
          if (!dup) {
            createProposal({
              id: crypto.randomUUID(),
              meetingId: meeting.id,
              proposedByRole: 'CEO',
              proposedByName: EMPLOYEE_BY_ROLE.CEO.name,
              title: newProp.title,
              category: newProp.category,
              description: newProp.description,
              financialImpact: newProp.financialImpact,
              riskAssessment: newProp.riskAssessment,
            });
          }
        }

        appendTranscriptEntry({
          id: crypto.randomUUID(),
          meetingId: meeting.id,
          speakerRole: 'CEO',
          speakerName: EMPLOYEE_BY_ROLE.CEO.name,
          speakerTitle: EMPLOYEE_BY_ROLE.CEO.title,
          entryType: 'summary',
          content: ceoSummary.executiveSummary,
          stance: 'neutral',
          modelUsed: GEMINI_MODEL,
        });
      } catch (err) {
        refundModelCall(meeting.id);
        warnings.push(
          err instanceof BoardroomAiError
            ? `CEO summary skipped: ${err.message}`
            : 'CEO summary skipped due to an upstream model error.'
        );
      }
    }

    // 2. Company Secretary Minutes & Action Items (1 model call)
    const secQuota = tryConsumeModelCall(meeting.id);
    if (!secQuota.allowed) {
      warnings.push(
        `Model call limit (${meeting.maxModelCalls}/${meeting.maxModelCalls}) was reached before generating Company Secretary minutes.`
      );
    } else {
      try {
        const refreshedTranscript = getTranscriptByMeeting(meeting.id);
        const refreshedProposals = listProposals('all', meeting.id);
        minutes = await generateSecretaryMinutes(
          meeting,
          refreshedTranscript,
          ceoSummary,
          refreshedProposals
        );

        const existingTasks = listTasks('all', meeting.id);
        for (const item of minutes.actionItems) {
          const dup = existingTasks.some(
            (t) => t.title.toLowerCase() === item.title.toLowerCase()
          );
          if (!dup) {
            const owner = EMPLOYEE_BY_ROLE[item.ownerRole] ?? EMPLOYEE_BY_ROLE.CEO;
            createTask({
              id: crypto.randomUUID(),
              meetingId: meeting.id,
              title: item.title,
              description: item.rationale || 'Action item recorded in meeting minutes.',
              ownerRole: owner.roleId,
              ownerName: owner.name,
              priority: item.priority,
              status: 'suggested',
            });
          }
        }

        appendTranscriptEntry({
          id: crypto.randomUUID(),
          meetingId: meeting.id,
          speakerRole: 'SECRETARY',
          speakerName: EMPLOYEE_BY_ROLE.SECRETARY.name,
          speakerTitle: EMPLOYEE_BY_ROLE.SECRETARY.title,
          entryType: 'minutes',
          content: `Formal minutes recorded with ${minutes.decisionsRecorded.length} decision record(s) and ${minutes.actionItems.length} action item(s).`,
          stance: 'neutral',
          modelUsed: GEMINI_MODEL,
        });
      } catch (err) {
        refundModelCall(meeting.id);
        warnings.push(
          err instanceof BoardroomAiError
            ? `Minutes generation skipped: ${err.message}`
            : 'Minutes generation skipped due to an upstream model error.'
        );
      }
    }

    saveMeetingSummaryAndMinutes(meeting.id, ceoSummary, minutes);

    res.json({
      ...getMeetingDetail(meeting.id),
      warnings,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Proposals routes (Approval changes recorded status ONLY)
apiRouter.get('/proposals', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'all';
  const meetingId = typeof req.query.meetingId === 'string' ? req.query.meetingId : undefined;
  const allowed: Array<ProposalStatus | 'all'> = ['all', 'pending', 'approved', 'rejected'];
  const normalizedStatus = allowed.includes(status as ProposalStatus | 'all') ? status : 'all';
  res.json({ proposals: listProposals(normalizedStatus, meetingId) });
});

apiRouter.patch('/proposals/:id', (req, res) => {
  const body = req.body as { status?: unknown; chairmanNote?: unknown };
  if (body.status !== 'approved' && body.status !== 'rejected') {
    res.status(400).json({ error: 'Status must be "approved" or "rejected".', code: 'INVALID_STATUS' });
    return;
  }
  const chairmanNote =
    typeof body.chairmanNote === 'string' && body.chairmanNote.trim().length > 0
      ? body.chairmanNote.trim().slice(0, 1000)
      : null;

  const updated = decideProposal(req.params.id, body.status, chairmanNote);
  if (!updated) {
    res.status(404).json({ error: 'Proposal not found.', code: 'NOT_FOUND' });
    return;
  }
  res.json({ proposal: updated });
});

// Internal Tasks routes
apiRouter.get('/tasks', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'all';
  const meetingId = typeof req.query.meetingId === 'string' ? req.query.meetingId : undefined;
  const allowed: Array<TaskStatus | 'all'> = ['all', 'suggested', 'active', 'completed', 'dismissed'];
  const normalizedStatus = allowed.includes(status as TaskStatus | 'all') ? status : 'all';
  res.json({ tasks: listTasks(normalizedStatus, meetingId) });
});

apiRouter.patch('/tasks/:id', (req, res) => {
  const body = req.body as { status?: unknown };
  const allowed: TaskStatus[] = ['suggested', 'active', 'completed', 'dismissed'];
  if (typeof body.status !== 'string' || !allowed.includes(body.status as TaskStatus)) {
    res.status(400).json({ error: 'Invalid task status.', code: 'INVALID_STATUS' });
    return;
  }
  const updated = updateTaskStatus(req.params.id, body.status as TaskStatus);
  if (!updated) {
    res.status(404).json({ error: 'Task not found.', code: 'NOT_FOUND' });
    return;
  }
  res.json({ task: updated });
});
