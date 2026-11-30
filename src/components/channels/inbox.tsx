'use client';

import NextLink from 'next/link';
import { useState } from 'react';
import { Selector } from '@astryxdesign/core/Selector';
import type { ChannelInboxItem, MessagingChannel } from '@/contracts/channels';
import { messagingChannels } from '@/contracts/channels';
import { useResource } from '../client';
import { AsyncState, Empty } from '../ui';
import { channelNames, MessageLine } from './contact-panel';
import '@/styles/channels.css';

/** The inbox's SMS & WhatsApp view: the latest messages in both directions. Reply from the contact record. */
export function ChannelInbox() {
  const [channel, setChannel] = useState<MessagingChannel | 'all'>('all');
  const list = useResource<{ items: ChannelInboxItem[] }>(`/channels/messages${channel === 'all' ? '' : `?channel=${channel}`}`);
  return <div className="ov-stack-sm">
    <div className="ov-form-grid">
      <Selector label="Channel" size="sm" value={channel} onChange={value => setChannel((value as MessagingChannel | 'all') ?? 'all')}
        options={[{ value: 'all', label: 'SMS and WhatsApp' }, ...messagingChannels.map(value => ({ value, label: channelNames[value] }))]} />
    </div>
    {list.data ? list.data.items.length ? <ul className="ov-rows ov-channels-list" aria-label="SMS and WhatsApp messages">
      {list.data.items.map(item => <MessageLine key={item.id} message={item} contactName={item.contactName}>
        {item.contactId ? <NextLink href={`/crm/contacts/${item.contactId}`}>Open contact to reply</NextLink> : null}
      </MessageLine>)}
    </ul> : <Empty title="No SMS or WhatsApp messages yet" description="Texts you send from a contact record and replies from customers appear here." />
      : <AsyncState loading={list.loading} error={list.error} retry={list.refresh} />}
  </div>;
}
