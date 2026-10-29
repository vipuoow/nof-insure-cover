import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// AES-256-GCM. 저장 형식: IV(12) | 인증 태그(16) | 암호문
export function encrypt(plain: string, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

export function decrypt(buf: Buffer, key: Buffer): string {
  if (buf.length < 28) throw new Error('암호화된 값이 잘렸습니다');
  // 태그 길이를 16바이트로 못 박는다 (짧은 태그를 받아 주는 Node 버전도 있음)
  const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}

// 키는 환경 변수 DATA_KEY(base64, 32바이트)에만 둔다
export function loadKey(value: string | undefined): Buffer {
  const key = Buffer.from(value ?? '', 'base64');
  if (key.length !== 32) throw new Error('DATA_KEY가 없거나 32바이트(base64)가 아닙니다');
  return key;
}
