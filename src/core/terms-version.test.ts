import { describe, expect, it } from 'vitest';
import { pickTermsVersion } from './terms-version';

const versions = [
  { id: 'a', from: '2025-01-01', to: '2025-03-31' },
  { id: 'b', from: '2025-01-10', to: '2025-03-31' },
  { id: 'c', from: '2025-04-01', to: null },
];

describe('pickTermsVersion', () => {
  it('picks the latest version on sale at the contract date', () => {
    expect(pickTermsVersion(versions, '2025-03-26')?.id).toBe('b');
  });
  it('returns null before any version', () => {
    expect(pickTermsVersion(versions, '2024-12-31')).toBeNull();
  });
  it('open-ended version covers today', () => {
    expect(pickTermsVersion(versions, '2026-11-02')?.id).toBe('c');
  });
  it('boundary days are included', () => {
    expect(pickTermsVersion(versions, '2025-03-31')?.id).toBe('b');
    expect(pickTermsVersion(versions, '2025-04-01')?.id).toBe('c');
  });
});
