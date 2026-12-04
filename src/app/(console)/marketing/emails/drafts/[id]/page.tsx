import { NewsletterDraftPage } from '@/components/studio/newsletter';

export const metadata = { title: 'Newsletter' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <NewsletterDraftPage key={id} id={id} />;
}
