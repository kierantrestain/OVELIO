'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { IconButton } from '@astryxdesign/core/IconButton';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { experimentMetricLabels, experimentMetrics } from '@/contracts/experiments';
import type { ConditionCheck, ConditionGroup, FlowNode, FlowTrigger, FlowTriggerType, ReentryRule, TriggerFilters } from '@/contracts/journeys';
import {
  clampPercent, conditionChecks, contactFieldChoices, describeTrigger, flowTriggerSpecs, isConditionGroup, maxConditionDepth, maxGroupRules,
  needsCompare, nextScheduledRun, nodeIssues, nodeSpec, operatorLabels, scheduleIssues, tagsOf, triggerSpec, waitEventSpec, waitEventSpecs,
  weekdayNames,
} from '@/contracts/journeys';
import type { DesignOption, Lookup, NamedOption, PipelineOption, TeamMember } from './shared';
import { lookupHint, nodeIcons, useLookup } from './shared';

export type BuilderLookups = {
  designs: Lookup<DesignOption>;
  forms: Lookup<NamedOption>;
  pages: Lookup<NamedOption>;
  pipelines: Lookup<PipelineOption>;
  team: Lookup<TeamMember>;
  campaigns: Lookup<NamedOption>;
  flows: Lookup<NamedOption>;
};

const str = (value: unknown) => typeof value === 'string' ? value : value == null ? '' : String(value);
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const numberOr = (value: unknown, fallback: number | null = null) => {
  const n = Number(value);
  return value === '' || value == null || !Number.isFinite(n) ? fallback : n;
};

function TagField({ label, value, onChange }: { label: string; value: unknown; onChange: (tags: string[]) => void }) {
  const [text, setText] = useState(tagsOf(value).join(', '));
  return <TextInput label={label} description="Separate tags with commas." value={text} placeholder="e.g. webinar-2026, vip"
    onChange={next => { setText(next); onChange(next.split(',').map(tag => tag.trim()).filter(Boolean)); }} />;
}

function stageOptions(pipelines: PipelineOption[], pipelineId: string) {
  const pipeline = pipelines.find(item => item.id === pipelineId) ?? pipelines.find(item => item.isDefault) ?? pipelines[0];
  return { pipeline, stages: pipeline?.stages ?? [] };
}

function PipelineStagePicker({ config, lookups, set, stageRequired, stageLabel = 'Stage' }: {
  config: Record<string, unknown>; lookups: BuilderLookups; set: (patch: Record<string, unknown>) => void; stageRequired?: boolean; stageLabel?: string;
}) {
  const { pipeline, stages } = stageOptions(lookups.pipelines.items, str(config.pipelineId));
  const hint = lookupHint(lookups.pipelines, 'Pipelines', 'Set them up in Sales › Pipelines.');
  return <>
    <Selector label="Pipeline" value={pipeline?.id ?? null} isLoading={lookups.pipelines.status === 'loading'} description={hint}
      options={lookups.pipelines.items.map(item => ({ value: item.id, label: item.name }))}
      onChange={value => set({ pipelineId: value ?? '', stageId: '', stageName: '' })} />
    <Selector label={stageLabel} value={str(config.stageId) || null} isRequired={stageRequired} hasClear
      placeholder={stageRequired ? 'Choose a stage' : 'First open stage'} isDisabled={!stages.length}
      options={stages.map(stage => ({ value: stage.id, label: stage.name, description: stage.outcome && stage.outcome !== 'open' ? `Closes the deal as ${stage.outcome}` : undefined }))}
      onChange={value => set({ pipelineId: pipeline?.id ?? '', stageId: value ?? '', stageName: stages.find(stage => stage.id === value)?.name ?? '' })} />
  </>;
}

function UserPicker({ label, value, lookups, onChange, ownerLabel }: { label: string; value: string; lookups: BuilderLookups; onChange: (value: string) => void; ownerLabel: string }) {
  return <Selector label={label} value={value || 'owner'} isLoading={lookups.team.status === 'loading'}
    description={lookupHint(lookups.team, 'Team members', '')}
    options={[{ value: 'owner', label: ownerLabel, description: 'The deal owner, else the contact owner, else the workflow owner.' },
      ...lookups.team.items.map(member => ({ value: member.id, label: member.name, description: member.email }))]}
    onChange={next => onChange(!next || next === 'owner' ? '' : next)} />;
}

/* ── Conditions: one rule, or nested AND/OR groups (JRN-17) ─────────────────────────────────────────── */

type Rule = Record<string, unknown>;
const defaultRule = (): Rule => ({ check: 'tag', operator: 'has', value: '', field: '' });
const pickRule = (c: Rule): Rule => ({ check: c.check ?? 'tag', operator: c.operator ?? 'has', value: str(c.value), field: str(c.field) });

function RuleFields({ rule, onChange, prefix = '' }: { rule: Rule; onChange: (rule: Rule) => void; prefix?: string }) {
  const check = conditionChecks.find(item => item.value === rule.check) ?? conditionChecks[0];
  const set = (patch: Rule) => onChange({ ...rule, ...patch });
  return <>
    <Selector label={`${prefix}Check`} value={check.value} options={conditionChecks.map(item => ({ value: item.value, label: item.label }))}
      onChange={value => { const next = conditionChecks.find(item => item.value === value) ?? conditionChecks[0]; set({ check: next.value as ConditionCheck, operator: next.operators[0], value: '', field: '' }); }} />
    {check.value === 'field' ? <Selector label={`${prefix}Field`} hasClear value={str(rule.field) || null} placeholder="Choose a field"
      options={contactFieldChoices.map(item => ({ value: item.value, label: item.label }))} onChange={value => set({ field: value ?? '' })} /> : null}
    {check.value === 'form_field' ? <TextInput label={`${prefix}Form field name`} description="The field’s name in the form that started the workflow, e.g. role." value={str(rule.field)} onChange={value => set({ field: value })} /> : null}
    <Selector label={`${prefix}Comparison`} value={check.operators.includes(rule.operator as never) ? str(rule.operator) : check.operators[0]}
      options={check.operators.map(op => ({ value: op, label: operatorLabels[op] }))} onChange={value => set({ operator: value ?? check.operators[0] })} />
    {check.needsValue && needsCompare(rule.operator) ? <TextInput label={`${prefix}${check.value === 'tag' ? 'Tag' : 'Value'}`} value={str(rule.value)} onChange={value => set({ value })}
      description={check.value === 'deal_value' ? 'Compares the deal that started the workflow, else the contact’s largest deal.' : undefined} /> : null}
  </>;
}

function GroupEditor({ group, depth, onChange, onRemove }: { group: ConditionGroup; depth: number; onChange: (group: ConditionGroup) => void; onRemove?: () => void }) {
  const update = (index: number, next: Rule | ConditionGroup) => onChange({ ...group, rules: group.rules.map((item, at) => at === index ? next as ConditionGroup : item) });
  const remove = (index: number) => onChange({ ...group, rules: group.rules.filter((_, at) => at !== index) });
  return <div className="ov-journeys-group" data-depth={depth} role="group" aria-label={depth === 1 ? 'Condition rules' : `Nested group, level ${depth}`}>
    <div className="ov-actions ov-actions--between">
      <SegmentedControl label={depth === 1 ? 'Contacts match when' : 'This group matches when'} size="sm" value={group.match}
        onChange={value => onChange({ ...group, match: value === 'any' ? 'any' : 'all' })}>
        <SegmentedControlItem value="all" label="All rules (AND)" />
        <SegmentedControlItem value="any" label="Any rule (OR)" />
      </SegmentedControl>
      {onRemove ? <IconButton size="sm" variant="ghost" label="Remove this group" icon={<Trash2 size={14} />} onClick={onRemove} /> : null}
    </div>
    {group.rules.map((item, index) => isConditionGroup(item)
      ? <GroupEditor key={index} group={item} depth={depth + 1} onChange={next => update(index, next)} onRemove={() => remove(index)} />
      : <div key={index} className="ov-journeys-rule">
        <div className="ov-actions ov-actions--between">
          <Text type="label" color="secondary">Rule {index + 1}</Text>
          {group.rules.length > 1 ? <IconButton size="sm" variant="ghost" label={`Remove rule ${index + 1}`} icon={<Trash2 size={14} />} onClick={() => remove(index)} /> : null}
        </div>
        <RuleFields rule={item as Rule} onChange={next => update(index, next)} prefix={`Rule ${index + 1}: `} />
      </div>)}
    <div className="ov-actions">
      <Button size="sm" icon={<Plus size={14} />} label="Add rule" isDisabled={group.rules.length >= maxGroupRules}
        onClick={() => onChange({ ...group, rules: [...group.rules, defaultRule() as never] })} />
      {depth < maxConditionDepth ? <Button size="sm" variant="ghost" icon={<Plus size={14} />} label="Add group" isDisabled={group.rules.length >= maxGroupRules}
        onClick={() => onChange({ ...group, rules: [...group.rules, { match: group.match === 'all' ? 'any' : 'all', rules: [defaultRule() as never] }] })} /> : null}
    </div>
  </div>;
}

/** The single-rule form until a second rule is added, then a group editor; going back to one plain rule restores the single form. */
function ConditionEditor({ value, onChange }: { value: Rule; onChange: (value: Rule) => void }) {
  if (isConditionGroup(value.group)) {
    const group = value.group;
    const single = group.rules.length === 1 && !isConditionGroup(group.rules[0]);
    return <>
      <GroupEditor group={group} depth={1} onChange={next => onChange({ group: next })} />
      {single ? <div><Button size="sm" variant="ghost" label="Use a single rule" onClick={() => onChange(pickRule(group.rules[0] as Rule))} /></div> : null}
    </>;
  }
  return <>
    <RuleFields rule={value} onChange={next => onChange(pickRule(next))} />
    <div><Button size="sm" icon={<Plus size={14} />} label="Add another rule" onClick={() => onChange({ group: { match: 'all', rules: [pickRule(value), defaultRule()] } })} /></div>
  </>;
}

/* ── Events to wait for or count as a goal (JRN-15, JRN-16) ───────────────────────────────────────── */

function EventFields({ config, lookups, set, label }: { config: Record<string, unknown>; lookups: BuilderLookups; set: (patch: Record<string, unknown>) => void; label: string }) {
  const spec = waitEventSpec(config.eventType) ?? waitEventSpecs[0];
  const f = record(config.filters) as TriggerFilters;
  const filters = (patch: TriggerFilters) => set({ filters: { ...f, ...patch } });
  return <>
    <Selector label={label} value={spec.type} options={waitEventSpecs.map(item => ({ value: item.type, label: item.label }))}
      onChange={value => set({ eventType: value ?? spec.type, filters: {} })} />
    {spec.filters.includes('form') ? <Selector label="Form" value={f.formId || 'any'} isLoading={lookups.forms.status === 'loading'}
      description={lookupHint(lookups.forms, 'Forms', 'Build one in Sites & Forms › Forms.')}
      options={[{ value: 'any', label: 'Any form' }, ...lookups.forms.items.map(item => ({ value: item.id, label: item.name }))]}
      onChange={value => filters({ formId: !value || value === 'any' ? '' : value, formName: lookups.forms.items.find(item => item.id === value)?.name ?? '' })} /> : null}
    {spec.filters.includes('page') ? <Selector label="Landing page" value={f.pageId || 'any'} isLoading={lookups.pages.status === 'loading'}
      options={[{ value: 'any', label: 'Any page' }, ...lookups.pages.items.map(item => ({ value: item.id, label: item.name }))]}
      onChange={value => filters({ pageId: !value || value === 'any' ? '' : value, pageName: lookups.pages.items.find(item => item.id === value)?.name ?? '' })} /> : null}
    {spec.filters.includes('pipeline') ? <Selector label="Pipeline" value={f.pipelineId || 'any'} isLoading={lookups.pipelines.status === 'loading'}
      options={[{ value: 'any', label: 'Any pipeline' }, ...lookups.pipelines.items.map(item => ({ value: item.id, label: item.name }))]}
      onChange={value => filters({ pipelineId: !value || value === 'any' ? '' : value, pipelineName: lookups.pipelines.items.find(item => item.id === value)?.name ?? '' })} /> : null}
    {spec.filters.includes('tag') ? <TextInput label="Tag" isRequired value={f.tag ?? ''} placeholder="e.g. customer" onChange={value => filters({ tag: value.trim() })} /> : null}
    {spec.filters.includes('url') ? <>
      <TextInput label="Link contains" isOptional description="Leave empty for any link. Clicks flagged as mail scanners never count." value={f.urlContains ?? ''} onChange={value => filters({ urlContains: value.trim() })} />
      <Selector label="In which emails" value={f.sameFlow === 'yes' ? 'yes' : 'any'}
        options={[{ value: 'any', label: 'Any email' }, { value: 'yes', label: 'Emails sent by this workflow' }]} onChange={value => filters({ sameFlow: value === 'yes' ? 'yes' : '' })} />
    </> : null}
  </>;
}

function generateSecret() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The settings form for one step. Edits apply to the draft immediately; Save stores the draft. */
export function NodeConfig({ node, flowId, lookups, readOnly, onChange, onDelete }: {
  node: FlowNode; flowId?: string; lookups: BuilderLookups; readOnly: boolean; onChange: (config: Record<string, unknown>) => void; onDelete: () => void;
}) {
  const spec = nodeSpec(node.type);
  const c = node.config ?? {};
  const set = (patch: Record<string, unknown>) => onChange({ ...c, ...patch });
  const Icon = nodeIcons[node.type];
  const issues = nodeIssues(node);

  const body = (() => {
    switch (node.type) {
      case 'wait': return <>
        <SegmentedControl label="Wait type" size="sm" value={c.mode === 'until' ? 'until' : 'duration'} onChange={value => set(value === 'until' ? { mode: 'until' } : { mode: 'duration', amount: numberOr(c.amount, 1), unit: str(c.unit) || 'days' })}>
          <SegmentedControlItem value="duration" label="For a time" />
          <SegmentedControlItem value="until" label="Until a date" />
        </SegmentedControl>
        {c.mode === 'until' ? <label className="ov-stack-sm">
          <Text type="label">Continue on (UTC)</Text>
          <input className="ov-wf-native" type="datetime-local" value={str(c.until).slice(0, 16)} aria-label="Continue on (UTC)"
            onChange={event => set({ until: event.target.value ? new Date(event.target.value + 'Z').toISOString() : '' })}
            style={{ font: 'inherit', padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-background-surface)', color: 'var(--color-text-primary)' }} />
        </label> : <div className="ov-form-grid">
          <NumberInput label="Amount" min={1} max={1000} isIntegerOnly value={numberOr(c.amount)} onChange={value => set({ amount: value })} />
          <Selector label="Unit" value={str(c.unit) || 'days'} options={['minutes', 'hours', 'days', 'weeks'].map(unit => ({ value: unit, label: unit[0].toUpperCase() + unit.slice(1) }))}
            onChange={value => set({ unit: value ?? 'days' })} />
        </div>}
      </>;
      case 'condition': return <>
        <ConditionEditor value={c} onChange={onChange} />
        <Text type="supporting" color="secondary">Contacts who match continue on the Yes path; everyone else takes No. Groups can mix AND and OR, up to {maxConditionDepth} levels deep.</Text>
      </>;
      case 'wait_for_event': return <>
        <EventFields config={c} lookups={lookups} set={set} label="Wait until the contact" />
        <div className="ov-form-grid">
          <NumberInput label="Time out after" min={1} max={1000} isIntegerOnly value={numberOr(c.amount)} onChange={value => set({ amount: value })} />
          <Selector label="Unit" value={str(c.unit) || 'days'} options={['minutes', 'hours', 'days', 'weeks'].map(unit => ({ value: unit, label: unit[0].toUpperCase() + unit.slice(1) }))}
            onChange={value => set({ unit: value ?? 'days' })} />
        </div>
        <Text type="supporting" color="secondary">Contacts who do it continue on Happened as soon as the event arrives; the rest take Timed out when the time is up. Only events after the contact reaches this step count.</Text>
      </>;
      case 'run_flow': {
        const choices = lookups.flows.items.filter(item => item.id !== flowId && item.status !== 'archived');
        return <>
          <Selector label="Workflow to start" hasClear value={str(c.flowId) || null} placeholder="Choose a workflow" isLoading={lookups.flows.status === 'loading'}
            description={lookupHint(lookups.flows, 'Other workflows', 'Create the workflow to start first.')}
            options={choices.map(item => ({ value: item.id, label: item.name, description: item.status === 'published' ? 'Published' : 'Not live: publish it so contacts can enter' }))}
            onChange={value => set({ flowId: value ?? '', flowName: choices.find(item => item.id === value)?.name ?? '' })} />
          <Text type="supporting" color="secondary">The contact enters that workflow’s live version and this one carries on straight away. Loops are refused and workflows can start others at most 3 levels deep. If the contact cannot enter (paused, once only, already in it), the reason is logged and this workflow continues.</Text>
        </>;
      }
      case 'goal': return <>
        <TextInput label="Goal name" isRequired placeholder="e.g. Meeting booked" value={str(c.name)} onChange={value => set({ name: value })} />
        <SegmentedControl label="The goal is met when" size="sm" value={c.kind === 'condition' ? 'condition' : 'event'}
          onChange={value => set(value === 'condition'
            ? { kind: 'condition', condition: Object.keys(record(c.condition)).length ? c.condition : defaultRule() }
            : { kind: 'event', eventType: str(c.eventType) || 'appointment.booked', filters: record(c.filters) })}>
          <SegmentedControlItem value="event" label="The contact does something" />
          <SegmentedControlItem value="condition" label="The contact matches rules" />
        </SegmentedControl>
        {c.kind === 'condition'
          ? <ConditionEditor value={record(c.condition)} onChange={condition => set({ condition })} />
          : <EventFields config={c} lookups={lookups} set={set} label="Event" />}
        <Selector label="If a contact reaches this step without meeting the goal" value={c.notMet === 'exit' ? 'exit' : 'continue'}
          options={[{ value: 'continue', label: 'Continue without a conversion' }, { value: 'exit', label: 'Leave the workflow' }]}
          onChange={value => set({ notMet: value === 'exit' ? 'exit' : 'continue' })} />
        <Text type="supporting" color="secondary">Contacts anywhere earlier in the workflow who meet the goal skip straight here and a conversion is counted in Results. The goal needs no incoming connection. Connect a next step to continue from it, or leave it unconnected to finish the workflow as converted.</Text>
      </>;
      case 'split': return <>
        <NumberInput label="Share for path A (%)" min={1} max={99} isIntegerOnly value={clampPercent(c.percentA)} onChange={value => set({ percentA: value })} />
        <Text type="supporting" color="secondary">Path B gets {100 - clampPercent(c.percentA)}%. Each contact is assigned once and keeps their path on retries.</Text>
        <Selector label="Judge the paths on" value={experimentMetrics.includes(c.metric as never) ? String(c.metric) : 'click'}
          options={experimentMetrics.map(metric => ({ value: metric, label: experimentMetricLabels[metric].label, description: experimentMetricLabels[metric].description }))}
          onChange={value => set({ metric: value ?? 'click' })} />
        <NumberInput label="Measure for (days after the split)" min={1} max={90} isIntegerOnly value={numberOr(c.windowDays, 14)} onChange={value => set({ windowDays: value })} />
        <Text type="supporting" color="secondary">Opens are not used: privacy features and mail scanners load images automatically. Results are in the workflow’s Results tab.</Text>
      </>;
      case 'send_email': return <>
        <Selector label="Email design" hasClear value={str(c.designId) || null} placeholder="Choose an email" isLoading={lookups.designs.status === 'loading'}
          description={lookupHint(lookups.designs, 'Email designs', 'Create one in Marketing › Templates.')}
          options={lookups.designs.items.map(design => ({ value: design.id, label: design.name, description: design.subject }))}
          onChange={value => set({ designId: value ?? '', designName: lookups.designs.items.find(item => item.id === value)?.name ?? '' })} />
        <Text type="supporting" color="secondary">Sent as marketing email through OVELIO’s mailer: consent and suppression are checked first, and a blocked or undelivered message is logged with its reason instead of failing the workflow.</Text>
      </>;
      case 'send_sms': return <>
        <TextArea label="Text message" value={str(c.body)} onChange={value => set({ body: value })} />
        <Text type="supporting" color="secondary">Merge tags such as {'{{contact.first_name | there}}'} work here. Sent through Settings › SMS & WhatsApp only to contacts with SMS consent; anything else is logged as skipped with the reason.</Text>
      </>;
      case 'send_whatsapp': return <>
        <TextInput label="Approved template name" placeholder="order_update" value={str(c.templateName)} onChange={value => set({ templateName: value.trim() })} />
        <TextInput label="Template language" placeholder="en" value={str(c.language)} onChange={value => set({ language: value.trim() })} />
        <TextArea label="Message inside the 24-hour window (optional)" value={str(c.body)} onChange={value => set({ body: value })} />
        <Text type="supporting" color="secondary">Outside the 24-hour customer-service window WhatsApp only delivers approved templates. Contacts without WhatsApp consent are skipped with the reason.</Text>
      </>;
      case 'add_tag': case 'remove_tag': return <TagField key={node.id} label={node.type === 'add_tag' ? 'Tags to add' : 'Tags to remove'} value={c.tags} onChange={tags => set({ tags })} />;
      case 'adjust_score': return <NumberInput label="Points" description="Use a negative number to subtract." min={-1000} max={1000} isIntegerOnly value={numberOr(c.delta)} onChange={value => set({ delta: value })} />;
      case 'create_deal': return <>
        <TextInput label="Deal name" description="Merge tags such as {{contact.full_name}} are filled in." value={str(c.name)} onChange={value => set({ name: value })} />
        <NumberInput label="Value" min={0} value={numberOr(c.amount, 0)} onChange={value => set({ amount: value })} />
        <PipelineStagePicker config={c} lookups={lookups} set={set} />
        <UserPicker label="Owner" value={str(c.ownerId)} lookups={lookups} ownerLabel="Record owner" onChange={value => set({ ownerId: value })} />
        <Text type="supporting" color="secondary">The deal is attributed to this workflow’s campaign.</Text>
      </>;
      case 'move_deal': return <>
        <PipelineStagePicker config={c} lookups={lookups} set={set} stageRequired stageLabel="Move to stage" />
        <Text type="supporting" color="secondary">Moves the deal that started the workflow. Enrolments without a deal skip this step.</Text>
      </>;
      case 'create_task': return <>
        <TextInput label="Title" value={str(c.title)} onChange={value => set({ title: value })} />
        <TextArea label="Notes" isOptional value={str(c.notes)} onChange={value => set({ notes: value })} />
        <div className="ov-form-grid">
          <Selector label="Type" value={str(c.type) || 'follow_up'} options={[['follow_up', 'Follow-up'], ['call', 'Call'], ['email', 'Email'], ['meeting', 'Meeting'], ['todo', 'To-do']].map(([value, label]) => ({ value, label }))} onChange={value => set({ type: value ?? 'follow_up' })} />
          <Selector label="Priority" value={str(c.priority) || 'normal'} options={[['low', 'Low'], ['normal', 'Normal'], ['high', 'High']].map(([value, label]) => ({ value, label }))} onChange={value => set({ priority: value ?? 'normal' })} />
        </div>
        <NumberInput label="Due after (days)" min={0} max={365} isIntegerOnly value={numberOr(c.dueInDays, 0)} onChange={value => set({ dueInDays: value })} />
        <UserPicker label="Assign to" value={c.assignee === 'owner' ? '' : str(c.assignee)} lookups={lookups} ownerLabel="Record owner" onChange={value => set({ assignee: value || 'owner' })} />
      </>;
      case 'notify_owner': return <>
        <TextArea label="Message" value={str(c.message)} onChange={value => set({ message: value })} />
        <UserPicker label="Notify" value={str(c.userId)} lookups={lookups} ownerLabel="Record owner" onChange={value => set({ userId: value })} />
        <Text type="supporting" color="secondary">Appears as a task due today in their task list.</Text>
      </>;
      case 'webhook': return <>
        <TextInput label="URL" placeholder="https://hooks.example.com/ovelio" value={str(c.url)} onChange={value => set({ url: value.trim() })} />
        <div className="ov-stack-sm">
          <TextInput label="Signing secret" description="At least 16 characters. Share it with the receiving system." value={str(c.secret)} onChange={value => set({ secret: value.trim() })} />
          <div><Button size="sm" label="Generate a secret" isDisabled={readOnly} onClick={() => set({ secret: generateSecret() })} /></div>
        </div>
        <Text type="supporting" color="secondary">POSTs JSON with the contact and trigger. Verify X-Ovelio-Signature = sha256=HMAC-SHA256(secret, X-Ovelio-Timestamp + “.” + body). Times out after 10 s; 5xx answers are retried twice, then the enrolment fails with the reason. Private network addresses are refused.</Text>
      </>;
      case 'exit': return <Text color="secondary">Contacts who reach this step leave the workflow and are counted as exited.</Text>;
      default: return null;
    }
  })();

  return <div className="ov-stack-sm">
    <div className="ov-actions ov-actions--between">
      <div className="ov-journeys-panel-head">
        <Text type="label" color="secondary"><span className="ov-actions"><Icon size={14} aria-hidden="true" />{spec.group}</span></Text>
        <Heading level={2}>{spec.label}</Heading>
      </div>
      {node.type !== 'start' && !readOnly ? <IconButton variant="ghost" label="Delete step" icon={<Trash2 size={16} />} onClick={onDelete} /> : null}
    </div>
    <Text type="supporting" color="secondary">{spec.description}</Text>
    <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }} className="ov-stack-sm">{body}</fieldset>
    {issues.length ? <ul className="ov-journeys-issues">{issues.map(issue => <li key={issue} className="ov-journeys-issue" data-level="error">{issue}</li>)}</ul> : null}
  </div>;
}

/* ── Start: triggers and re-entry ─────────────────────────────────────────────────────────────────────── */

function TriggerFilterFields({ trigger, lookups, onChange }: { trigger: FlowTrigger; lookups: BuilderLookups; onChange: (filters: TriggerFilters) => void }) {
  const spec = triggerSpec(trigger.type);
  const f = trigger.filters ?? {};
  const set = (patch: TriggerFilters) => onChange({ ...f, ...patch });
  return <>
    {spec.filters.includes('form') ? <Selector label="Form" value={f.formId || 'any'} isLoading={lookups.forms.status === 'loading'}
      description={lookupHint(lookups.forms, 'Forms', 'Build one in Sites & Forms › Forms.')}
      options={[{ value: 'any', label: 'Any form' }, ...lookups.forms.items.map(item => ({ value: item.id, label: item.name, description: item.status }))]}
      onChange={value => set({ formId: !value || value === 'any' ? '' : value, formName: lookups.forms.items.find(item => item.id === value)?.name ?? '' })} /> : null}
    {spec.filters.includes('page') ? <Selector label="Landing page" value={f.pageId || 'any'} isLoading={lookups.pages.status === 'loading'}
      description={lookupHint(lookups.pages, 'Landing pages', 'Publish one in Sites & Forms.')}
      options={[{ value: 'any', label: 'Any page' }, ...lookups.pages.items.map(item => ({ value: item.id, label: item.name, description: item.status }))]}
      onChange={value => set({ pageId: !value || value === 'any' ? '' : value, pageName: lookups.pages.items.find(item => item.id === value)?.name ?? '' })} /> : null}
    {spec.filters.includes('pipeline') ? <Selector label="Pipeline" value={f.pipelineId || 'any'} isLoading={lookups.pipelines.status === 'loading'}
      options={[{ value: 'any', label: 'Any pipeline' }, ...lookups.pipelines.items.map(item => ({ value: item.id, label: item.name }))]}
      onChange={value => set({ pipelineId: !value || value === 'any' ? '' : value, pipelineName: lookups.pipelines.items.find(item => item.id === value)?.name ?? '', stageId: '', stageName: '' })} /> : null}
    {spec.filters.includes('stage') ? (() => {
      const stages = lookups.pipelines.items.filter(item => !f.pipelineId || item.id === f.pipelineId).flatMap(item => item.stages.map(stage => ({ ...stage, pipeline: item.name })));
      return <Selector label="Moved to stage" value={f.stageId || 'any'}
        options={[{ value: 'any', label: 'Any stage' }, ...stages.map(stage => ({ value: stage.id, label: stage.name, description: f.pipelineId ? undefined : stage.pipeline }))]}
        onChange={value => set({ stageId: !value || value === 'any' ? '' : value, stageName: stages.find(stage => stage.id === value)?.name ?? '' })} />;
    })() : null}
    {spec.filters.includes('tag') ? <TextInput label="Tag" isRequired value={f.tag ?? ''} onChange={value => set({ tag: value.trim() })} placeholder="e.g. customer" /> : null}
    {spec.filters.includes('hook') ? <HookFilter fields={f} onChange={set} /> : null}
    {spec.filters.includes('schedule') ? <ScheduleFields filters={f} onChange={set} /> : null}
    {spec.filters.includes('campaign') ? <Selector label="Campaign" value={f.campaignId || 'any'} isLoading={lookups.campaigns.status === 'loading'}
      options={[{ value: 'any', label: 'Any campaign' }, ...lookups.campaigns.items.map(item => ({ value: item.id, label: item.name }))]}
      onChange={value => set({ campaignId: !value || value === 'any' ? '' : value, campaignName: lookups.campaigns.items.find(item => item.id === value)?.name ?? '' })} /> : null}
  </>;
}

export function browserTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** Schedule trigger fields (JRN-19): when it runs, in which time zone, and who enters. */
function ScheduleFields({ filters, onChange }: { filters: TriggerFilters; onChange: (patch: TriggerFilters) => void }) {
  const [now] = useState(() => new Date());
  const issues = scheduleIssues(filters);
  const next = nextScheduledRun(filters, now);
  return <>
    <SegmentedControl label="Repeat" size="sm" value={filters.frequency === 'weekly' ? 'weekly' : 'daily'}
      onChange={value => onChange(value === 'weekly' ? { frequency: 'weekly', weekday: filters.weekday || '1' } : { frequency: 'daily' })}>
      <SegmentedControlItem value="daily" label="Every day" />
      <SegmentedControlItem value="weekly" label="Every week" />
    </SegmentedControl>
    <div className="ov-form-grid">
      {filters.frequency === 'weekly' ? <Selector label="Day" value={filters.weekday || '1'} options={weekdayNames.map((name, index) => ({ value: String(index + 1), label: name }))}
        onChange={value => onChange({ weekday: value ?? '1' })} /> : null}
      <TextInput label="Time (HH:MM)" placeholder="09:00" value={filters.time ?? ''} onChange={value => onChange({ time: value.trim() })} />
      <TextInput label="Time zone" placeholder="Europe/London" description="An IANA name such as Europe/London or America/New_York." value={filters.timezone ?? ''} onChange={value => onChange({ timezone: value.trim() })} />
    </div>
    <TextInput label="Contacts with tag" placeholder="e.g. renewal-due" value={filters.audienceTag ?? ''} onChange={value => onChange({ audienceTag: value.trim() })} />
    <TextInput label="Lifecycle stage" isOptional placeholder="e.g. Customer" description="With a tag as well, contacts need both." value={filters.audienceStage ?? ''} onChange={value => onChange({ audienceStage: value.trim() })} />
    {issues.length ? <ul className="ov-journeys-issues">{issues.map(issue => <li key={issue} className="ov-journeys-issue" data-level="error">{issue}</li>)}</ul>
      : next ? <Text type="supporting" color="secondary">Once published, the next run is {next.at.toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone: filters.timezone })} ({filters.timezone}). Each run enrols matching contacts once; re-entry rules still apply.</Text> : null}
  </>;
}

function HookFilter({ fields, onChange }: { fields: TriggerFilters; onChange: (patch: Partial<TriggerFilters>) => void }) {
  const hooks = useLookup<NamedOption>(['/journeys/lookups/hooks']);
  const fallback = fields.hookId && !hooks.items.some(item => item.id === fields.hookId)
    ? [{ value: fields.hookId, label: fields.hookName || 'Selected webhook', description: 'Unavailable' }] : [];
  return <Selector label="Inbound webhook" value={fields.hookId || 'any'} isLoading={hooks.status === 'loading'}
    description={lookupHint(hooks, 'Inbound webhooks', 'An administrator can create a webhook in Automations › Webhooks.')}
    options={[{ value: 'any', label: 'Any inbound webhook' }, ...fallback,
      ...hooks.items.map(item => ({ value: item.id, label: item.name, description: item.status === 'paused' ? 'Paused' : undefined }))]}
    onChange={value => onChange({
      hookId: !value || value === 'any' ? '' : value, hookName: hooks.items.find(item => item.id === value)?.name ?? '',
    })} />;
}

export function TriggerPanel({ triggers, reentry, lookups, readOnly, onTriggers, onReentry }: {
  triggers: FlowTrigger[]; reentry: ReentryRule; lookups: BuilderLookups; readOnly: boolean;
  onTriggers: (triggers: FlowTrigger[]) => void; onReentry: (value: ReentryRule) => void;
}) {
  const update = (id: string, patch: Partial<FlowTrigger>) => onTriggers(triggers.map(item => item.id === id ? { ...item, ...patch } : item));
  return <div className="ov-stack-sm">
    <div className="ov-journeys-panel-head">
      <Text type="label" color="secondary">Start</Text>
      <Heading level={2}>Who enters, and when</Heading>
    </div>
    <Text type="supporting" color="secondary">A contact enters when any trigger fires. Published workflows also accept manual enrolment from Test run.</Text>
    <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }} className="ov-stack-sm">
      {triggers.map((trigger, index) => <div key={trigger.id} className="ov-journeys-trigger">
        <div className="ov-actions ov-actions--between">
          <Text weight="medium">{index ? 'Or when' : 'When'}: {describeTrigger(trigger)}</Text>
          {!readOnly ? <IconButton size="sm" variant="ghost" label="Remove trigger" icon={<Trash2 size={14} />} onClick={() => onTriggers(triggers.filter(item => item.id !== trigger.id))} /> : null}
        </div>
        <Selector label="Trigger" value={trigger.type}
          options={flowTriggerSpecs.map(spec => ({ value: spec.type, label: spec.label, description: spec.description }))}
          onChange={value => update(trigger.id, {
            type: (value ?? 'form.submitted') as FlowTriggerType,
            filters: value === 'schedule' ? { frequency: 'daily', time: '09:00', timezone: browserTimeZone() } : {},
          })} />
        <TriggerFilterFields trigger={trigger} lookups={lookups} onChange={filters => update(trigger.id, { filters })} />
      </div>)}
      {!readOnly && triggers.length < 10 ? <div><Button size="sm" icon={<Plus size={14} />} label={triggers.length ? 'Add another trigger' : 'Add a trigger'}
        onClick={() => onTriggers([...triggers, { id: `t${Date.now().toString(36)}`, type: 'form.submitted', filters: {} }])} /></div> : null}
      <SegmentedControl label="Re-entry" size="sm" value={reentry} onChange={value => onReentry(value === 'every_time' ? 'every_time' : 'once')}>
        <SegmentedControlItem value="once" label="Once per contact" />
        <SegmentedControlItem value="every_time" label="Every time" />
      </SegmentedControl>
      <Text type="supporting" color="secondary">{reentry === 'once'
        ? 'A contact goes through this workflow at most once.'
        : 'A contact can enter again on each new trigger, but never while already in it. The workflow never re-triggers itself from its own steps.'}</Text>
    </fieldset>
  </div>;
}
