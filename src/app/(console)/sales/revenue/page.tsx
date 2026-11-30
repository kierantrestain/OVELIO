import { RevenueWorkspace } from '@/components/revenue/receivables';

export const metadata = { title: 'Revenue' };

export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  return <RevenueWorkspace initialView={view === 'receivables' ? 'Receivables' : view === 'reconciliation' ? 'Reconciliation' : 'Overview'} />;
}
