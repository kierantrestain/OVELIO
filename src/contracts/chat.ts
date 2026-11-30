// Website live chat (CRM lane, CHN-01..05). Shared by the console inbox, the public widget routes and tests.

export const chatStatuses = ['open', 'closed'] as const;
export type ChatStatus = (typeof chatStatuses)[number];
export const chatStatusLabels: Record<ChatStatus, string> = { open: 'Open', closed: 'Closed' };
export const chatConsentLabel = 'Email me news and offers. I can unsubscribe at any time.';

export type ChatSummary = {
  id: string;
  status: ChatStatus;
  visitorLabel: string;
  contactId: number | null;
  assignee: { id: string; name: string } | null;
  lastMessage: string;
  lastMessageAt: string;
  /** When the visitor's oldest unanswered message arrived, if the team owes a reply. */
  awaitingSince: string | null;
  firstResponseSeconds: number | null;
  createdAt: string;
  pageUrl: string | null;
};
export type ChatMessage = { id: string; author: 'visitor' | 'agent'; authorName: string | null; body: string; createdAt: string };
export type ChatDetail = ChatSummary & { origin: string; messages: ChatMessage[] };
export type ChatList = {
  items: ChatSummary[];
  enabled: boolean;
  /** Median time to the first team reply over the last 30 days. */
  medianFirstResponseSeconds: number | null;
};
export type ChatPatch = { status?: ChatStatus; assigneeId?: string | null };
export type ChatSettings = {
  enabled: boolean;
  showOnPages: boolean;
  greeting: string;
  offlineMessage: string;
  allowedOrigins: string[];
};

export type PublicChatConfig = { enabled: false } | {
  enabled: true; greeting: string; offlineMessage: string; online: boolean; consentLabel: string;
};
export type PublicChatMessage = { id: string; author: 'visitor' | 'team'; body: string; createdAt: string };
export type PublicChatState = { status: ChatStatus; emailSaved: boolean; messages: PublicChatMessage[] };
