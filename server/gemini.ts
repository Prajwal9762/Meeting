import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { GEMINI_MODEL, getGeminiApiKey } from './config.ts';
import { EMPLOYEE_BY_ROLE } from '../src/shared/employees.ts';
import type {
  CeoSummary,
  EmployeeProfile,
  ExecutiveRoleId,
  ExecutiveStance,
  MeetingMinutes,
  MeetingRecord,
  ProposalCategory,
  ProposalRecord,
  TaskPriority,
  TranscriptEntry,
} from '../src/shared/types.ts';

export class BoardroomAiError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly recoveryHint: string;

  constructor(code: string, statusCode: number, message: string, recoveryHint: string) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.recoveryHint = recoveryHint;
  }
}

function createGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new BoardroomAiError(
      'GEMINI_NOT_CONFIGURED',
      503,
      'Gemini API is not configured on the server.',
      'Add a valid GEMINI_API_KEY in AI Studio Settings > Secrets (or in your server .env file for VPS hosting), then retry.'
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function classifyGeminiError(err: unknown): BoardroomAiError {
  if (err instanceof BoardroomAiError) {
    return err;
  }

  const rawMessage = err instanceof Error ? err.message : String(err);
  const upper = rawMessage.toUpperCase();

  if (upper.includes('PERMISSION_DENIED') || upper.includes('API_KEY_INVALID') || upper.includes('403') || upper.includes('401')) {
    return new BoardroomAiError(
      'GEMINI_AUTH_ERROR',
      502,
      'Gemini API rejected the configured server API key.',
      'Check GEMINI_API_KEY in AI Studio Settings > Secrets or your server .env file and ensure the key is active.'
    );
  }

  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429') || upper.includes('QUOTA')) {
    return new BoardroomAiError(
      'GEMINI_QUOTA_EXCEEDED',
      429,
      'Gemini API quota or rate limit was exceeded.',
      'Wait briefly before retrying or verify your Gemini API billing/quota tier in Settings > Secrets.'
    );
  }

  if (upper.includes('NOT_FOUND') || upper.includes('404')) {
    return new BoardroomAiError(
      'GEMINI_MODEL_NOT_FOUND',
      502,
      `Configured Gemini model (${GEMINI_MODEL}) was not found or is unavailable.`,
      'Verify GEMINI_MODEL in server environment configuration (default: gemini-4-hydrogen).'
    );
  }

  return new BoardroomAiError(
    'GEMINI_UPSTREAM_ERROR',
    502,
    'Unable to reach Gemini API or received an invalid model response.',
    'Verify server internet connectivity and GEMINI_API_KEY configuration, then try again.'
  );
}

function isRetryableError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toUpperCase();
  if (
    msg.includes('API_KEY_INVALID') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('NOT_FOUND') ||
    msg.includes('400') ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('404')
  ) {
    return false;
  }
  return (
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('FETCH FAILED')
  );
}

async function callGeminiWithRetry<T>(fn: (ai: GoogleGenAI) => Promise<T>): Promise<T> {
  const ai = createGeminiClient();
  let lastError: unknown;
  const delays = [0, 1500, 3500];

  for (let i = 0; i < delays.length; i++) {
    if (delays[i] > 0) {
      await new Promise((resolve) => setTimeout(resolve, delays[i]));
    }
    try {
      return await fn(ai);
    } catch (err) {
      lastError = err;
      const msg = (err instanceof Error ? err.message : String(err)).toUpperCase();
      const isRateLimit = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
      if ((!isRetryableError(err) && !isRateLimit) || i === delays.length - 1) {
        throw classifyGeminiError(err);
      }
    }
  }

  throw classifyGeminiError(lastError);
}

function formatTranscriptContext(transcript: TranscriptEntry[], maxEntries = 24): string {
  if (transcript.length === 0) {
    return 'No statements recorded yet in this session.';
  }
  const slice = transcript.slice(-maxEntries);
  return slice
    .map(
      (entry) =>
        `[Turn ${entry.turnNumber} | ${entry.speakerRole} (${entry.speakerName}) | ${entry.entryType}${entry.stance ? ` | stance: ${entry.stance}` : ''}]: ${entry.content}`
    )
    .join('\n\n');
}

function formatAttendeesContext(attendees: ExecutiveRoleId[]): string {
  return attendees
    .map((roleId) => {
      const emp = EMPLOYEE_BY_ROLE[roleId];
      return emp ? `- ${emp.roleId}: ${emp.name} (${emp.title})` : `- ${roleId}`;
    })
    .join('\n');
}

export async function generateProposedAgenda(meeting: MeetingRecord): Promise<{
  agendaMarkdown: string;
  items: string[];
}> {
  const ceo = EMPLOYEE_BY_ROLE.CEO;
  return callGeminiWithRetry(async (ai) => {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Meeting Title: ${meeting.title}
Purpose: ${meeting.purpose}
Chairman Context: ${meeting.agendaContext || 'None provided.'}
Invited Executives:
${formatAttendeesContext(meeting.attendees)}

Draft a crisp, structured corporate boardroom agenda for this session.`,
      config: {
        systemInstruction: `${ceo.systemPersona}
You are opening a private boardroom meeting for the Chairman.
Propose 3 to 5 focused agenda items tailored to the invited executives, plus a brief opening framing note (2-3 sentences).
Keep total prose concise and within ${meeting.maxResponseWords} words.
Never claim authority to execute financial, external, or irreversible actions without Chairman approval.`,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            openingFrame: {
              type: Type.STRING,
              description: 'Brief 2-3 sentence CEO framing note for the Chairman and attendees.',
            },
            agendaItems: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  itemTitle: { type: Type.STRING },
                  leadRole: { type: Type.STRING },
                  keyQuestion: { type: Type.STRING },
                },
                required: ['itemTitle', 'leadRole', 'keyQuestion'],
              },
            },
          },
          required: ['openingFrame', 'agendaItems'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      openingFrame?: string;
      agendaItems?: Array<{ itemTitle: string; leadRole: string; keyQuestion: string }>;
    };

    const items = (parsed.agendaItems ?? []).map(
      (item, idx) => `${idx + 1}. ${item.itemTitle} (Lead: ${item.leadRole}) — ${item.keyQuestion}`
    );

    const agendaMarkdown = [
      parsed.openingFrame?.trim() || 'Proposed Boardroom Agenda:',
      '',
      ...items,
    ].join('\n');

    return { agendaMarkdown, items };
  });
}

export interface ExecutiveTurnOutput {
  content: string;
  stance: ExecutiveStance;
  proposedProposal: {
    title: string;
    category: ProposalCategory;
    description: string;
    financialImpact: string;
    riskAssessment: string;
  } | null;
  suggestedTask: {
    title: string;
    description: string;
    ownerRole: ExecutiveRoleId;
    priority: TaskPriority;
  } | null;
}

export async function generateExecutiveTurn(
  meeting: MeetingRecord,
  transcript: TranscriptEntry[],
  employee: EmployeeProfile,
  existingProposals: ProposalRecord[]
): Promise<ExecutiveTurnOutput> {
  const existingProposalTitles =
    existingProposals.length > 0
      ? existingProposals.map((p) => `- [${p.status}] ${p.title} (by ${p.proposedByRole})`).join('\n')
      : 'None yet.';

  const advisorInstruction =
    employee.roleId === 'ADVISOR'
      ? 'As Independent Advisor, deliberately test the weakest or most optimistic assumption made so far. Ask pointed questions and expose hidden risks.'
      : 'Engage directly with prior speakers by name/role. You may agree, disagree, challenge weak assumptions, or offer a concrete counterproposal from your domain lens.';

  return callGeminiWithRetry(async (ai) => {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Meeting Title: ${meeting.title}
Purpose: ${meeting.purpose}
Agenda Context: ${meeting.agendaContext || 'None.'}
Proposed Agenda:
${meeting.proposedAgenda || 'Not yet formalized.'}

Existing Proposals in This Meeting (do not duplicate these):
${existingProposalTitles}

Recent Transcript:
${formatTranscriptContext(transcript)}

Deliver your next boardroom turn as ${employee.name} (${employee.shortTitle}).`,
      config: {
        systemInstruction: `${employee.systemPersona}
Communication style: ${employee.communicationStyle}
Decision authority: ${employee.decisionAuthority}
Governance constraint: ${employee.approvalConstraints}

Rules for this turn:
1. Keep your main response under ${meeting.maxResponseWords} words.
2. ${advisorInstruction}
3. Stay strictly grounded in this meeting's purpose and transcript. Never invent fake execution results or claim an external email, payment, or code change was executed.
4. Only include a "proposedProposal" object when you are formally requesting Chairman approval for a concrete financial, external communications, destructive, strategic, or major operational decision (not for minor comments, and do not duplicate existing proposals).
5. Only include a "suggestedTask" object when a specific, concrete internal follow-up task is needed (internal planning/analysis only—no shell commands or external tool actions).
6. For "stance", choose one of: support, concern, counterproposal, challenge, neutral.`,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            response: { type: Type.STRING },
            stance: { type: Type.STRING },
            hasProposal: { type: Type.BOOLEAN },
            proposal: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                category: { type: Type.STRING },
                description: { type: Type.STRING },
                financialImpact: { type: Type.STRING },
                riskAssessment: { type: Type.STRING },
              },
              required: ['title', 'category', 'description', 'financialImpact', 'riskAssessment'],
            },
            hasTask: { type: Type.BOOLEAN },
            task: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                ownerRole: { type: Type.STRING },
                priority: { type: Type.STRING },
              },
              required: ['title', 'description', 'ownerRole', 'priority'],
            },
          },
          required: ['response', 'stance', 'hasProposal', 'hasTask'],
        },
      },
    });

    const raw = JSON.parse((response.text ?? '{}').trim()) as {
      response?: string;
      stance?: string;
      hasProposal?: boolean;
      proposal?: {
        title: string;
        category: string;
        description: string;
        financialImpact: string;
        riskAssessment: string;
      };
      hasTask?: boolean;
      task?: {
        title: string;
        description: string;
        ownerRole: string;
        priority: string;
      };
    };

    const allowedStances: ExecutiveStance[] = [
      'support',
      'concern',
      'counterproposal',
      'challenge',
      'neutral',
    ];
    const normalizedStance = allowedStances.includes(raw.stance as ExecutiveStance)
      ? (raw.stance as ExecutiveStance)
      : 'neutral';

    const allowedCategories: ProposalCategory[] = [
      'financial',
      'external_comms',
      'destructive',
      'strategic_decision',
      'operational',
    ];

    const proposedProposal =
      raw.hasProposal && raw.proposal && raw.proposal.title?.trim()
        ? {
            title: raw.proposal.title.trim().slice(0, 160),
            category: allowedCategories.includes(raw.proposal.category as ProposalCategory)
              ? (raw.proposal.category as ProposalCategory)
              : 'strategic_decision',
            description: raw.proposal.description.trim(),
            financialImpact: raw.proposal.financialImpact?.trim() || 'Unspecified',
            riskAssessment: raw.proposal.riskAssessment?.trim() || 'Pending assessment',
          }
        : null;

    const allowedPriorities: TaskPriority[] = ['high', 'medium', 'low'];
    const candidateOwner = raw.task?.ownerRole?.toUpperCase() as ExecutiveRoleId;
    const validOwnerRole: ExecutiveRoleId = EMPLOYEE_BY_ROLE[candidateOwner]
      ? candidateOwner
      : employee.roleId;

    const suggestedTask =
      raw.hasTask && raw.task && raw.task.title?.trim()
        ? {
            title: raw.task.title.trim().slice(0, 160),
            description: raw.task.description.trim(),
            ownerRole: validOwnerRole,
            priority: allowedPriorities.includes(raw.task.priority as TaskPriority)
              ? (raw.task.priority as TaskPriority)
              : 'medium',
          }
        : null;

    return {
      content: (raw.response ?? '').trim() || 'No comment recorded.',
      stance: normalizedStance,
      proposedProposal,
      suggestedTask,
    };
  });
}

export async function generateChairmanAnswer(
  meeting: MeetingRecord,
  transcript: TranscriptEntry[],
  responder: EmployeeProfile,
  chairmanMessage: string
): Promise<string> {
  return callGeminiWithRetry(async (ai) => {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Meeting Title: ${meeting.title}
Purpose: ${meeting.purpose}
Proposed Agenda:
${meeting.proposedAgenda || 'Not formalized.'}

Transcript So Far:
${formatTranscriptContext(transcript)}

The Chairman just addressed the boardroom:
"${chairmanMessage}"

Respond directly to the Chairman as ${responder.name} (${responder.title}).`,
      config: {
        systemInstruction: `${responder.systemPersona}
Communication style: ${responder.communicationStyle}
Governance constraint: ${responder.approvalConstraints}

Respond clearly and respectfully to the Chairman's inquiry or directive.
Keep your answer focused and under ${meeting.maxResponseWords} words.
If the Chairman asks for something requiring financial spend, external communication, destructive change, or major strategic sign-off, explicitly note that it must be logged/approved as a Chairman proposal and cannot be executed automatically.`,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const text = (response.text ?? '').trim();
    if (!text) {
      throw new BoardroomAiError(
        'GEMINI_EMPTY_RESPONSE',
        502,
        'Gemini returned an empty response.',
        'Retry sending your question or check model availability.'
      );
    }
    return text;
  });
}

export async function generateCeoFinalSummary(
  meeting: MeetingRecord,
  transcript: TranscriptEntry[],
  proposals: ProposalRecord[]
): Promise<{
  summary: CeoSummary;
  additionalProposals: Array<{
    title: string;
    category: ProposalCategory;
    description: string;
    financialImpact: string;
    riskAssessment: string;
  }>;
}> {
  const ceo = EMPLOYEE_BY_ROLE.CEO;
  return callGeminiWithRetry(async (ai) => {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Meeting Title: ${meeting.title}
Purpose: ${meeting.purpose}
Proposed Agenda:
${meeting.proposedAgenda || 'None'}

Recorded Proposals So Far:
${proposals.map((p) => `- [${p.status}] ${p.title} (${p.category}) by ${p.proposedByRole}: ${p.description}`).join('\n') || 'None'}

Full Session Transcript:
${formatTranscriptContext(transcript, 40)}

Deliver your formal CEO closing summary for the Chairman.`,
      config: {
        systemInstruction: `${ceo.systemPersona}
Summarize this boardroom meeting accurately based strictly on the transcript and recorded proposals.
Keep the executiveSummary narrative concise and under ${Math.max(meeting.maxResponseWords, 220)} words.
Identify real disagreements, concrete risks, and explicit Chairman approvals required.
Do NOT invent facts not discussed in the transcript.`,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executiveSummary: { type: Type.STRING },
            keyProposals: { type: Type.ARRAY, items: { type: Type.STRING } },
            disagreements: { type: Type.ARRAY, items: { type: Type.STRING } },
            identifiedRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
            requestedChairmanApprovals: { type: Type.ARRAY, items: { type: Type.STRING } },
            newPendingProposals: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  category: { type: Type.STRING },
                  description: { type: Type.STRING },
                  financialImpact: { type: Type.STRING },
                  riskAssessment: { type: Type.STRING },
                },
                required: ['title', 'category', 'description', 'financialImpact', 'riskAssessment'],
              },
            },
          },
          required: [
            'executiveSummary',
            'keyProposals',
            'disagreements',
            'identifiedRisks',
            'requestedChairmanApprovals',
            'newPendingProposals',
          ],
        },
      },
    });

    const raw = JSON.parse((response.text ?? '{}').trim()) as {
      executiveSummary?: string;
      keyProposals?: string[];
      disagreements?: string[];
      identifiedRisks?: string[];
      requestedChairmanApprovals?: string[];
      newPendingProposals?: Array<{
        title: string;
        category: string;
        description: string;
        financialImpact: string;
        riskAssessment: string;
      }>;
    };

    const allowedCategories: ProposalCategory[] = [
      'financial',
      'external_comms',
      'destructive',
      'strategic_decision',
      'operational',
    ];

    const additionalProposals = (raw.newPendingProposals ?? [])
      .filter((p) => p.title?.trim())
      .map((p) => ({
        title: p.title.trim().slice(0, 160),
        category: allowedCategories.includes(p.category as ProposalCategory)
          ? (p.category as ProposalCategory)
          : 'strategic_decision',
        description: p.description.trim(),
        financialImpact: p.financialImpact?.trim() || 'Unspecified',
        riskAssessment: p.riskAssessment?.trim() || 'Pending Chairman review',
      }));

    return {
      summary: {
        executiveSummary: raw.executiveSummary?.trim() || 'No summary generated.',
        keyProposals: raw.keyProposals ?? [],
        disagreements: raw.disagreements ?? [],
        identifiedRisks: raw.identifiedRisks ?? [],
        requestedChairmanApprovals: raw.requestedChairmanApprovals ?? [],
        generatedAt: new Date().toISOString(),
      },
      additionalProposals,
    };
  });
}

export async function generateSecretaryMinutes(
  meeting: MeetingRecord,
  transcript: TranscriptEntry[],
  ceoSummary: CeoSummary | null,
  proposals: ProposalRecord[]
): Promise<MeetingMinutes> {
  const secretary = EMPLOYEE_BY_ROLE.SECRETARY;
  return callGeminiWithRetry(async (ai) => {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Meeting Title: ${meeting.title}
Purpose: ${meeting.purpose}
Attendees: ${meeting.attendees.join(', ')}
Proposed Agenda:
${meeting.proposedAgenda || 'None'}

CEO Summary:
${ceoSummary ? ceoSummary.executiveSummary : 'Not available'}

Proposals:
${proposals.map((p) => `- [${p.status}] ${p.title} (${p.category})`).join('\n') || 'None'}

Transcript:
${formatTranscriptContext(transcript, 40)}

Produce formal corporate boardroom minutes and concrete internal action items.`,
      config: {
        systemInstruction: `${secretary.systemPersona}
Record accurate, impartial boardroom minutes grounded strictly in the session transcript.
All action items must be internal tasks only (no shell execution, external messaging, or automated transactions).
Any financial, external, or major strategic commitments must be marked as awaiting explicit Chairman approval.`,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            agendaCovered: { type: Type.ARRAY, items: { type: Type.STRING } },
            keyDiscussions: { type: Type.ARRAY, items: { type: Type.STRING } },
            decisionsRecorded: { type: Type.ARRAY, items: { type: Type.STRING } },
            actionItems: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  ownerRole: { type: Type.STRING },
                  priority: { type: Type.STRING },
                  rationale: { type: Type.STRING },
                },
                required: ['title', 'ownerRole', 'priority', 'rationale'],
              },
            },
            governanceNote: { type: Type.STRING },
          },
          required: [
            'agendaCovered',
            'keyDiscussions',
            'decisionsRecorded',
            'actionItems',
            'governanceNote',
          ],
        },
      },
    });

    const raw = JSON.parse((response.text ?? '{}').trim()) as {
      agendaCovered?: string[];
      keyDiscussions?: string[];
      decisionsRecorded?: string[];
      actionItems?: Array<{
        title: string;
        ownerRole: string;
        priority: string;
        rationale: string;
      }>;
      governanceNote?: string;
    };

    const allowedPriorities: TaskPriority[] = ['high', 'medium', 'low'];

    return {
      meetingTitle: meeting.title,
      dateRecorded: new Date().toISOString(),
      attendeesPresent: meeting.attendees.map((role) => {
        const emp = EMPLOYEE_BY_ROLE[role];
        return emp ? `${emp.name} (${emp.shortTitle})` : role;
      }),
      agendaCovered: raw.agendaCovered ?? [],
      keyDiscussions: raw.keyDiscussions ?? [],
      decisionsRecorded: raw.decisionsRecorded ?? [],
      actionItems: (raw.actionItems ?? []).map((item) => {
        const roleUpper = item.ownerRole?.toUpperCase() as ExecutiveRoleId;
        return {
          title: item.title.trim().slice(0, 160),
          ownerRole: EMPLOYEE_BY_ROLE[roleUpper] ? roleUpper : 'CEO',
          priority: allowedPriorities.includes(item.priority as TaskPriority)
            ? (item.priority as TaskPriority)
            : 'medium',
          rationale: item.rationale?.trim() || '',
        };
      }),
      governanceNote:
        raw.governanceNote?.trim() ||
        'All financial, external communication, destructive, and major strategic proposals remain pending explicit Chairman approval.',
      generatedAt: new Date().toISOString(),
    };
  });
}
