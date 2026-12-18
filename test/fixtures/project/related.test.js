import { expect, it } from 'vitest';
import { fee } from './price.js';
it('charges a fee', () => expect(fee(3)).toBe(4));
