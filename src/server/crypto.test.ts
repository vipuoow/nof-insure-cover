import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, loadKey } from './crypto';

const key = randomBytes(32);

describe('crypto', () => {
  it('암호화한 것을 되돌린다, 같은 글도 매번 다르게 암호화', () => {
    const a = encrypt('손목이 부러졌어요', key);
    expect(decrypt(a, key)).toBe('손목이 부러졌어요');
    expect(encrypt('손목이 부러졌어요', key).equals(a)).toBe(false);
    expect(a.toString('utf8')).not.toContain('손목');
  });
  it('다른 키나 변조된 값은 실패', () => {
    const a = encrypt('비밀', key);
    expect(() => decrypt(a, randomBytes(32))).toThrow();
    a[a.length - 1] ^= 1;
    expect(() => decrypt(a, key)).toThrow();
  });
  it('잘린 값(짧은 인증 태그)은 실패', () => {
    const a = encrypt('', key); // IV 12 + 태그 16 + 빈 암호문
    expect(() => decrypt(a.subarray(0, 16), key)).toThrow();
  });
  it('DATA_KEY는 base64 32바이트만 받는다', () => {
    expect(loadKey(key.toString('base64')).equals(key)).toBe(true);
    expect(() => loadKey(undefined)).toThrow('DATA_KEY');
    expect(() => loadKey(randomBytes(16).toString('base64'))).toThrow('DATA_KEY');
  });
});
