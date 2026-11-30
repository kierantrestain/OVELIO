// SMS (Twilio Programmable Messaging) and WhatsApp Business (Meta WhatsApp Cloud API) channels, CHN-10..17.

export const messagingChannels = ['sms', 'whatsapp'] as const;
export type MessagingChannel = (typeof messagingChannels)[number];
export type MessagingProvider = 'twilio' | 'whatsapp';

/** The outcome of a send, with the same meaning as the mailer's: only `sent` means the provider accepted it. */
export type ChannelSendStatus = 'sent' | 'blocked' | 'failed' | 'not_sent';
export type ChannelSendResult = { messageId: string; status: ChannelSendStatus; reason: string; duplicate: boolean };

export type ProviderStatus = {
  provider: MessagingProvider;
  channel: MessagingChannel;
  label: string;
  /** Credentials are saved and nothing blocks their use. */
  connected: boolean;
  /** What stops this deployment from connecting the provider (missing environment, preview mode). */
  blockers: string[];
  /** Non-secret settings: Twilio account SID and sender; WhatsApp phone-number id and business account id. */
  settings: Record<string, string>;
  /** Names of the secrets that are saved. Values are never returned. */
  secretsSaved: string[];
  /** Where to point the provider's webhooks. */
  webhooks: { label: string; url: string }[];
  updatedAt: string | null;
};

export type ChannelConsentState = {
  status: 'opted_in' | 'opted_out' | 'none';
  evidence: string;
  source: string;
  at: string | null;
};

export type ChannelMessage = {
  id: string;
  channel: MessagingChannel;
  direction: 'outbound' | 'inbound';
  /** Outbound: the send outcome. Inbound: `received`. */
  status: ChannelSendStatus | 'sending' | 'received';
  statusReason: string;
  /** The provider's latest delivery status from a signed callback, such as delivered, read or undelivered. */
  deliveryStatus: string | null;
  deliveryError: string | null;
  address: string;
  body: string;
  templateName: string | null;
  contactId: number | null;
  createdAt: string;
};

export type ContactChannels = {
  /** The contact's phone number in international format, or null when it has none or it cannot be read. */
  phone: string | null;
  phoneProblem: string | null;
  consent: Record<MessagingChannel, ChannelConsentState>;
  /** End of WhatsApp's 24-hour customer-service window, or null when it is closed. */
  whatsappWindowEndsAt: string | null;
  providers: Record<MessagingChannel, { connected: boolean; label: string }>;
  messages: ChannelMessage[];
};

export type ChannelInboxItem = ChannelMessage & { contactName: string | null };
