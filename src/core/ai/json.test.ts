import { describe, it, expect } from 'vitest';
import { parseAiJson } from './json';

describe('parseAiJson', () => {
  it('그냥 JSON', () => expect(parseAiJson(' {"a":1} ')).toEqual({ a: 1 }));
  it('```json 울타리를 벗긴다', () => expect(parseAiJson('```json\n{"a":1}\n```')).toEqual({ a: 1 }));
  it('언어 표시 없는 울타리도 벗긴다', () => expect(parseAiJson('```\n[1,2]\n```')).toEqual([1, 2]));
  it('울타리 안이 깨졌으면 형식 오류', () => expect(() => parseAiJson('```json\n{"a":\n```')).toThrow('AI 응답 형식 오류'));
  it('JSON이 아니면 형식 오류', () => expect(() => parseAiJson('보장됩니다')).toThrow('AI 응답 형식 오류'));
});
