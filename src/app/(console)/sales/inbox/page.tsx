import { SalesInbox } from '@/components/crm/settings';

export const metadata = { title: 'Inbox' };

export default async function Page({ searchParams }: { searchParams: Promise<{ chat?: string }> }) {
  const { chat } = await searchParams;
  return <SalesInbox chatId={typeof chat === 'string' && /^[0-9a-f-]{36}$/.test(chat) ? chat : undefined} />;
}
