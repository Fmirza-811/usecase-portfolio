import type { Metadata } from 'next';
import { NexaUsageDashboard } from './nexa-usage-dashboard';

export const metadata: Metadata = {
  title: 'NEXA Usage',
  description: 'NEXA adoption and operations since launch, from Langfuse',
};

export default function NexaUsagePage() {
  return <NexaUsageDashboard />;
}
