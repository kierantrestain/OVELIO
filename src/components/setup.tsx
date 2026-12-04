'use client';

// OVELIO 3.0 first-run setup (workstream A). Seven steps from company details to a first newsletter. Each status is
// read from the workspace's real configuration (src/server/setup.ts); non-essential steps can be skipped and resumed.
import { AlertTriangle, Check, CircleDashed, CircleHelp, SkipForward } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import type { SetupState, SetupStatus, SetupStep } from '@/contracts/setup';
import { api, useAction, useResource } from './client';
import { AsyncState, Feedback, PageHeader, Panel, StatusBadge } from './ui';
import type { Tone } from './ui';

const statusLabel: Record<SetupStatus, { label: string; tone: Tone }> = {
  done: { label: 'Done', tone: 'success' },
  todo: { label: 'To do', tone: 'neutral' },
  attention: { label: 'Needs attention', tone: 'warning' },
  skipped: { label: 'Skipped for now', tone: 'neutral' },
  unknown: { label: 'Could not check', tone: 'warning' },
};

const statusIcon: Record<SetupStatus, typeof Check> = { done: Check, todo: CircleDashed, attention: AlertTriangle, skipped: SkipForward, unknown: CircleHelp };

export function SetupPage() {
  const state = useResource<SetupState>('/platform/setup');
  const action = useAction();
  const choose = (step: SetupStep, choice: 'skip' | 'confirm' | 'resume', message: string) => void action.run(async () => {
    await api<SetupState>(`/platform/setup/${step.key}`, 'POST', { choice });
    state.refresh();
  }, message);
  const data = state.data;
  const next = data?.steps.find(step => step.status === 'todo' || step.status === 'attention' || step.status === 'unknown');

  return <div className="ov-stack ov-setup">
    <PageHeader title="Get OVELIO set up" description="Seven steps from an empty workspace to your first newsletter. Skip anything you want to come back to; essential steps stay until they are done."
      actions={next ? <Button variant="primary" label={`Next: ${next.label}`} href={next.href} /> : undefined} />
    <Feedback error={action.error} />
    {!data ? <AsyncState loading={state.loading} error={state.error} retry={state.refresh} /> : <>
      <Panel>
        <div className="ov-setup-progress">
          <div>
            <Text weight="semibold">{data.complete ? 'Setup complete' : `${data.done} of ${data.total} done`}</Text>
            <Text type="supporting" color="secondary">{data.complete ? 'Skipped steps stay here whenever you want to finish them.' : 'Statuses are checked live each time you open this page.'}</Text>
          </div>
          <div className="ov-setup-bar" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={data.total} aria-valuenow={data.done}>
            <span style={{ width: `${(data.done / data.total) * 100}%` }} />
          </div>
        </div>
      </Panel>
      <ol className="ov-setup-steps">
        {data.steps.map((step, index) => {
          const Icon = statusIcon[step.status];
          const meta = statusLabel[step.status];
          return <li key={step.key} className="ov-setup-step" data-status={step.status}>
            <span className="ov-setup-icon" aria-hidden="true"><Icon size={16} /></span>
            <div className="ov-setup-body">
              <div className="ov-setup-title">
                <Text weight="semibold">{index + 1}. {step.label}</Text>
                <StatusBadge label={meta.label} tone={meta.tone} />
                {step.essential ? <Text type="supporting" color="secondary">Essential</Text> : null}
              </div>
              <Text type="supporting" color="secondary">{step.description}</Text>
              <Text type="supporting">{step.detail}</Text>
            </div>
            <div className="ov-actions ov-setup-actions">
              {step.status !== 'done' ? <Button size="sm" variant={step === next ? 'primary' : 'secondary'} label={step.action} href={step.href} /> : <Button size="sm" variant="ghost" label="Open" href={step.href} />}
              {step.confirmable && step.status !== 'done' ? <Button size="sm" variant="ghost" label="Mark as reviewed" isDisabled={action.busy}
                onClick={() => choose(step, 'confirm', `${step.label} marked as reviewed.`)} /> : null}
              {!step.essential && (step.status === 'todo' || step.status === 'attention' || step.status === 'unknown') ? <Button size="sm" variant="ghost" label="Skip for now" isDisabled={action.busy}
                onClick={() => choose(step, 'skip', `${step.label} skipped. It stays on this page.`)} /> : null}
              {step.status === 'skipped' ? <Button size="sm" variant="ghost" label="Resume" isDisabled={action.busy}
                onClick={() => choose(step, 'resume', `${step.label} is back on your list.`)} /> : null}
            </div>
          </li>;
        })}
      </ol>
    </>}
  </div>;
}
