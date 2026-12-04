import { EmailStudio } from '@/components/studio/editor';

export const metadata = { title: 'Email studio' };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ returnTo?: string }> }) {
  const { id } = await params;
  // Only a newsletter draft page is a valid return target, so the link cannot be pointed elsewhere.
  const raw = (await searchParams).returnTo ?? '';
  const returnTo = /^\/marketing\/emails\/drafts\/[0-9a-f-]{36}$/.test(raw) ? raw : undefined;
  return <EmailStudio key={id} id={id} returnTo={returnTo} />;
}
