// The OVELIO email template gallery: 33 hand-built, editable MJML templates (three in each of eleven categories),
// followed by the factory's generated variants.
import type { EmailTemplateSummary } from '@/contracts/studio';
import { campaignTemplates } from './campaigns';
import { factoryIndustries, factoryTemplates, factoryUseCases } from './factory';
import { lifecycleTemplates } from './lifecycle';
import { newsletterTemplates } from './newsletters';
import type { EmailTemplate } from './shared';

export type { EmailTemplate } from './shared';

/** The 33 hand-built templates. */
export const emailTemplates: EmailTemplate[] = [...newsletterTemplates, ...campaignTemplates, ...lifecycleTemplates];

/** Hand-built templates followed by the factory output, as the gallery lists them. */
export const allTemplates: EmailTemplate[] = [...emailTemplates, ...factoryTemplates];

export { factoryIndustries, factoryUseCases };

export function findTemplate(key: string): EmailTemplate | undefined {
  return allTemplates.find(item => item.key === key);
}

export function templateSummary(template: EmailTemplate): EmailTemplateSummary {
  const { mjml: _mjml, ...summary } = template;
  void _mjml;
  return { source: 'curated', ...summary };
}
