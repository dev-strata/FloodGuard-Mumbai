import type { Metadata } from 'next';
import EmergencyWorkspace from '@/components/emergency/EmergencyWorkspace';

export const metadata: Metadata = {
  title: 'Emergency Operations | FloodGuard Mumbai',
  description:
    'Incident assessment, hospital graph exposure screening, route analysis, and volunteer registration for FloodGuard Mumbai Emergency Operations.',
};

export default function DispatchPage() {
  return <EmergencyWorkspace />;
}
