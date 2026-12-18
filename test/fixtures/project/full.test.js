import { expect, it } from 'vitest';
// A runtime-loaded dependency is deliberately outside Vitest's related-file graph.
const { total } = await import(new URL('./price.js', import.meta.url).href);
it('computes the total', () => expect(total(3)).toBe(6));
