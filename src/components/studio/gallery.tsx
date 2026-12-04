'use client';

// Marketing › Templates: the template gallery, My designs and Saved blocks. Templates filter by industry, use case,
// layout and search (name, description, tags), and can be starred as favourites on this device. "Create newsletter"
// opens a new campaign draft from the template; "Edit design" creates a design and opens the studio.
// Global Create → Email lands here with ?create=email.
import { Archive, Copy, Eye, FilePlus2, Mail, PenLine, Search, Send, Star } from 'lucide-react';
import NextLink from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { DesignSummary, EmailTemplateSummary } from '@/contracts/studio';
import { api, date, request, useAction, useResource } from '../client';
import { StarterKits } from './starter-kits';
import { filterTemplates } from './template-filters';
import { AsyncState, ConfirmDialog, Empty, Feedback, FormActions, Modal, PageHeader, StatusBadge, Tabs } from '../ui';
import { DeviceToggle, EmailFrame } from './common';
import '@/styles/studio.css';
import '@/styles/templates.css';

const tabs = ['Templates', 'Campaign kits', 'My designs', 'Saved blocks'] as const;
type Tab = typeof tabs[number];
const PAGE = 36;
const favouritesKey = 'ovelio:template-favourites';

/** Favourite template keys, kept in this browser only. Storage may be unavailable (private mode), so every access is
 * guarded and favourites then last for the visit. */
let memoryFavourites = '[]';
const favouriteListeners = new Set<() => void>();
function readFavourites(): string {
  try { return window.localStorage.getItem(favouritesKey) ?? memoryFavourites; } catch { return memoryFavourites; }
}
function subscribeFavourites(listener: () => void) {
  favouriteListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => { favouriteListeners.delete(listener); window.removeEventListener('storage', listener); };
}
function useFavourites() {
  const raw = useSyncExternalStore(subscribeFavourites, readFavourites, () => '[]');
  const keys = useMemo(() => {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
    } catch { return []; }
  }, [raw]);
  function toggle(key: string) {
    const next = JSON.stringify(keys.includes(key) ? keys.filter(item => item !== key) : [...keys, key]);
    memoryFavourites = next;
    try { window.localStorage.setItem(favouritesKey, next); } catch { /* memory only */ }
    favouriteListeners.forEach(listener => listener());
  }
  return { keys, toggle };
}

/** "hero-split" → "Hero split" for the layout filter. */
const layoutLabel = (value: string) => (value.charAt(0).toUpperCase() + value.slice(1)).replace(/[-:]/g, ' ');

/** A live thumbnail: the compiled email in a scaled, sandboxed frame, fetched only when the card scrolls into view. */
export function Thumb({ path, label, onOpen }: { path: string; label: string; onOpen?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [html, setHtml] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '200px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    request<{ html: string }>('/api/console' + path).then(data => { if (active) setHtml(data.html); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [visible, path]);
  const body = html ? <iframe title={`Thumbnail of ${label}`} sandbox="" srcDoc={html} loading="lazy" tabIndex={-1} aria-hidden="true" />
    : <span className="ov-studio-thumb-empty" aria-hidden="true" data-status={failed ? 'Preview unavailable' : 'Loading preview…'} />; // shown by CSS so the button's name stays its label (WCAG 2.5.3)
  return <div ref={ref} className="ov-studio-thumb-wrap">
    {onOpen ? <button type="button" className="ov-studio-thumb" onClick={onOpen} aria-label={`Preview ${label}`}>{body}</button> : <div className="ov-studio-thumb">{body}</div>}
  </div>;
}

function TemplatePreview({ template, onUse, onCreate, busy, onClose }: { template: EmailTemplateSummary; onUse: () => void; onCreate: () => void; busy: boolean; onClose: () => void }) {
  const html = useResource<{ html: string }>(`/studio/templates/${template.key}/html`);
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  return <Modal title={template.name} onClose={onClose} size="wide">
    <div className="ov-actions ov-actions--between">
      <span className="ov-actions"><StatusBadge label={template.category} tone="info" /><span className="ov-studio-card-meta">{template.description}</span></span>
      <DeviceToggle value={device} onChange={setDevice} />
    </div>
    {html.data ? <EmailFrame html={html.data.html} title={`${template.name} preview`} device={device} height={560} /> : <AsyncState loading={html.loading} error={html.error} retry={html.refresh} />}
    <FormActions>
      <Button label="Close" onClick={onClose} />
      <Button icon={<PenLine size={15} />} label="Edit design" isLoading={busy} onClick={onUse} />
      {template.marketing ? <Button variant="primary" icon={<Mail size={15} />} label="Create newsletter" onClick={onCreate} /> : null}
    </FormActions>
  </Modal>;
}

export function TemplateGallery() {
  const router = useRouter();
  const params = useSearchParams();
  const initialTab: Tab = params.get('tab') === 'designs' ? 'My designs' : params.get('tab') === 'blocks' ? 'Saved blocks' : params.get('tab') === 'kits' ? 'Campaign kits' : 'Templates';
  const [tab, setTab] = useState<Tab>(initialTab);
  const [industry, setIndustryValue] = useState<string>(params.get('industry') ?? 'all');
  const [useCase, setUseCaseValue] = useState<string>(params.get('use') ?? 'all');
  const [layout, setLayoutValue] = useState<string>('all');
  const [favouritesOnly, setFavouritesOnlyValue] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  // Any filter change starts the list from the top again.
  const setIndustry = (value: string) => { setIndustryValue(value); setLimit(PAGE); };
  const setUseCase = (value: string) => { setUseCaseValue(value); setLimit(PAGE); };
  const setLayout = (value: string) => { setLayoutValue(value); setLimit(PAGE); };
  const setFavouritesOnly = (value: boolean) => { setFavouritesOnlyValue(value); setLimit(PAGE); };
  const favourites = useFavourites();
  const [query, setQueryValue] = useState('');
  const setQuery = (value: string) => { setQueryValue(value); setLimit(PAGE); };
  const [previewKey, setPreviewKey] = useState<string | null>(params.get('template'));
  const creating = params.get('create') === 'email';
  const templates = useResource<{ items: EmailTemplateSummary[]; industries: { key: string; label: string }[]; useCases?: { key: string; label: string }[] }>('/studio/templates');
  const designs = useResource<{ items: DesignSummary[] }>(tab === 'My designs' ? `/studio/designs?kind=email&q=${encodeURIComponent(query)}` : null);
  const blocks = useResource<{ items: DesignSummary[] }>(tab === 'Saved blocks' ? '/studio/designs?kind=email_block' : null);
  const action = useAction();
  const [archiving, setArchiving] = useState<DesignSummary>();

  const q = query.trim().toLowerCase();
  const industryLabel = (key?: string) => templates.data?.industries.find(item => item.key === key)?.label ?? '';
  const labelForUseCase = (key?: string) => templates.data?.useCases?.find(item => item.key === key)?.label ?? '';
  const layouts = [...new Set((templates.data?.items ?? []).map(item => item.layout).filter((item): item is string => Boolean(item)))].sort();
  const matching = filterTemplates(templates.data?.items ?? [], { industry, useCase, layout, query, favouritesOnly }, favourites.keys);
  const shown = matching.slice(0, limit);
  const previewing = templates.data?.items.find(item => item.key === previewKey);
  const filtered = industry !== 'all' || useCase !== 'all' || layout !== 'all' || favouritesOnly || Boolean(q);

  function createNewsletter(key: string) {
    router.push(`/marketing/emails/new?template=${encodeURIComponent(key)}`);
  }
  function clearFilters() {
    setIndustry('all'); setUseCase('all'); setLayout('all'); setFavouritesOnly(false); setQuery('');
  }

  function startFrom(key: string | null) {
    void action.run(async () => {
      const created = await api<{ id: string }>('/studio/designs', 'POST', key ? { templateKey: key } : { kind: 'email', name: 'Untitled email' });
      router.push(`/studio/email/${created.id}`);
    });
  }

  return <div className="ov-stack">
    <PageHeader title="Templates" description="Start from a professionally designed template, or reopen your own designs."
      actions={<Button variant="primary" icon={<FilePlus2 size={16} />} label="Blank email" isLoading={action.busy && !previewKey} onClick={() => startFrom(null)} />} />
    {creating ? <Banner status="info" title="Create an email" description="Pick a template to start from. Everything is editable in the studio, and your brand kit is applied automatically." /> : null}
    <Feedback error={action.error} />
    <Tabs label="Template library view" items={tabs} value={tab} onChange={setTab} />

    {tab === 'Templates' ? <div className="ov-tpl-filters" role="group" aria-label="Filter templates">
      <TextInput label="Search templates" isLabelHidden type="search" placeholder="Search by name, topic or tag…" value={query} onChange={setQuery} startIcon={<Search size={14} />} />
      <Selector label="Industry" isLabelHidden value={industry} onChange={value => setIndustry(value ?? 'all')}
        options={[{ value: 'all', label: 'All industries' }, ...(templates.data?.industries ?? []).map(item => ({ value: item.key, label: item.label }))]} />
      <Selector label="Use case" isLabelHidden value={useCase} onChange={value => setUseCase(value ?? 'all')}
        options={[{ value: 'all', label: 'All use cases' }, ...(templates.data?.useCases ?? []).map(item => ({ value: item.key, label: item.label }))]} />
      <Selector label="Layout" isLabelHidden value={layout} onChange={value => setLayout(value ?? 'all')}
        options={[{ value: 'all', label: 'All layouts' }, ...layouts.map(item => ({ value: item, label: layoutLabel(item) }))]} />
      <button type="button" className="ov-studio-chip" aria-pressed={favouritesOnly} onClick={() => setFavouritesOnly(!favouritesOnly)}>
        <Star size={12} aria-hidden="true" /> Favourites{favourites.keys.length ? ` (${favourites.keys.length})` : ''}
      </button>
    </div> : tab === 'My designs' ? <div className="ov-studio-toolbar">
      <span />
      <TextInput label="Search" isLabelHidden type="search" placeholder="Search my designs…" value={query} onChange={setQuery} startIcon={<Search size={14} />} width={260} />
    </div> : null}
    {tab === 'Templates' && templates.data ? <p className="ov-tpl-count" aria-live="polite">
      {matching.length === templates.data.items.length ? `${matching.length} templates` : `${matching.length} of ${templates.data.items.length} templates`}
      {filtered ? <> · <button type="button" className="ov-tpl-link" onClick={clearFilters}>Clear filters</button></> : null}
    </p> : null}

    {tab === 'Templates' ? (!templates.data ? <AsyncState loading={templates.loading} error={templates.error} retry={templates.refresh} />
      : shown.length ? <>
        <div className="ov-studio-gallery">
          {shown.map(item => {
            const starred = favourites.keys.includes(item.key);
            return <article key={item.key} className="ov-studio-card">
              <Thumb path={`/studio/templates/${item.key}/html`} label={item.name} onOpen={() => setPreviewKey(item.key)} />
              <div className="ov-studio-card-body">
                <span className="ov-tpl-title-row">
                  <span className="ov-studio-card-title">{item.name}</span>
                  <button type="button" className="ov-tpl-star" aria-pressed={starred} aria-label={starred ? `Remove ${item.name} from favourites` : `Add ${item.name} to favourites`}
                    onClick={() => favourites.toggle(item.key)}><Star size={16} aria-hidden="true" fill={starred ? 'currentColor' : 'none'} /></button>
                </span>
                <span className="ov-studio-card-meta">{[industryLabel(item.industry) || null, labelForUseCase(item.useCase) || item.category].filter(Boolean).join(' · ')}</span>
                <span className="ov-studio-card-meta">{item.description}</span>
                <div className="ov-studio-card-actions">
                  {item.marketing ? <Button size="sm" variant="primary" icon={<Mail size={14} />} label="Create newsletter" onClick={() => createNewsletter(item.key)} /> : null}
                  <Button size="sm" variant={item.marketing ? 'ghost' : 'primary'} icon={<PenLine size={14} />} label="Edit design" onClick={() => startFrom(item.key)} isDisabled={action.busy} />
                  <Button size="sm" variant="ghost" icon={<Eye size={14} />} label="Preview" onClick={() => setPreviewKey(item.key)} />
                </div>
              </div>
            </article>;
          })}
        </div>
        {matching.length > shown.length ? <div className="ov-tpl-more"><Button label={`Show more (${matching.length - shown.length} left)`} onClick={() => setLimit(value => value + PAGE)} /></div> : null}
      </> : <Empty title={favouritesOnly && !favourites.keys.length ? 'No favourites yet' : 'No templates match'}
        description={favouritesOnly && !favourites.keys.length ? 'Star a template to keep it here.' : 'Try another filter or search term.'}
        action={<Button label="Clear filters" onClick={clearFilters} />} />) : null}

    {tab === 'Campaign kits' ? <StarterKits industries={templates.data?.industries ?? []} /> : null}

    {tab === 'My designs' ? (!designs.data ? <AsyncState loading={designs.loading} error={designs.error} retry={designs.refresh} />
      : designs.data.items.length ? <div className="ov-studio-gallery">
        {designs.data.items.map(item => <article key={item.id} className="ov-studio-card">
          <Thumb path={`/studio/designs/${item.id}/html`} label={item.name} onOpen={() => router.push(`/studio/email/${item.id}`)} />
          <div className="ov-studio-card-body">
            <span className="ov-studio-card-title">{item.name}</span>
            <span className="ov-studio-card-meta">{item.subject || 'No subject yet'}</span>
            <span className="ov-studio-card-meta">Edited {date(item.updatedAt)}{item.updatedBy ? ` by ${item.updatedBy}` : ''}</span>
            <div className="ov-studio-card-actions">
              <NextLink href={`/studio/email/${item.id}`} className="ov-studio-chip" aria-pressed="false">Edit</NextLink>
              <NextLink href={`/marketing/emails?create=1&design=${item.id}`} className="ov-studio-chip" aria-pressed="false"><Send size={12} /> Send</NextLink>
              <Button size="sm" variant="ghost" icon={<Copy size={14} />} label="Duplicate" isDisabled={action.busy} onClick={() => void action.run(async () => {
                await api(`/studio/designs/${item.id}/duplicate`, 'POST');
                designs.refresh();
              }, 'Design duplicated.')} />
              <Button size="sm" variant="ghost" icon={<Archive size={14} />} label="Archive" onClick={() => setArchiving(item)} />
            </div>
          </div>
        </article>)}
      </div> : <Empty title={q ? 'No designs match' : 'No designs yet'} description="Use a template to create your first email." action={<Button label="Browse templates" onClick={() => setTab('Templates')} />} />) : null}

    {tab === 'Saved blocks' ? (!blocks.data ? <AsyncState loading={blocks.loading} error={blocks.error} retry={blocks.refresh} />
      : blocks.data.items.length ? <div className="ov-studio-gallery">
        {blocks.data.items.map(item => <article key={item.id} className="ov-studio-card">
          <Thumb path={`/studio/designs/${item.id}/html`} label={item.name} />
          <div className="ov-studio-card-body">
            <span className="ov-studio-card-title">{item.name}</span>
            <span className="ov-studio-card-meta">Saved {date(item.updatedAt)} · appears under Saved blocks in the studio</span>
            <div className="ov-studio-card-actions"><Button size="sm" variant="ghost" icon={<Archive size={14} />} label="Remove" onClick={() => setArchiving(item)} /></div>
          </div>
        </article>)}
      </div> : <Empty title="No saved blocks yet" description="In the studio, select a section and choose Save as block to reuse it in every email." />) : null}

    {previewing ? <TemplatePreview template={previewing} busy={action.busy} onUse={() => startFrom(previewing.key)} onCreate={() => createNewsletter(previewing.key)} onClose={() => setPreviewKey(null)} /> : null}
    {archiving ? <ConfirmDialog title={`Archive “${archiving.name}”?`} description="It leaves this list. Newsletters already created from it keep their content."
      actionLabel="Archive" busy={action.busy} onClose={() => setArchiving(undefined)}
      onConfirm={() => void action.run(async () => {
        await api(`/studio/designs/${archiving.id}/archive`, 'POST');
        setArchiving(undefined);
        designs.refresh();
        blocks.refresh();
      }, 'Archived.')} /> : null}
  </div>;
}
