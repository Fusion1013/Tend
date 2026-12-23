import type { LaundryType } from '@tend/schema';
export const laundryPresets: Pick<LaundryType, 'name' | 'washMin' | 'drying' | 'dryMin'>[] = [
  { name: 'Darks', washMin: 90, drying: 'rack', dryMin: 24 * 60 },
  { name: 'Lights', washMin: 90, drying: 'rack', dryMin: 24 * 60 },
  { name: 'Towels', washMin: 130, drying: 'rack', dryMin: 24 * 60 },
  { name: 'Sheets', washMin: 130, drying: 'rack', dryMin: 24 * 60 },
  { name: 'Delicates', washMin: 45, drying: 'rack', dryMin: 18 * 60 },
  { name: 'Sports', washMin: 60, drying: 'rack', dryMin: 12 * 60 },
];
