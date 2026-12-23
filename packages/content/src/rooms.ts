import type { Trackable } from '@tend/schema';

export type ChorePreset = { title: string; days: number | null; effort: Trackable['effort'] };
export type RoomTemplate = { name: string; icon: string; chores: ChorePreset[] };
const c = (title: string, days: number | null, effort: Trackable['effort'] = 'S'): ChorePreset => ({ title, days, effort });

export const roomTemplates: RoomTemplate[] = [
  { name: 'Kitchen', icon: '🍳', chores: [
    c('Wipe counters', 2), c('Take out kitchen trash', 3), c('Clean stovetop', 7), c('Clean sink', 7), c('Mop kitchen floor', 14, 'M'),
    c('Clean fridge', 30, 'M'), c('Clean oven', 60, 'L'), c('Descale kettle', 60)] },
  { name: 'Bathroom', icon: '🛁', chores: [
    c('Clean sink and mirror', 7), c('Clean toilet', 7), c('Clean shower', 14, 'M'), c('Wash bathmats', 14), c('Descale shower head', 90)] },
  { name: 'Bedroom', icon: '🛏️', chores: [
    c('Change sheets', 14, 'M'), c('Vacuum bedroom', 7), c('Wash pillows', 90, 'M'), c('Rotate mattress', 180)] },
  { name: 'Living room', icon: '🛋️', chores: [
    c('Vacuum living room', 7), c('Dust shelves', 14), c('Vacuum the sofa', 30, 'M')] },
  { name: 'Hallway', icon: '🚪', chores: [c('Sweep hallway', 7), c('Wash doormat', 60)] },
  { name: 'Balcony', icon: '🌤️', chores: [c('Sweep balcony', 30), c('Clean balcony furniture', 90, 'M')] },
  { name: 'Whole home', icon: '🏡', chores: [
    c('Dust surfaces', 14, 'M'), c('Take out recycling', null), c('Clean windows', 90, 'L'), c('Test smoke alarms', 90)] },
];
export const emptyRoom: RoomTemplate = { name: '', icon: '🌿', chores: [] };
