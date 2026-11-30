'use client';

import NextLink from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { chatStatusLabels, chatStatuses } from '@/contracts/chat';
import type { ChatDetail, ChatList, ChatPatch, ChatSettings, ChatStatus, ChatSummary } from '@/contracts/chat';
import type { User } from '@/contracts';
import { api, date, duration, useAction, useResource } from '../client';
import { loadTeam, useUser } from '../shell';
import { AsyncState, Empty, Feedback, FormActions, Modal, SlideDrawer, Snippet, StatusBadge } from '../ui';

const chatId = /^[0-9a-f-]{36}$/;
const waited = (since: string) => duration((Date.now() - Date.parse(since)) / 1000);

/** Re-reads a resource on an interval while the view is open, so new visitor messages appear without a reload. */
function usePolling(refresh: () => void, everyMs: number) {
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') latest.current(); }, everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
}

export function LiveChatInbox({ initialChat }: { initialChat?: string }) {
  const user = useUser();
  const [status, setStatus] = useState<ChatStatus>('open');
  const [assignment, setAssignment] = useState('any');
  const [selected, setSelected] = useState<string | null>(initialChat && chatId.test(initialChat) ? initialChat : null);
  const [editing, setEditing] = useState(false);
  const list = useResource<ChatList>(`/sales/chats?status=${status}&assignment=${assignment}`);
  usePolling(list.refresh, 10_000);
  const data = list.data;

  return <div className="ov-stack-sm">
    <div className="ov-form-grid">
      <Selector label="Chat status" size="sm" value={status} onChange={value => setStatus((value as ChatStatus) ?? 'open')}
        options={chatStatuses.map(value => ({ value, label: chatStatusLabels[value] }))} />
      <Selector label="Chat assignment" size="sm" value={assignment} onChange={value => setAssignment(value ?? 'any')}
        options={[{ value: 'any', label: 'Anyone' }, { value: 'mine', label: 'Assigned to me' }, { value: 'unassigned', label: 'Unassigned' }]} />
    </div>
    {data ? <>
      <div className="ov-actions">
        <StatusBadge label={data.enabled ? 'Live chat on' : 'Live chat off'} tone={data.enabled ? 'success' : 'neutral'} />
        <Text type="supporting" color="secondary">Median first reply (30 days): {duration(data.medianFirstResponseSeconds)}</Text>
        {user.role === 'admin' ? <Button label="Chat settings" size="sm" onClick={() => setEditing(true)} /> : null}
      </div>
      {!data.enabled ? <Text type="supporting" color="secondary">
        {user.role === 'admin' ? 'Turn on live chat in Chat settings to show the widget on your websites.' : 'An administrator can turn on live chat for your websites.'}
      </Text> : null}
      {data.items.length ? <ul className="ov-rows" aria-label="Live chats">{data.items.map(item => <ChatRow key={item.id} item={item} open={() => setSelected(item.id)} />)}</ul>
        : <Empty title={status === 'open' ? 'No open chats' : 'No closed chats'}
          description={status === 'open' ? 'New website chats appear here as visitors write in.' : 'Closed chats appear here.'} />}
    </> : <AsyncState loading={list.loading} error={list.error} retry={list.refresh} />}
    {selected ? <ChatThread id={selected} user={user} onClose={() => setSelected(null)} onChanged={list.refresh} /> : null}
    {editing ? <ChatSettingsEditor onClose={() => setEditing(false)} onSaved={() => { setEditing(false); list.refresh(); }} /> : null}
  </div>;
}

function ChatRow({ item, open }: { item: ChatSummary; open: () => void }) {
  return <li>
    <span className="ov-stack-sm">
      <span className="ov-actions">
        <Text weight="semibold">{item.visitorLabel}</Text>
        {item.awaitingSince ? <StatusBadge label={`Waiting ${waited(item.awaitingSince)}`} tone="warning" /> : null}
      </span>
      <Text type="supporting" color="secondary">{item.assignee ? `Assigned to ${item.assignee.name}` : 'Unassigned'} · last message {date(item.lastMessageAt)}
        {item.firstResponseSeconds !== null ? ` · first reply in ${duration(item.firstResponseSeconds)}` : ''}</Text>
      <span style={{ overflowWrap: 'anywhere' }}>{item.lastMessage}</span>
    </span>
    <Button label={`Open chat with ${item.visitorLabel}`} size="sm" onClick={open} />
  </li>;
}

function ChatThread({ id, user, onClose, onChanged }: { id: string; user: User; onClose: () => void; onChanged: () => void }) {
  const chat = useResource<ChatDetail>(`/sales/chats/${id}`);
  usePolling(chat.refresh, 5000);
  const [team, setTeam] = useState<{ value: string; label: string }[]>([]);
  const [reply, setReply] = useState('');
  const action = useAction();
  useEffect(() => {
    loadTeam().then(members => setTeam(members.filter(member => member.role !== 'analyst').map(member => ({ value: member.id, label: member.name }))),
      () => setTeam([]));
  }, []);
  const detail = chat.data;
  const update = (input: ChatPatch, notice: string) => void action.run(async () => {
    await api(`/sales/chats/${id}`, 'PATCH', input);
    chat.refresh();
    onChanged();
  }, notice);

  return <SlideDrawer title={detail ? `Chat with ${detail.visitorLabel}` : 'Live chat'} subtitle={detail?.pageUrl ?? detail?.origin} onClose={onClose}>
    {detail ? <div className="ov-stack-sm">
      <div className="ov-actions">
        <StatusBadge label={chatStatusLabels[detail.status]} tone={detail.status === 'open' ? 'success' : 'neutral'} />
        {detail.awaitingSince ? <StatusBadge label={`Waiting ${waited(detail.awaitingSince)}`} tone="warning" /> : null}
        {detail.contactId ? <NextLink href={`/crm/contacts/${detail.contactId}`}>Open contact</NextLink>
          : <Text type="supporting" color="secondary">No email shared yet</Text>}
      </div>
      <Text type="supporting" color="secondary">Started {date(detail.createdAt)} · first reply {detail.firstResponseSeconds === null ? 'pending' : `in ${duration(detail.firstResponseSeconds)}`}</Text>
      <div className="ov-form-grid">
        <Selector label="Assigned to" value={detail.assignee?.id ?? 'unassigned'} isDisabled={action.busy}
          options={[{ value: 'unassigned', label: 'Unassigned' }, ...(detail.assignee && !team.some(option => option.value === detail.assignee?.id)
            ? [{ value: detail.assignee.id, label: detail.assignee.name }] : []), ...team]}
          onChange={value => update({ assigneeId: !value || value === 'unassigned' ? null : value }, 'Chat assignment updated.')} />
        {detail.assignee?.id !== user.id ? <Button label="Assign to me" size="sm" isDisabled={action.busy}
          onClick={() => update({ assigneeId: user.id }, 'Chat assigned to you.')} /> : null}
      </div>
      <ol className="ov-rows" aria-label="Chat messages">
        {detail.messages.map(message => <li key={message.id} style={{ display: 'block' }}>
          <Text type="supporting" color="secondary">{message.author === 'agent' ? message.authorName : detail.visitorLabel} · {date(message.createdAt)}</Text>
          <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{message.body}</div>
        </li>)}
      </ol>
      {detail.status === 'open' ? <form className="ov-stack-sm" onSubmit={event => {
        event.preventDefault();
        void action.run(async () => {
          await api(`/sales/chats/${id}/messages`, 'POST', { body: reply });
          setReply('');
          chat.refresh();
          onChanged();
        }, 'Reply sent.');
      }}>
        <TextArea label="Reply" description="The visitor sees replies in the chat widget, signed as the team." value={reply} onChange={setReply} />
        <FormActions>
          <Button label="Close chat" isDisabled={action.busy} onClick={() => update({ status: 'closed' }, 'Chat closed.')} />
          <Button type="submit" variant="primary" label="Send reply" isLoading={action.busy} isDisabled={!reply.trim() || reply.length > 2000} />
        </FormActions>
      </form> : <FormActions>
        <Button label="Reopen chat" isDisabled={action.busy} onClick={() => update({ status: 'open' }, 'Chat reopened.')} />
      </FormActions>}
      <Feedback error={action.error} />
    </div> : <AsyncState loading={chat.loading} error={chat.error} retry={chat.refresh} />}
  </SlideDrawer>;
}

function ChatSettingsEditor({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const current = useResource<ChatSettings>('/sales/chat-settings');
  return <Modal title="Chat settings" onClose={onClose} size="large">
    {current.data ? <SettingsForm initial={current.data} onClose={onClose} onSaved={onSaved} />
      : <AsyncState loading={current.loading} error={current.error} retry={current.refresh} />}
  </Modal>;
}

function SettingsForm({ initial, onClose, onSaved }: { initial: ChatSettings; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [origins, setOrigins] = useState(initial.allowedOrigins.join('\n'));
  const action = useAction();
  const embed = `<script src="${typeof window === 'undefined' ? '' : window.location.origin}/api/public/chat/widget.js" async></script>`;
  return <form className="ov-stack-sm" onSubmit={event => {
    event.preventDefault();
    void action.run(async () => {
      await api('/sales/chat-settings', 'PATCH', { ...draft, allowedOrigins: origins.split(/\s+/).filter(Boolean) });
      onSaved();
    }, 'Chat settings saved.');
  }}>
    <Switch label="Turn on live chat" value={draft.enabled} onChange={enabled => setDraft(value => ({ ...value, enabled }))} />
    <Switch label="Show on published landing pages" value={draft.showOnPages} onChange={showOnPages => setDraft(value => ({ ...value, showOnPages }))} />
    <TextArea label="Greeting" description="Shown while a teammate has had the chat inbox open in the last five minutes." value={draft.greeting}
      onChange={greeting => setDraft(value => ({ ...value, greeting }))} isRequired />
    <TextArea label="Offline message" description="Shown when nobody on the team is available." value={draft.offlineMessage}
      onChange={offlineMessage => setDraft(value => ({ ...value, offlineMessage }))} isRequired />
    <TextArea label="Allowed websites" description="One origin per line, such as https://www.example.com. OVELIO-hosted pages are always allowed."
      value={origins} onChange={setOrigins} />
    <Text weight="semibold">Embed code</Text>
    <Text type="supporting" color="secondary">Add this before the closing body tag on each allowed website.</Text>
    <Snippet code={embed} />
    <Feedback error={action.error} />
    <FormActions>
      <Button label="Cancel" onClick={onClose} />
      <Button type="submit" variant="primary" label="Save chat settings" isLoading={action.busy}
        isDisabled={!draft.greeting.trim() || !draft.offlineMessage.trim() || draft.greeting.length > 300 || draft.offlineMessage.length > 300} />
    </FormActions>
  </form>;
}
