import { Suspense } from 'react';
import { CrmLeads } from '@/components/crm/leads';

export const metadata = { title: 'Leads' };

export default function Page() {
  return <Suspense><CrmLeads /></Suspense>;
}
