'use client';

// OVELIO 3.0 shell pieces (workstream A): the active workspace's sub-navigation, the "More in …" page list, keyboard
// shortcuts with their help dialog, and the admin's setup progress link.
import { Rocket } from 'lucide-react';
import NextLink from 'next/link';
import { useEffect, useRef } from 'react';
import { Kbd } from '@astryxdesign/core/Kbd';
import { Text } from '@astryxdesign/core/Text';
import type { SetupState } from '@/contracts/setup';
import { useResource } from './client';
import type { NavLeaf, Workspace } from './nav';
import { Modal } from './ui';

/** Every page of the active workspace, grouped, as a horizontal list that scrolls on narrow screens. */
export function Subnav({ workspace, leaves, activeHref }: { workspace: Workspace; leaves: NavLeaf[]; activeHref?: string }) {
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    // Keep the current page's tab in view on narrow screens.
    listRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeHref]);
  if (leaves.length < 2) return null;
  return <nav className="ov-subnav" aria-label={`${workspace.label} pages`}>
    <ul ref={listRef}>
      {leaves.map((item, index) => {
        const divider = index > 0 && item.group !== undefined && item.group !== leaves[index - 1].group;
        return <li key={item.href} data-divider={divider || undefined}>
          <NextLink href={item.href} aria-current={item.href === activeHref ? 'page' : undefined}>{item.label}</NextLink>
        </li>;
      })}
    </ul>
  </nav>;
}

/** "g then a key" jumps; the list is shown in the shortcuts dialog. */
export const goShortcuts: { key: string; label: string; href: string }[] = [
  { key: 'h', label: 'My work', href: '/my-work' },
  { key: 'c', label: 'Contacts', href: '/crm' },
  { key: 'l', label: 'Leads', href: '/crm/leads' },
  { key: 'd', label: 'Deals', href: '/sales' },
  { key: 't', label: 'Tasks', href: '/sales/tasks' },
  { key: 'i', label: 'Inbox', href: '/sales/inbox' },
  { key: 'n', label: 'Newsletters', href: '/marketing/emails' },
  { key: 'p', label: 'Landing pages', href: '/sites' },
  { key: 'r', label: 'Reports', href: '/analytics' },
  { key: 's', label: 'Settings', href: '/settings' },
];

function typing(target: EventTarget | null) {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) || Boolean(element.closest('[role="dialog"], [contenteditable="true"]'));
}

export function useShortcuts({ onPalette, onHelp, navigate }: { onPalette: () => void; onHelp: () => void; navigate: (href: string) => void }) {
  useEffect(() => {
    let pendingG = 0;
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onPalette();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
      if (event.key === '?') {
        event.preventDefault();
        onHelp();
        return;
      }
      if (event.key === '/') {
        event.preventDefault();
        onPalette();
        return;
      }
      if (event.key === 'g') {
        pendingG = Date.now();
        return;
      }
      if (pendingG && Date.now() - pendingG < 1200) {
        const match = goShortcuts.find(item => item.key === event.key.toLowerCase());
        pendingG = 0;
        if (match) {
          event.preventDefault();
          navigate(match.href);
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onPalette, onHelp, navigate]);
}

export function ShortcutsDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  if (!isOpen) return null;
  return <Modal title="Keyboard shortcuts" onClose={onClose}>
    <dl className="ov-shortcuts">
      <div><dt><Kbd keys="mod+k" /> or <Kbd keys="/" /></dt><dd>Search records, pages and actions</dd></div>
      <div><dt><Kbd keys="?" /></dt><dd>Show this list</dd></div>
      {goShortcuts.map(item => <div key={item.key}><dt><Kbd keys="g" /> then <Kbd keys={item.key} /></dt><dd>Go to {item.label}</dd></div>)}
      <div><dt><Kbd keys="esc" /></dt><dd>Close a dialog or drawer</dd></div>
    </dl>
    <Text type="supporting" color="secondary">Shortcuts are ignored while you type in a field.</Text>
  </Modal>;
}

/** Shown to admins until every essential step is done and the rest are done or skipped. */
export function SetupLink() {
  const state = useResource<SetupState>('/platform/setup');
  if (!state.data || state.data.complete) return null;
  return <NextLink href="/setup" className="ov-setup-link">
    <Rocket size={16} aria-hidden="true" />
    <span><strong>Finish setting up</strong><span>{state.data.done} of {state.data.total} done</span></span>
  </NextLink>;
}
