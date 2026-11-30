'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { ChannelConsentState, ChannelMessage, ChannelSendResult, ContactChannels, MessagingChannel } from '@/contracts/channels';
import { messagingChannels } from '@/contracts/channels';
import type { Tone } from '../ui';
import { api, date, useAction, useResource } from '../client';
import { useUser } from '../shell';
import { AsyncState, Feedback, FormActions, Modal, Panel, StatusBadge } from '../ui';
import '@/styles/channels.css';

export const channelNames: Record<MessagingChannel, string> = { sms: 'SMS', whatsapp: 'WhatsApp' };
const consentBadge: Record<ChannelConsentState['status'], [string, Tone]> = {
  opted_in: ['Opted in', 'success'], opted_out: ['Opted out', 'error'], none: ['No consent', 'neutral'],
};
const sendBadge: Record<ChannelMessage['status'], [string, Tone]> = {
  sent: ['Sent', 'success'], received: ['Received', 'info'], blocked: ['Blocked', 'error'], failed: ['Failed', 'error'],
  not_sent: ['Not sent', 'warning'], sending: ['Sending', 'neutral'],
};

export function MessageLine({ message, contactName, children }: { message: ChannelMessage; contactName?: string | null; children?: ReactNode }) {
  const [label, tone] = sendBadge[message.status];
  const who = message.direction === 'inbound' ? `From ${contactName ?? message.address}` : `To ${contactName ?? message.address}`;
  return <li>
    <span className="ov-actions">
      <Text weight="medium">{channelNames[message.channel]} · {who}</Text>
      <StatusBadge label={label} tone={tone} />
      {message.deliveryStatus ? <StatusBadge label={`Provider: ${message.deliveryStatus}`} tone={/failed|undelivered/.test(message.deliveryStatus) ? 'error' : 'neutral'} /> : null}
    </span>
    <Text type="supporting" color="secondary">{date(message.createdAt)}{message.statusReason && message.status !== 'sent' ? ` · ${message.statusReason}` : ''}
      {message.deliveryError ? ` · ${message.deliveryError}` : ''}</Text>
    <div className="ov-channels-body">{message.templateName ? `Template: ${message.templateName}` : message.body}</div>
    {children}
  </li>;
}

/** SMS and WhatsApp on the contact record: channel consent with evidence, the WhatsApp window, messages and a manual send. */
export function ContactChannelsPanel({ contactId }: { contactId: number }) {
  const user = useUser();
  const view = useResource<ContactChannels>(user.role === 'analyst' ? null : `/channels/contacts/${contactId}`);
  const [dialog, setDialog] = useState<'consent' | 'send' | null>(null);
  if (user.role === 'analyst') return null;
  const data = view.data;
  return <Panel title="SMS & WhatsApp" action={data?.phone ? <Button size="sm" label="Send text" onClick={() => setDialog('send')} /> : undefined}>
    {data ? <div className="ov-stack-sm">
      <Text>{data.phone ?? data.phoneProblem}</Text>
      {messagingChannels.map(channel => {
        const consent = data.consent[channel];
        const [label, tone] = consentBadge[consent.status];
        return <div key={channel} className="ov-channels-consent">
          <span className="ov-actions">
            <Text weight="medium">{channelNames[channel]} consent</Text>
            <StatusBadge label={label} tone={tone} />
            {!data.providers[channel].connected ? <StatusBadge label={`${data.providers[channel].label} not connected`} tone="warning" /> : null}
          </span>
          {consent.at ? <Text type="supporting" color="secondary">{consent.evidence} · {date(consent.at)}</Text> : null}
        </div>;
      })}
      <Text type="supporting" color="secondary">{data.whatsappWindowEndsAt
        ? `WhatsApp service window open until ${date(data.whatsappWindowEndsAt)}: free-form replies allowed.`
        : 'WhatsApp service window closed: only approved templates can be sent.'}</Text>
      {data.phone ? <div className="ov-actions"><Button size="sm" label="Record channel consent" onClick={() => setDialog('consent')} /></div> : null}
      {data.messages.length ? <ul className="ov-rows ov-channels-messages" aria-label="SMS and WhatsApp messages">
        {data.messages.slice(0, 15).map(message => <MessageLine key={message.id} message={message} />)}
      </ul> : <Text type="supporting" color="secondary">No SMS or WhatsApp messages with this contact yet.</Text>}
      {dialog === 'consent' ? <ConsentDialog contactId={contactId} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); view.refresh(); }} /> : null}
      {dialog === 'send' ? <SendDialog contactId={contactId} data={data} onClose={() => setDialog(null)} onSent={view.refresh} /> : null}
    </div> : <AsyncState loading={view.loading} error={view.error} retry={view.refresh} />}
  </Panel>;
}

function ConsentDialog({ contactId, onClose, onSaved }: { contactId: number; onClose: () => void; onSaved: () => void }) {
  const [channel, setChannel] = useState<MessagingChannel>('sms');
  const [status, setStatus] = useState<'opted_in' | 'opted_out'>('opted_in');
  const [evidence, setEvidence] = useState('');
  const action = useAction();
  return <Modal title="Record channel consent" onClose={onClose}>
    <form className="ov-stack-sm" onSubmit={event => {
      event.preventDefault();
      void action.run(async () => {
        await api(`/channels/contacts/${contactId}/consent`, 'POST', { channel, status, evidence });
        onSaved();
      }, 'Consent recorded.');
    }}>
      <Selector label="Channel" value={channel} onChange={value => setChannel((value as MessagingChannel) ?? 'sms')}
        options={messagingChannels.map(value => ({ value, label: channelNames[value] }))} />
      <Selector label="Consent" value={status} onChange={value => setStatus(value === 'opted_out' ? 'opted_out' : 'opted_in')}
        options={[{ value: 'opted_in', label: 'Opted in' }, { value: 'opted_out', label: 'Opted out' }]} />
      <TextArea label="Evidence" description="Where and when the contact agreed or asked to stop, for example “Ticked SMS updates on the booking form, 3 Nov”."
        value={evidence} onChange={setEvidence} isRequired />
      <Text type="supporting" color="secondary">Email consent is separate and does not change.</Text>
      <Feedback error={action.error} />
      <FormActions>
        <Button label="Cancel" onClick={onClose} />
        <Button type="submit" variant="primary" label="Record consent" isLoading={action.busy} isDisabled={evidence.trim().length < 3 || evidence.length > 500} />
      </FormActions>
    </form>
  </Modal>;
}

function SendDialog({ contactId, data, onClose, onSent }: { contactId: number; data: ContactChannels; onClose: () => void; onSent: () => void }) {
  const [channel, setChannel] = useState<MessagingChannel>('sms');
  const [body, setBody] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateLanguage, setTemplateLanguage] = useState('en');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [result, setResult] = useState<ChannelSendResult | null>(null);
  const action = useAction();
  const template = channel === 'whatsapp' && templateName.trim() !== '';
  const limit = channel === 'sms' ? 1600 : 4096;
  return <Modal title="Send a text message" onClose={onClose}>
    <form className="ov-stack-sm" onSubmit={event => {
      event.preventDefault();
      void action.run(async () => {
        const sent = await api<ChannelSendResult>(`/channels/contacts/${contactId}/send`, 'POST',
          { channel, body: template ? undefined : body, templateName: template ? templateName.trim() : undefined, templateLanguage, idempotencyKey: key });
        setResult(sent);
        setKey(crypto.randomUUID());
        if (sent.status === 'sent') setBody('');
        onSent();
      });
    }}>
      <Text type="supporting" color="secondary">To {data.phone}. Personalise with {'{{contact.first_name | there}}'}.</Text>
      <Selector label="Channel" value={channel} onChange={value => { setChannel((value as MessagingChannel) ?? 'sms'); setResult(null); }}
        options={messagingChannels.map(value => ({ value, label: `${channelNames[value]} · ${consentBadge[data.consent[value].status][0].toLowerCase()}` }))} />
      {channel === 'whatsapp' ? <>
        <Text type="supporting" color="secondary">{data.whatsappWindowEndsAt
          ? `The customer messaged recently, so free-form text is allowed until ${date(data.whatsappWindowEndsAt)}.`
          : 'More than 24 hours since the customer last messaged: enter an approved template.'}</Text>
        <TextInput label="Approved template name" description="As approved in WhatsApp Manager, for example order_update. Leave blank to send free-form text."
          value={templateName} onChange={setTemplateName} isOptional />
        {template ? <TextInput label="Template language" description="The language code the template was approved in, such as en or en_US."
          value={templateLanguage} onChange={setTemplateLanguage} isRequired /> : null}
      </> : null}
      {!template ? <TextArea label="Message" value={body} onChange={setBody} isRequired
        description={`${body.length} of ${limit} characters${channel === 'sms' && body.length > 160 ? ' · sent as several SMS segments' : ''}`} /> : null}
      {result ? <div className="ov-stack-sm" role="status">
        <StatusBadge label={sendBadge[result.status][0]} tone={sendBadge[result.status][1]} />
        <Text>{result.reason}</Text>
      </div> : null}
      <Feedback error={action.error} />
      <FormActions>
        <Button label="Close" onClick={onClose} />
        <Button type="submit" variant="primary" label={`Send ${channelNames[channel]}`} isLoading={action.busy}
          isDisabled={template ? !templateLanguage.trim() : !body.trim() || body.length > limit} />
      </FormActions>
    </form>
  </Modal>;
}
