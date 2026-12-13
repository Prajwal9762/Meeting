export type ExecutiveRoleId =
  | 'CEO'
  | 'COO'
  | 'CTO'
  | 'CFO'
  | 'CMO'
  | 'CHRO'
  | 'CSO'
  | 'CPO'
  | 'SECRETARY'
  | 'ADVISOR';

export interface EmployeeProfile {
  roleId: ExecutiveRoleId;
  name: string;
  title: string;
  shortTitle: string;
  communicationStyle: string;
  responsibilities: string[];
  decisionAuthority: string;
  approvalConstraints: string;
  systemPersona: string;
}

export type MeetingStatus = 'draft' | 'active' | 'paused' | 'ended';

export type TranscriptEntryType =
  | 'agenda'
  | 'executive_turn'
  | 'chairman_message'
  | 'ceo_answer'
  | 'summary'
  | 'minutes';

export type ExecutiveStance =
  | 'support'
  | 'concern'
  | 'counterproposal'
  | 'challenge'
  | 'neutral';

export type ProposalCategory =
  | 'financial'
  | 'external_comms'
  | 'destructive'
  | 'strategic_decision'
  | 'operational';

export type ProposalStatus = 'pending' | 'approved' | 'rejected';

export type TaskPriority = 'high' | 'medium' | 'low';

export type TaskStatus = 'suggested' | 'active' | 'completed' | 'dismissed';

export interface CeoSummary {
  executiveSummary: string;
  keyProposals: string[];
  disagreements: string[];
  identifiedRisks: string[];
  requestedChairmanApprovals: string[];
  generatedAt: string;
}

export interface MeetingMinutes {
  meetingTitle: string;
  dateRecorded: string;
  attendeesPresent: string[];
  agendaCovered: string[];
  keyDiscussions: string[];
  decisionsRecorded: string[];
  actionItems: Array<{
    title: string;
    ownerRole: ExecutiveRoleId;
    priority: TaskPriority;
    rationale: string;
  }>;
  governanceNote: string;
  generatedAt: string;
}

export interface MeetingRecord {
  id: string;
  title: string;
  purpose: string;
  agendaContext: string;
  proposedAgenda: string | null;
  status: MeetingStatus;
  attendees: ExecutiveRoleId[];
  maxModelCalls: number;
  modelCallsUsed: number;
  maxResponseWords: number;
  ceoSummary: CeoSummary | null;
  minutes: MeetingMinutes | null;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
}

export interface TranscriptEntry {
  id: string;
  meetingId: string;
  turnNumber: number;
  speakerRole: ExecutiveRoleId | 'CHAIRMAN';
  speakerName: string;
  speakerTitle: string;
  entryType: TranscriptEntryType;
  content: string;
  stance: ExecutiveStance | null;
  modelUsed: string | null;
  createdAt: string;
}

export interface ProposalRecord {
  id: string;
  meetingId: string;
  meetingTitle?: string;
  proposedByRole: ExecutiveRoleId;
  proposedByName: string;
  title: string;
  category: ProposalCategory;
  description: string;
  financialImpact: string | null;
  riskAssessment: string | null;
  requiresChairmanApproval: boolean;
  status: ProposalStatus;
  chairmanNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface TaskRecord {
  id: string;
  meetingId: string;
  meetingTitle?: string;
  title: string;
  description: string;
  ownerRole: ExecutiveRoleId;
  ownerName: string;
  priority: TaskPriority;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
}

export interface MeetingDetailResponse {
  meeting: MeetingRecord;
  transcript: TranscriptEntry[];
  proposals: ProposalRecord[];
  tasks: TaskRecord[];
}

export interface DashboardResponse {
  stats: {
    totalMeetings: number;
    activeMeetings: number;
    pendingProposals: number;
    activeTasks: number;
    suggestedTasks: number;
  };
  recentMeetings: MeetingRecord[];
  pendingProposals: ProposalRecord[];
  tasks: TaskRecord[];
  geminiConfigured: boolean;
  geminiModel: string;
  limits: {
    defaultMaxModelCalls: number;
    hardMaxModelCalls: number;
    defaultMaxResponseWords: number;
  };
}

export interface AuthSessionResponse {
  authenticated: boolean;
  username: string | null;
  setupRequired: boolean;
  authSource: 'env' | 'claimed_local' | 'unconfigured';
  geminiConfigured: boolean;
  geminiModel: string;
  httpsRequiredWarning: boolean;
}
