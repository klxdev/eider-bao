import { expect, it, vi } from 'vitest';
import { jest } from '@jest/globals';
import { add } from '../math';
vi.mock('../math', () => ({ add: vi.fn(() => 'vitest') }));
it('imports from vitest', () => { expect(add(1, 2)).toBe('vitest'); expect(typeof jest.fn).toBe('function'); });
