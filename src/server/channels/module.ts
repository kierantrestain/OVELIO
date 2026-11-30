// SMS and WhatsApp channels (CHN-10..17): admin provider settings, per-contact channel consent, manual sends from the
// contact record and the channel view in the inbox. Workflow steps call sendSms / sendWhatsApp from ./messaging.
import { z } from 'zod';
import type { ChannelInboxItem, ContactChannels, MessagingProvider } from '@/contracts/channels';
import { messagingChannels } from '@/contracts/channels';
import { AppError } from '../config';
import { db } from '../db';
import { getContact, getContacts } from '../directory';
import { json, readBody } from '../http';
import type { LaneModule } from '../platform/types';
import { route } from '../routes/shared';
import {
  channelConsent, channelMessages, messageColumns, normalizePhone, recordChannelConsent, sendSms, sendWhatsApp, toChannelMessage,
  whatsappWindowEndsAt,
} from './messaging';
import { disconnectProvider, providerStatus, saveProvider } from './providers';

export { sendSms, sendWhatsApp } from './messaging';

const contactPath = /^channels\/contacts\/(\d{1,18})$/;
const contactId = (value: string) => z.coerce.number().int().min(1).parse(value);
const provider = (value: string) => z.enum(['twilio', 'whatsapp']).parse(value) as MessagingProvider;
const channel = z.enum(messagingChannels);

const consentInput = z.object({
  channel,
  status: z.enum(['opted_in', 'opted_out']),
  evidence: z.string().trim().min(3, 'Record where and when the contact gave or withdrew consent.').max(500),
});

const sendInput = z.object({
  channel,
  body: z.string().max(5000).optional(),
  templateName: z.string().trim().max(512).optional(),
  templateLanguage: z.string().trim().max(10).optional(),
  templateParameters: z.array(z.string().max(1024)).max(20).optional(),
  idempotencyKey: z.uuid().optional(),
});

const none = { status: 'none', evidence: '', source: '', at: null } as const;

export async function contactChannels(id: number): Promise<ContactChannels> {
  const contact = await getContact(id);
  if (!contact) throw new AppError(404, 'That contact was not found.');
  const phone = normalizePhone(contact.phone);
  const [sms, whatsapp, windowEnds, twilio, meta, messages] = await Promise.all([
    phone ? channelConsent('sms', phone) : none,
    phone ? channelConsent('whatsapp', phone) : none,
    phone ? whatsappWindowEndsAt(phone) : null,
    providerStatus('twilio'),
    providerStatus('whatsapp'),
    channelMessages({ contactId: id, address: phone, limit: 30 }),
  ]);
  return {
    phone,
    phoneProblem: phone ? null : contact.phone
      ? `${contact.phone} is not in international format. Edit the contact and add the country code, such as +44.`
      : 'This contact has no phone number. Add one in international format to message them.',
    consent: { sms, whatsapp },
    whatsappWindowEndsAt: windowEnds?.toISOString() ?? null,
    providers: { sms: { connected: twilio.connected, label: twilio.label }, whatsapp: { connected: meta.connected, label: meta.label } },
    messages,
  };
}

async function inbox(query: URLSearchParams): Promise<{ items: ChannelInboxItem[] }> {
  const filter = channel.optional().parse(query.get('channel') || undefined);
  const { rows } = await db.query<Parameters<typeof toChannelMessage>[0]>(
    `SELECT ${messageColumns} FROM channel_messages WHERE ($1::text IS NULL OR channel = $1) ORDER BY created_at DESC LIMIT 100`, [filter ?? null]);
  const messages = rows.map(toChannelMessage);
  const contacts = await getContacts(messages.map(item => item.contactId).filter((value): value is number => value != null).slice(0, 40));
  return { items: messages.map(item => ({ ...item, contactName: item.contactId != null ? contacts.get(item.contactId)?.name ?? null : null })) };
}

export const channelsModule: LaneModule = {
  name: 'channels',
  endpoints: [
    route('GET', /^channels\/settings$/, async () => ({ providers: await Promise.all([providerStatus('twilio'), providerStatus('whatsapp')]) }), 'admin'),
    route('PATCH', /^channels\/settings\/(twilio|whatsapp)$/, async ({ request, params, user }) =>
      saveProvider(provider(params[0]), await readBody(request, z.record(z.string(), z.unknown()), 16_384), user.id), 'admin'),
    route('DELETE', /^channels\/settings\/(twilio|whatsapp)$/, async ({ params, user }) => disconnectProvider(provider(params[0]), user.id), 'admin'),
    // Message bodies are conversations, readable like live chats by the team that sends (marketer and admin).
    route('GET', /^channels\/messages$/, async ({ query }) => inbox(query), 'marketer'),
    route('GET', contactPath, async ({ params }) => contactChannels(contactId(params[0])), 'marketer'),
    route('POST', /^channels\/contacts\/(\d{1,18})\/consent$/, async ({ request, params, user }) => {
      const id = contactId(params[0]);
      const input = await readBody(request, consentInput, 8192);
      const contact = await getContact(id);
      if (!contact) throw new AppError(404, 'That contact was not found.');
      const address = normalizePhone(contact.phone);
      if (!address) throw new AppError(400, 'Add a phone number in international format to this contact first.');
      await recordChannelConsent({ ...input, address, contactId: id, source: `console:${user.id}`, userId: user.id });
      return json(await contactChannels(id), 201);
    }, 'marketer'),
    route('POST', /^channels\/contacts\/(\d{1,18})\/send$/, async ({ request, params, user }) => {
      const id = contactId(params[0]);
      const input = await readBody(request, sendInput, 32_768);
      const common = { contactId: id, source: `sales:${user.id}`, createdBy: user.id, idempotencyKey: input.idempotencyKey ? `console:${input.idempotencyKey}` : undefined };
      const result = input.channel === 'sms'
        ? await sendSms({ ...common, body: input.body ?? '' })
        : await sendWhatsApp({ ...common, body: input.body, template: input.templateName
          ? { name: input.templateName, language: input.templateLanguage || 'en', parameters: input.templateParameters } : undefined });
      return json(result, result.status === 'sent' ? 201 : 200);
    }, 'marketer'),
  ],
  jobHandlers: {},
  async onPlatformEvent() {},
  async search() { return []; },
  async seedPreview() {},
};
