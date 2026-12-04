'use client';

// Marketing › Templates › Campaign kits (O3E): the built-in starter kits. A kit opens as a plan the user can rename
// and trim; "Create drafts" makes every piece as an unpublished draft and links to each one. The request carries an
// idempotency key per plan, so a retry after a network error never makes a second set.
import { CheckCircle2, ExternalLink, Layers, Search } from 'lucide-react';
import NextLink from 'next/link';
import { useMemo, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { KitApplyResult, KitPlan, StarterKitSummary } from '@/server/templates/kits';
import { api, useAction, useResource } from '../client';
import { useUser } from '../shell';
import { AsyncState, Empty, Feedback, FormActions, Modal, StatusBadge } from '../ui';

const stepTypeLabels: Record<string, string> = { campaign: 'Campaign', thank_you: 'Page', form: 'Form', page: 'Page', design: 'Email', flow: 'Workflow', link: 'Link' };

function newKey() {
  try { return crypto.randomUUID(); } catch { return `kit-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; }
}

function PlanModal({ kitKey, canApply, onClose }: { kitKey: string; canApply: boolean; onClose: () => void }) {
  const plan = useResource<KitPlan>(`/journeys/campaign-kits/starter/${kitKey}`);
  const action = useAction();
  const [idempotencyKey] = useState(newKey);
  const [campaignName, setCampaignName] = useState<string>();
  const [startsOn, setStartsOn] = useState<ISODateString | ''>('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<string[]>([]);
  const [result, setResult] = useState<KitApplyResult>();
  const name = campaignName ?? plan.data?.campaignName ?? '';

  function apply() {
    void action.run(async () => {
      const cleaned = Object.fromEntries(Object.entries(names).filter(([, value]) => value.trim()));
      setResult(await api<KitApplyResult>(`/journeys/campaign-kits/starter/${kitKey}/apply`, 'POST', { campaignName: name, idempotencyKey, startsOn: startsOn || null, names: cleaned, skip }));
    });
  }

  if (result) {
    return <Modal title="Drafts created" onClose={onClose} size="wide">
      <Banner status="success" title={`${result.created.length} drafts are ready to review`} description="Nothing has been published or sent. Fill the highlighted placeholders on each page and email, publish the form and page, then publish the workflow when you are ready." />
      <ul className="ov-kit-result">
        {result.created.map(item => <li key={item.step}>
          <CheckCircle2 size={16} aria-hidden="true" />
          <span className="ov-kit-result-type">{stepTypeLabels[item.type] ?? item.type}</span>
          <NextLink href={item.href}>{item.label}</NextLink>
        </li>)}
      </ul>
      <FormActions>
        <Button label="Close" onClick={onClose} />
        <NextLink className="ov-kit-primary-link" href={`/marketing/campaigns/${result.campaignId}`}>Open campaign <ExternalLink size={14} aria-hidden="true" /></NextLink>
      </FormActions>
    </Modal>;
  }

  return <Modal title={plan.data?.kit.name ?? 'Campaign kit'} onClose={onClose} size="wide">
    {!plan.data ? <AsyncState loading={plan.loading} error={plan.error} retry={plan.refresh} /> : <>
      <p className="ov-kit-lead">{plan.data.kit.description}</p>
      <div className="ov-kit-fields">
        <TextInput label="Campaign name" isRequired value={name} onChange={setCampaignName} />
        <DateInput label="Starts on (optional)" value={startsOn || undefined} onChange={value => setStartsOn(value ?? '')} />
      </div>
      <h3 className="ov-kit-h">What will be created</h3>
      <ol className="ov-kit-steps">
        {plan.data.steps.map(step => {
          const included = !skip.includes(step.step);
          return <li key={step.step} className={included ? '' : 'is-skipped'}>
            <div className="ov-kit-step-head">
              <StatusBadge label={stepTypeLabels[step.type] ?? step.type} tone="info" />
              {step.optional ? <CheckboxInput label="Include" value={included} onChange={value => setSkip(current => value ? current.filter(item => item !== step.step) : [...current, step.step])} />
                : <span className="ov-kit-required">Required</span>}
            </div>
            {step.type === 'campaign' ? <strong>{name || step.label}</strong>
              : <TextInput label={`Name for ${step.label}`} isLabelHidden value={names[step.step] ?? ''} placeholder={step.defaultName.replace('{campaign}', name)} onChange={value => setNames(current => ({ ...current, [step.step]: value }))} isDisabled={!included} />}
            <span className="ov-kit-detail">{step.detail}</span>
          </li>;
        })}
      </ol>
      <Feedback error={action.error ? `${action.error} You can try again safely: drafts are never created twice.` : undefined} />
      {!canApply ? <Banner status="info" title="View only" description="Your role can view kits. Ask a marketer or admin to create the drafts." /> : null}
      <FormActions>
        <Button label="Cancel" onClick={onClose} />
        <Button variant="primary" label="Create drafts" isLoading={action.busy} isDisabled={!canApply || !name.trim()} onClick={apply} />
      </FormActions>
    </>}
  </Modal>;
}

export function StarterKits({ industries }: { industries: { key: string; label: string }[] }) {
  const user = useUser();
  const kits = useResource<{ items: StarterKitSummary[] }>('/journeys/campaign-kits/starter');
  const [industry, setIndustry] = useState('all');
  const [type, setType] = useState('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const types = useMemo(() => [...new Map((kits.data?.items ?? []).map(item => [item.type, item.typeLabel])).entries()], [kits.data]);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (kits.data?.items ?? []).filter(item => (industry === 'all' || item.industry === industry) && (type === 'all' || item.type === type)
    && terms.every(term => `${item.name} ${item.typeLabel} ${item.description}`.toLowerCase().includes(term)));
  const industryLabel = (key: string) => industries.find(item => item.key === key)?.label ?? key;

  return <div className="ov-stack">
    <div className="ov-tpl-filters ov-kit-filters" role="group" aria-label="Filter campaign kits">
      <TextInput label="Search kits" isLabelHidden type="search" placeholder="Search kits…" value={query} onChange={setQuery} startIcon={<Search size={14} />} />
      <Selector label="Industry" isLabelHidden value={industry} onChange={value => setIndustry(value ?? 'all')}
        options={[{ value: 'all', label: 'All industries' }, ...industries.filter(item => (kits.data?.items ?? []).some(kit => kit.industry === item.key)).map(item => ({ value: item.key, label: item.label }))]} />
      <Selector label="Kit type" isLabelHidden value={type} onChange={value => setType(value ?? 'all')}
        options={[{ value: 'all', label: 'All kit types' }, ...types.map(([value, label]) => ({ value, label }))]} />
    </div>
    {!kits.data ? <AsyncState loading={kits.loading} error={kits.error} retry={kits.refresh} />
      : shown.length ? <div className="ov-kit-grid">
        {shown.map(item => <article key={item.key} className="ov-kit-card">
          <span className="ov-kit-meta"><Layers size={14} aria-hidden="true" /> {item.typeLabel} · {industryLabel(item.industry)}</span>
          <h3 className="ov-kit-title">{item.name}</h3>
          <p className="ov-kit-desc">{item.description}</p>
          <span className="ov-kit-meta">{item.steps} drafts · {item.channels.join(', ')}</span>
          <div><Button size="sm" variant="primary" label="Preview plan" onClick={() => setOpen(item.key)} /></div>
        </article>)}
      </div> : <Empty title="No kits match" description="Try another industry, kit type or search term." />}
    {open ? <PlanModal kitKey={open} canApply={user.role !== 'analyst'} onClose={() => setOpen(null)} /> : null}
  </div>;
}
