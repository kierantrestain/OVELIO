// The OVELIO email template gallery: 33 hand-built templates, the 2.0 factory's 30 generated variants (both kept so
// designs that reference their keys keep working) and the 3.0 catalogue composed per industry and use case
// (./catalogue). Every template carries industry, use case, layout and tag metadata for the gallery filters.
import type { EmailTemplateSummary, TemplateCategory } from '@/contracts/studio';
import { campaignTemplates } from './campaigns';
import { catalogueEmails, emailIndustries, emailUseCases } from './catalogue';
import { factoryIndustries as legacyIndustries, factoryTemplates } from './factory';
import { lifecycleTemplates } from './lifecycle';
import { newsletterTemplates } from './newsletters';
import type { EmailTemplate } from './shared';

export type { EmailTemplate } from './shared';
export { catalogueEmails, emailUseCases } from './catalogue';

/** Use case for the 2.0 templates, from their gallery category or factory use case. */
const useCaseByCategory: Record<TemplateCategory, string> = {
  Newsletter: 'editorial-newsletter', Announcement: 'announcement', Promotion: 'offer', 'Welcome series': 'onboarding', Event: 'event',
  'B2B marketing': 'lead-nurture', 'Product launch': 'launch', Transactional: 'transactional', 'E-commerce': 'offer',
  'Customer retention': 'retention', Sales: 'sales-follow-up',
};
const legacyUseCase: Record<string, string> = { newsletter: 'editorial-newsletter', announcement: 'announcement', promotion: 'offer', welcome: 'onboarding', event: 'event', launch: 'launch' };

function withMetadata(template: EmailTemplate, curated: boolean): EmailTemplate {
  const useCase = curated ? useCaseByCategory[template.category] : legacyUseCase[template.useCase ?? ''] ?? useCaseByCategory[template.category];
  return {
    ...template,
    industry: curated ? 'any' : template.industry,
    useCase,
    layout: template.layout ?? (curated ? 'hand-built' : 'factory'),
    tags: template.tags ?? [template.category.toLowerCase(), useCase.replace(/-/g, ' ')],
  };
}

/** The 33 hand-built templates. */
export const emailTemplates: EmailTemplate[] = [...newsletterTemplates, ...campaignTemplates, ...lifecycleTemplates].map(item => withMetadata(item, true));

/** Hand-built templates, the 2.0 factory output and the 3.0 catalogue, as the gallery lists them. */
export const allTemplates: EmailTemplate[] = [...emailTemplates, ...factoryTemplates.map(item => withMetadata(item, false)), ...catalogueEmails];

/** Industries for the gallery filter: the ten 3.0 industries, then the 2.0 factory's, then "Any industry". */
export const factoryIndustries = [...emailIndustries, ...legacyIndustries, { key: 'any', label: 'Any industry' }];
/** Use cases for the gallery filter. */
export const factoryUseCases = emailUseCases.map(item => ({ key: item.key, label: item.label }));

const index = new Map(allTemplates.map(item => [item.key, item]));

export function findTemplate(key: string): EmailTemplate | undefined {
  return index.get(key);
}

export function templateSummary(template: EmailTemplate): EmailTemplateSummary {
  const { mjml: _mjml, ...rest } = template;
  void _mjml;
  const summary = { source: 'curated' as const, ...rest } as EmailTemplateSummary & { signature?: string[] };
  delete summary.signature;
  return summary;
}
