import { describe, expect, it } from 'vitest';
import type { Ingredient } from '@tend/schema';
import { describeIngredient, matchIngredient } from './index.ts';

const make = (name: string): Ingredient => ({
  id: name, createdAt: 0, updatedAt: 0, deletedAt: null, stock: null, bestBefore: null, restockedAt: null, ...describeIngredient(name),
});

describe('matching ingredients', () => {
  const all = ['vitlök', 'Milk', 'Onion', 'Harissa'].map(make);
  it('knows the same thing in both languages', () => {
    expect(matchIngredient('cloves of garlic'.replace('cloves of ', ''), all).match?.name).toBe('Vitlök');
    expect(matchIngredient('finhackad gul lök', all).match?.name).toBe('Onion');
  });
  it('never links on its own when unsure', () => {
    expect(matchIngredient('coconut milk', all)).toEqual({ match: null, maybe: null });
    expect(matchIngredient('almond milk', all)).toMatchObject({ match: null, maybe: { name: 'Milk' } });
    expect(matchIngredient('harisa', all)).toMatchObject({ match: null, maybe: { name: 'Harissa' } });
    expect(matchIngredient('dragon fruit', all)).toEqual({ match: null, maybe: null });
  });
  it('fills in category and place', () => {
    expect(describeIngredient('grädde')).toMatchObject({ name: 'Grädde', category: 'dairy', location: 'fridge', staple: false });
    expect(describeIngredient('salt och peppar')).toMatchObject({ staple: true });
    expect(describeIngredient('Dragon fruit')).toMatchObject({ category: 'other', aliases: ['dragon fruit'] });
  });
});
