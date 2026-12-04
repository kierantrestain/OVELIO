'use client';

// Drawers and dialogs of the page builder: publish and page settings (SEO, address, tracking, A/B test),
// version history, and the shared media library picker.
import { CircleAlert, CircleCheck, CircleX, ExternalLink, ImageUp, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Link } from '@astryxdesign/core/Link';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Switch } from '@astryxdesign/core/Switch';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { MediaItem } from '@/contracts';
import type { DesignVersion, LandingPageDetail, PageDesign, PagePublication, PageTracking, PublishCheck, PublishCheckResult, SiteDomain } from '@/contracts/sites';
import { api, date, message, request, upload } from '../client';
import { ConfirmDialog, Empty, Modal, SlideDrawer, StatusBadge } from '../ui';
import { absoluteUrl, pageStatusTone } from './shared';

export function MediaPicker({ onPick, onClose }: { onPick: (url: string) => void; onClose: () => void }) {
  const [items, setItems] = useState<MediaItem[]>();
  const [error, setError] = useState<string>();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => request<MediaItem[]>('/api/console/media').then(list => setItems(list.filter(item => item.contentType.startsWith('image/'))), cause => setError(message(cause))), []);
  useEffect(() => { void load(); }, [load]);
  const valid = /^https:\/\/[^\s"'<>]+$/.test(url.trim());
  return <Modal title="Choose an image" onClose={onClose} size="large">
    <div className="ov-stack-sm">
      <label className="ov-sites-upload">
        <ImageUp size={18} aria-hidden="true" />
        <span>{busy ? 'Uploading…' : 'Upload an image (PNG, JPEG, GIF, WebP or SVG, up to 8 MB)'}</span>
        <input type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" disabled={busy} onChange={async event => {
          const file = event.target.files?.[0];
          if (!file) return;
          setBusy(true);
          setError(undefined);
          try {
            const item = await upload<MediaItem>('/media', file);
            onPick(item.url);
          } catch (cause) {
            setError(message(cause));
          } finally {
            setBusy(false);
          }
        }} />
      </label>
      {error ? <Banner status="error" title={error} /> : null}
      <Text weight="medium">Media library</Text>
      {!items ? <div className="ov-actions"><Spinner size="sm" /><Text color="secondary">Loading the media library…</Text></div>
        : items.length ? <div className="ov-sites-media-grid">
          {items.map(item => <button key={item.id} type="button" className="ov-sites-media-item" onClick={() => onPick(item.url)} title={item.filename}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={item.thumbUrl || item.url} alt={item.filename} loading="lazy" />
            <span>{item.filename}</span>
          </button>)}
        </div> : <Empty title="No images yet" description="Upload one above, or use an image address below." />}
      <form className="ov-sites-inline" onSubmit={event => { event.preventDefault(); if (valid) onPick(url.trim()); }}>
        <TextInput label="Or use an image address" placeholder="https://…" value={url} onChange={setUrl} description="HTTPS images only." />
        <Button type="submit" label="Use image" isDisabled={!valid} />
      </form>
    </div>
  </Modal>;
}

export function VersionsDrawer({ pageId, query, onClose, onRestored, beforeSave }: {
  pageId: string; query: string; onClose: () => void; onRestored: (design: PageDesign) => void; beforeSave: (label?: string) => Promise<boolean>;
}) {
  const [items, setItems] = useState<DesignVersion[]>();
  const [error, setError] = useState<string>();
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState<DesignVersion | null>(null);
  const load = useCallback(() => api<{ items: DesignVersion[] }>(`/sites/pages/${pageId}/versions${query}`).then(result => setItems(result.items), cause => setError(message(cause))), [pageId, query]);
  useEffect(() => { void load(); }, [load]);
  return <SlideDrawer title="Version history" subtitle="Autosaves every 10 minutes, on publish and when you name a version." onClose={onClose} width={440}>
    <div className="ov-stack-sm">
      <form className="ov-sites-inline" onSubmit={async event => {
        event.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
          if (await beforeSave()) {
            setItems((await api<{ items: DesignVersion[] }>(`/sites/pages/${pageId}/versions${query}`, 'POST', { label: label.trim() || 'Saved version' })).items);
            setLabel('');
          }
        } catch (cause) {
          setError(message(cause));
        } finally {
          setBusy(false);
        }
      }}>
        <TextInput label="Name this version" placeholder="e.g. Before headline test" value={label} onChange={setLabel} />
        <Button type="submit" label="Save version" isLoading={busy} />
      </form>
      {error ? <Banner status="error" title={error} /> : null}
      {!items ? <div className="ov-actions"><Spinner size="sm" /><Text color="secondary">Loading versions…</Text></div>
        : <ul className="ov-sites-versions">{items.map(item => <li key={item.version}>
          <div><Text weight="medium">{item.label || 'Saved'}</Text><Text type="supporting" color="secondary">Version {item.version} · {date(item.createdAt)}{item.createdBy ? ` · ${item.createdBy}` : ''}</Text></div>
          <Button size="sm" variant="ghost" label="Restore" onClick={() => setRestore(item)} />
        </li>)}</ul>}
    </div>
    {restore ? <ConfirmDialog title={`Restore version ${restore.version}?`} description="The page returns to this version. Your current design is kept in the history first, so you can undo this." actionLabel="Restore" destructive={false}
      busy={busy} onClose={() => setRestore(null)} onConfirm={async () => {
        setBusy(true);
        try {
          onRestored(await api<PageDesign>(`/sites/pages/${pageId}/versions/${restore.version}/restore${query}`, 'POST', {}));
        } catch (cause) {
          setError(message(cause));
          setRestore(null);
        } finally {
          setBusy(false);
        }
      }} /> : null}
  </SlideDrawer>;
}

type Draft = Pick<LandingPageDetail, 'name' | 'slug' | 'domainId' | 'seoTitle' | 'seoDescription' | 'ogImageUrl' | 'canonicalUrl' | 'faviconUrl' | 'noindex' | 'abEnabled' | 'controlWeight'> & { utmSource: string; utmMedium: string; utmCampaign: string; tracking: PageTracking };

const toDraft = (page: LandingPageDetail): Draft => ({
  name: page.name, slug: page.slug, domainId: page.domainId, seoTitle: page.seoTitle, seoDescription: page.seoDescription, ogImageUrl: page.ogImageUrl,
  canonicalUrl: page.canonicalUrl, faviconUrl: page.faviconUrl, noindex: page.noindex, abEnabled: page.abEnabled, controlWeight: page.controlWeight,
  utmSource: page.utmDefaults.source ?? '', utmMedium: page.utmDefaults.medium ?? '', utmCampaign: page.utmDefaults.campaign ?? '',
  tracking: page.tracking ?? 'standard',
});

export function PublishDrawer({ page, onClose, onChange, beforePublish }: {
  page: LandingPageDetail; onClose: () => void; onChange: (page: LandingPageDetail) => void; beforePublish: () => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(page));
  const [domains, setDomains] = useState<SiteDomain[]>([]);
  const [state, setState] = useState<{ busy?: string; error?: string; notice?: string }>({});
  const [report, setReport] = useState<PublishCheckResult>();
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string>();
  useEffect(() => { api<{ items: SiteDomain[] }>('/sites/domains').then(result => setDomains(result.items), () => setDomains([])); }, []);
  /** Saves the open design first, so the checks run on exactly what would be published. */
  const runChecks = useCallback((save: boolean) => (save ? beforePublish() : Promise.resolve(true))
    .then(() => {
      setChecking(true);
      setCheckError(undefined);
      return api<PublishCheckResult>(`/sites/pages/${page.id}/checks`);
    })
    .then(setReport, cause => setCheckError(message(cause)))
    .finally(() => setChecking(false)), [beforePublish, page.id]);
  useEffect(() => { void runChecks(true); }, [runChecks, page.updatedAt, page.seoTitle, page.slug, page.domainId, page.noindex, page.ogImageUrl, page.tracking]);
  const failing = report?.checks.filter(check => check.status === 'fail').length ?? 0;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => ({ ...current, [key]: value }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(page));

  const saveSettings = async () => {
    const next = await api<LandingPageDetail>(`/sites/pages/${page.id}`, 'PATCH', {
      name: draft.name, slug: draft.slug, domainId: draft.domainId, seoTitle: draft.seoTitle, seoDescription: draft.seoDescription,
      ogImageUrl: draft.ogImageUrl.trim(), canonicalUrl: draft.canonicalUrl.trim(), faviconUrl: draft.faviconUrl.trim(), noindex: draft.noindex,
      abEnabled: draft.abEnabled, controlWeight: draft.controlWeight, tracking: draft.tracking,
      utmDefaults: Object.fromEntries(Object.entries({ source: draft.utmSource, medium: draft.utmMedium, campaign: draft.utmCampaign }).filter(([, value]) => value.trim()).map(([key, value]) => [key, value.trim()])),
    });
    onChange(next);
    setDraft(toDraft(next));
    return next;
  };

  const run = async (label: string, task: () => Promise<string>) => {
    setState({ busy: label });
    try {
      setState({ notice: await task() });
    } catch (cause) {
      setState({ error: message(cause) });
    }
  };

  const domain = domains.find(item => item.id === draft.domainId);
  const liveUrl = absoluteUrl(page.url);
  return <SlideDrawer title="Publish and settings" subtitle={page.name} onClose={onClose} width={520}>
    <div className="ov-stack">
      <section className="ov-sites-publish-card">
        <div className="ov-actions ov-actions--between">
          <StatusBadge label={page.status === 'published' ? (page.hasDraftChanges ? 'Published · unpublished edits' : 'Published') : page.status === 'archived' ? 'Archived' : 'Draft'} tone={pageStatusTone(page)} />
          {page.publishedAt ? <Text type="supporting" color="secondary">Last published {date(page.publishedAt)}</Text> : null}
        </div>
        {page.status === 'published' ? <Link href={liveUrl} target="_blank"><span className="ov-actions">{liveUrl}<ExternalLink size={14} aria-hidden="true" /></span></Link>
          : <Text type="supporting" color="secondary">Publishing makes the page live at {liveUrl}</Text>}
        {domain && domain.status !== 'verified' ? <Banner status="warning" title={`${domain.hostname} is not verified yet`} description="The page goes live on the domain once its DNS records verify in Sites › Domains." /> : null}
        {state.error ? <Banner status="error" title={state.error} /> : null}
        {state.notice ? <Banner status="success" title={state.notice} /> : null}
        <div className="ov-actions">
          <Button variant="primary" label={page.status === 'published' ? 'Publish changes' : 'Publish now'} isLoading={state.busy === 'publish'}
            isDisabled={!report || checking || failing > 0}
            tooltip={!report || checking ? 'Running the pre-publish checks…' : failing ? `Fix ${failing} blocking check${failing === 1 ? '' : 's'} below first.` : undefined}
            onClick={() => void run('publish', async () => {
              if (dirty) await saveSettings();
              if (!await beforePublish()) throw new Error('Save the page before publishing: the latest changes could not be saved.');
              const next = await api<LandingPageDetail>(`/sites/pages/${page.id}/publish`, 'POST', {});
              onChange(next);
              return `Published. Live at ${absoluteUrl(next.url)}`;
            })} />
          {page.status === 'published' ? <Button variant="ghost" label="Unpublish" isLoading={state.busy === 'unpublish'} onClick={() => void run('unpublish', async () => {
            onChange(await api<LandingPageDetail>(`/sites/pages/${page.id}/unpublish`, 'POST', {}));
            return 'Unpublished. Visitors now see “page not found”.';
          })} /> : null}
        </div>
        {report && failing ? <Text type="supporting" color="secondary">Publishing is unavailable until the {failing} blocking check{failing === 1 ? ' is' : 's are'} fixed. The server runs the same checks.</Text> : null}
      </section>

      <PublishChecklist report={report} busy={checking} error={checkError} onRerun={() => void runChecks(true)} />

      <section className="ov-stack-sm">
        <Text weight="bold">Address</Text>
        <TextInput label="Page name" value={draft.name} onChange={value => set('name', value)} />
        <Selector label="Domain" value={draft.domainId ?? 'default'} onChange={value => set('domainId', !value || value === 'default' ? null : value)}
          options={[{ value: 'default', label: 'Workspace address (/s/…)' }, ...domains.map(item => ({ value: item.id, label: item.hostname, description: item.status === 'verified' ? 'Verified' : 'Not verified yet' }))]} />
        <TextInput label="Page address" description={draft.domainId ? `https://${domain?.hostname ?? 'your-domain'}/${draft.slug}` : `${typeof window === 'undefined' ? '' : window.location.origin}/s/${draft.slug}`}
          value={draft.slug} onChange={value => set('slug', value.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 80))} />
        {page.publishedAt ? <Text type="supporting" color="secondary">Changing the address of a page that has been live keeps the old address working with a permanent (301) redirect.</Text> : null}
        {page.redirects.length ? <ul className="ov-sites-versions">{page.redirects.map(item => <li key={item.id}>
          <div><Text weight="medium">{item.from}</Text><Text type="supporting" color="secondary">Redirects here · {item.hits} visit{item.hits === 1 ? '' : 's'}</Text></div>
          <Button size="sm" variant="ghost" label="Remove redirect" onClick={() => void run('redirect', async () => {
            await api(`/sites/pages/${page.id}/redirects/${item.id}`, 'DELETE');
            onChange(await api<LandingPageDetail>(`/sites/pages/${page.id}`));
            return `${item.from} no longer redirects.`;
          })} />
        </li>)}</ul> : null}
      </section>

      <PublishHistory page={page} onChange={onChange} />

      <section className="ov-stack-sm">
        <Text weight="bold">Search and social</Text>
        <TextInput label="Title" description={`${draft.seoTitle.length}/60 characters recommended`} value={draft.seoTitle} onChange={value => set('seoTitle', value)} />
        <TextArea label="Description" description={`${draft.seoDescription.length}/155 characters recommended`} rows={3} value={draft.seoDescription} onChange={value => set('seoDescription', value)} />
        <TextInput label="Social image address (Open Graph)" placeholder="https://…/share.png" value={draft.ogImageUrl} onChange={value => set('ogImageUrl', value)} isOptional />
        <TextInput label="Canonical address" placeholder="Leave empty to use this page’s own address" value={draft.canonicalUrl} onChange={value => set('canonicalUrl', value)} isOptional />
        <TextInput label="Favicon address" placeholder="https://…/favicon.png" value={draft.faviconUrl} onChange={value => set('faviconUrl', value)} isOptional />
        <Switch label="Hide from search engines (noindex)" value={draft.noindex} onChange={value => set('noindex', value)} />
      </section>

      <section className="ov-stack-sm">
        <Text weight="bold">Tracking</Text>
        <Switch label="Record page visits" description="First-party page views, sources and conversion rate, without third-party cookies. Form submissions are always saved." value={draft.tracking === 'standard'} onChange={value => set('tracking', value ? 'standard' : 'none')} />
        <Text type="supporting" color="secondary">Default campaign source for visits that arrive without utm_ parameters, so they are still attributed to a campaign.</Text>
        <div className="ov-form-grid--three ov-form-grid">
          <TextInput label="Source" value={draft.utmSource} onChange={value => set('utmSource', value)} isOptional />
          <TextInput label="Medium" value={draft.utmMedium} onChange={value => set('utmMedium', value)} isOptional />
          <TextInput label="Campaign" value={draft.utmCampaign} onChange={value => set('utmCampaign', value)} isOptional />
        </div>
      </section>

      <section className="ov-stack-sm">
        <Text weight="bold">A/B test</Text>
        <Switch label="Split traffic between variants" description="Each visitor keeps seeing the same variant. Conversions are reported per variant." value={draft.abEnabled} onChange={value => set('abEnabled', value)} />
        <NumberInput label="Variant A (control) weight" value={draft.controlWeight} min={0} max={100} onChange={value => set('controlWeight', Number(value ?? 0))} />
        {page.variants.map(variant => <VariantRow key={variant.id} pageId={page.id} variant={variant} onChange={async () => onChange(await api<LandingPageDetail>(`/sites/pages/${page.id}`))} />)}
        <div className="ov-actions">
          <Button variant="secondary" label="Add a variant (copy of A)" isLoading={state.busy === 'variant'} onClick={() => void run('variant', async () => {
            await api(`/sites/pages/${page.id}/variants`, 'POST', {});
            onChange(await api<LandingPageDetail>(`/sites/pages/${page.id}`));
            return 'Variant added. Open it from the variant menu in the top bar to edit it, then publish.';
          })} />
        </div>
      </section>

      <div className="ov-actions ov-actions--end ov-sites-sticky-actions">
        <Button variant="ghost" label="Close" onClick={onClose} />
        <Button variant="primary" label="Save settings" isDisabled={!dirty} isLoading={state.busy === 'settings'} onClick={() => void run('settings', async () => {
          await saveSettings();
          return page.status === 'published' ? 'Settings saved. They are live now.' : 'Settings saved.';
        })} />
      </div>
    </div>
  </SlideDrawer>;
}

function VariantRow({ pageId, variant, onChange }: { pageId: string; variant: LandingPageDetail['variants'][number]; onChange: () => Promise<void> }) {
  const [weight, setWeight] = useState(variant.weight);
  const [error, setError] = useState<string>();
  return <div className="ov-sites-variant">
    <div><Text weight="medium">{variant.name}</Text><Text type="supporting" color="secondary">{variant.publishedAt ? `Published version ${variant.publishedVersion}` : 'Not published yet'}</Text></div>
    <NumberInput label="Weight" value={weight} min={0} max={100} width={90} onChange={value => setWeight(Number(value ?? 0))} />
    <Button size="sm" variant="ghost" label="Save" isDisabled={weight === variant.weight} onClick={async () => {
      try { await api(`/sites/pages/${pageId}/variants/${variant.key}`, 'PATCH', { weight }); await onChange(); } catch (cause) { setError(message(cause)); }
    }} />
    <Button size="sm" variant="ghost" label="Edit" href={`/studio/page/${pageId}?variant=${variant.key}`} />
    <Button size="sm" variant="ghost" label="Remove" onClick={async () => {
      try { await api(`/sites/pages/${pageId}/variants/${variant.key}`, 'DELETE'); await onChange(); } catch (cause) { setError(message(cause)); }
    }} />
    {error ? <Banner status="error" title={error} /> : null}
  </div>;
}

function PublishHistory({ page, onChange }: { page: LandingPageDetail; onChange: (page: LandingPageDetail) => void }) {
  const [items, setItems] = useState<PagePublication[]>();
  const [error, setError] = useState<string>();
  const [restore, setRestore] = useState<PagePublication | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<{ items: PagePublication[] }>(`/sites/pages/${page.id}/publications`).then(result => setItems(result.items), cause => setError(message(cause))), [page.id]);
  useEffect(() => { void load(); }, [load, page.publishedAt, page.status]);
  return <section className="ov-stack-sm">
    <Text weight="bold">Publish history</Text>
    <Text type="supporting" color="secondary">Restoring republishes that exact snapshot to visitors at once. The design you are editing is not changed.</Text>
    {error ? <Banner status="error" title={error} /> : null}
    {!items ? <div className="ov-actions"><Spinner size="sm" /><Text color="secondary">Loading history…</Text></div>
      : !items.length ? <Text type="supporting" color="secondary">Not published yet.</Text>
        : <ul className="ov-sites-versions">{items.map(item => <li key={item.id}>
          <div>
            <Text weight="medium">{item.label}{item.variantKey !== 'a' ? ` · variant ${item.variantKey.toUpperCase()}` : ''}</Text>
            <Text type="supporting" color="secondary">{date(item.publishedAt)}{item.publishedBy ? ` · ${item.publishedBy}` : ''}</Text>
          </div>
          {item.live ? <StatusBadge label="Live" tone="success" /> : <Button size="sm" variant="ghost" label="Restore this version" onClick={() => setRestore(item)} />}
        </li>)}</ul>}
    {restore ? <ConfirmDialog title="Republish this version?" description={`Visitors will see “${restore.label}” from ${date(restore.publishedAt)} immediately.`} actionLabel="Republish" destructive={false} busy={busy}
      onClose={() => setRestore(null)} onConfirm={async () => {
        setBusy(true);
        try {
          onChange(await api<LandingPageDetail>(`/sites/pages/${page.id}/publications/${restore.id}/restore`, 'POST', {}));
          setRestore(null);
          await load();
        } catch (cause) {
          setError(message(cause));
          setRestore(null);
        } finally {
          setBusy(false);
        }
      }} /> : null}
  </section>;
}

const checkIcon = { pass: CircleCheck, warn: CircleAlert, fail: CircleX } as const;
const checkWord = { pass: 'Passed', warn: 'Advice', fail: 'Blocks publishing' } as const;

/** The pre-publish report, grouped, with failures first. The server enforces the same `fail` checks on publish. */
export function PublishChecklist({ report, busy, error, onRerun }: { report?: PublishCheckResult; busy: boolean; error?: string; onRerun: () => void }) {
  const order = { fail: 0, warn: 1, pass: 2 } as const;
  const groups = new Map<string, PublishCheck[]>();
  for (const check of [...(report?.checks ?? [])].sort((a, b) => order[a.status] - order[b.status])) {
    groups.set(check.group, [...(groups.get(check.group) ?? []), check]);
  }
  const count = (status: PublishCheck['status']) => report?.checks.filter(check => check.status === status).length ?? 0;
  return <section className="ov-stack-sm" aria-labelledby="ov-sites-checks-title">
    <div className="ov-actions ov-actions--between">
      <Text weight="bold" id="ov-sites-checks-title">Pre-publish checks</Text>
      <Button size="sm" variant="ghost" label="Run checks again" icon={<RefreshCw size={14} />} isLoading={busy} onClick={onRerun} />
    </div>
    {error ? <Banner status="error" title="The checks could not run" description={error} endContent={<Button size="sm" label="Retry" onClick={onRerun} />} /> : null}
    {!report ? (busy ? <div className="ov-actions"><Spinner size="sm" /><Text color="secondary">Checking the page…</Text></div> : null) : <>
      <Text type="supporting" color="secondary" role="status">{count('fail') ? `${count('fail')} blocking` : 'Nothing blocking'} · {count('warn')} advice · {count('pass')} passed</Text>
      {[...groups.entries()].map(([group, checks]) => <div key={group} className="ov-sites-checks">
        <Text type="supporting" weight="semibold" color="secondary">{group}</Text>
        <ul>
          {checks.map(check => {
            const Icon = checkIcon[check.status];
            return <li key={check.id} data-status={check.status}>
              <Icon size={16} aria-label={checkWord[check.status]} />
              <span><strong>{check.label}</strong>{check.message ? <span>{check.message}</span> : null}</span>
            </li>;
          })}
        </ul>
      </div>)}
    </>}
  </section>;
}
