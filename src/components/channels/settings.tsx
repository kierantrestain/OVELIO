'use client';

import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { MessagingProvider, ProviderStatus } from '@/contracts/channels';
import { api, date, useAction, useResource } from '../client';
import { AsyncState, ConfirmDialog, Feedback, FormActions, PageHeader, Panel, StatusBadge } from '../ui';
import '@/styles/channels.css';

type Field = { key: string; label: string; description: string; secret?: boolean; optional?: boolean };

const fields: Record<MessagingProvider, Field[]> = {
  twilio: [
    { key: 'accountSid', label: 'Account SID', description: 'Twilio console › Account info. Starts with AC.' },
    { key: 'authToken', label: 'Auth token', description: 'Signs Twilio’s webhooks and authorises sends.', secret: true },
    { key: 'sender', label: 'Sender', description: 'Your Twilio number in international format (+…) or a Messaging Service SID (MG…).' },
  ],
  whatsapp: [
    { key: 'phoneNumberId', label: 'Phone number ID', description: 'WhatsApp Manager › Phone numbers, or the API Setup page of your Meta app.' },
    { key: 'businessAccountId', label: 'WhatsApp Business Account ID', description: 'Optional, for reference.', optional: true },
    { key: 'accessToken', label: 'Access token', description: 'A system user token with whatsapp_business_messaging permission.', secret: true },
    { key: 'appSecret', label: 'App secret', description: 'Meta app › App settings › Basic. Checks the X-Hub-Signature-256 of each webhook.', secret: true },
    { key: 'verifyToken', label: 'Verify token', description: 'Any long random string. Enter the same value in the Meta webhook settings.', secret: true },
  ],
};

const descriptions: Record<MessagingProvider, string> = {
  twilio: 'Twilio Programmable Messaging. Texts are sent only to numbers with recorded SMS consent; STOP and START replies update it.',
  whatsapp: 'Meta WhatsApp Cloud API. Free-form replies only within 24 hours of the customer’s last message; otherwise an approved template.',
};

export function ChannelSettings() {
  const status = useResource<{ providers: ProviderStatus[] }>('/channels/settings');
  return <div className="ov-stack ov-channels">
    <PageHeader title="SMS & WhatsApp" description="Connect your own Twilio and WhatsApp Business accounts. Credentials are stored encrypted and never shown again." />
    {status.data ? <div className="ov-grid">
      {status.data.providers.map(provider => <ProviderPanel key={provider.provider} status={provider} onChanged={status.refresh} />)}
    </div> : <Panel><AsyncState loading={status.loading} error={status.error} retry={status.refresh} /></Panel>}
  </div>;
}

function ProviderPanel({ status, onChanged }: { status: ProviderStatus; onChanged: () => void }) {
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(fields[status.provider].map(field => [field.key, field.secret ? '' : status.settings[field.key] ?? ''])));
  const [confirm, setConfirm] = useState(false);
  const action = useAction();
  const saved = Boolean(status.updatedAt);
  const blocked = status.blockers.length > 0;
  return <Panel title={status.label} description={descriptions[status.provider]}
    action={<StatusBadge label={status.connected ? 'Connected' : 'Not connected'} tone={status.connected ? 'success' : 'warning'} />}>
    <div className="ov-stack-sm">
      {status.blockers.map(blocker => <Text key={blocker} color="secondary">{blocker}</Text>)}
      {saved ? <Text type="supporting" color="secondary">Saved {date(status.updatedAt!)}{status.secretsSaved.length ? ' · stored secrets are hidden; leave a secret blank to keep it' : ''}</Text> : null}
      <form className="ov-stack-sm" onSubmit={event => {
        event.preventDefault();
        void action.run(async () => {
          await api(`/channels/settings/${status.provider}`, 'PATCH', draft);
          setDraft(value => Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fields[status.provider].find(field => field.key === key)?.secret ? '' : item])));
          onChanged();
        }, `${status.label} saved.`);
      }}>
        {fields[status.provider].map(field => <TextInput key={field.key} label={field.label} description={field.description}
          type={field.secret ? 'password' : 'text'} autoComplete="off" isDisabled={blocked || action.busy}
          isRequired={!field.optional && !(field.secret && status.secretsSaved.includes(field.key))}
          isOptional={field.optional || (field.secret && status.secretsSaved.includes(field.key))}
          placeholder={field.secret && status.secretsSaved.includes(field.key) ? 'Saved' : undefined}
          value={draft[field.key] ?? ''} onChange={value => setDraft(current => ({ ...current, [field.key]: value }))} />)}
        <Feedback error={action.error} />
        <FormActions>
          {saved ? <Button label="Disconnect" isDisabled={action.busy} onClick={() => setConfirm(true)} /> : null}
          <Button type="submit" variant="primary" label={`Save ${status.label}`} isLoading={action.busy} isDisabled={blocked} />
        </FormActions>
      </form>
      {status.webhooks.length ? <div className="ov-stack-sm">
        <Text weight="semibold">{status.provider === 'twilio' ? 'Webhooks to set in the Twilio console' : 'Webhook to set in your Meta app'}</Text>
        {status.webhooks.map(hook => <Text key={hook.url} type="supporting" color="secondary">{hook.label}: <code className="ov-channels-code">{hook.url}</code></Text>)}
      </div> : null}
    </div>
    {confirm ? <ConfirmDialog title={`Disconnect ${status.label}?`} actionLabel="Disconnect" busy={action.busy}
      description="The saved credentials are deleted. Sends stop with a “not connected” reason and webhooks from the provider are refused."
      onClose={() => setConfirm(false)} onConfirm={() => void action.run(async () => {
        await api(`/channels/settings/${status.provider}`, 'DELETE');
        setConfirm(false);
        onChanged();
      }, `${status.label} disconnected.`)} /> : null}
  </Panel>;
}
