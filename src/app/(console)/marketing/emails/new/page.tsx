import { NewNewsletter } from '@/components/studio/newsletter';

export const metadata = { title: 'Create newsletter' };

/** Creates a persistent newsletter draft (from ?template=<key> or ?design=<id> when given) and opens it. */
export default async function Page({ searchParams }: { searchParams: Promise<{ template?: string; design?: string }> }) {
  const params = await searchParams;
  const template = /^[a-z0-9-]{1,60}$/.test(params.template ?? '') ? params.template : undefined;
  const design = /^[0-9a-f-]{36}$/.test(params.design ?? '') ? params.design : undefined;
  return <NewNewsletter template={template} design={design} />;
}
