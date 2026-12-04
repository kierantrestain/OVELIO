// OVELIO 3.0 first-run setup (workstream A). GET /api/console/platform/setup → SetupState.

export type SetupStepKey = 'company' | 'brand' | 'contacts' | 'pipeline' | 'mailbox' | 'sending' | 'campaign';

/** done: the workspace shows it is set up. todo: not yet. attention: started but failing (detail says why and how to fix).
 *  skipped: a person chose to come back to it later. unknown: the check could not run (detail says why). */
export type SetupStatus = 'done' | 'todo' | 'attention' | 'skipped' | 'unknown';

export type SetupStep = {
  key: SetupStepKey;
  label: string;
  description: string;
  status: SetupStatus;
  /** What the check found, in words a person can act on. Never claims a connection that was not verified. */
  detail: string;
  href: string;
  action: string;
  /** Essential steps cannot be skipped: without them OVELIO cannot send compliant email. */
  essential: boolean;
  /** Steps without a machine-checkable signal can be confirmed by a person. */
  confirmable: boolean;
};

export type SetupState = { steps: SetupStep[]; done: number; total: number; complete: boolean };
