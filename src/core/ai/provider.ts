import { FakeProvider } from './fake';
import { ClaudeCodeProvider } from './claude-code';

export type AiTask = 'readCertificate' | 'extractCoverages' | 'judge';

// 결과는 JSON 문자열
export interface AiProvider {
  run(task: AiTask, prompt: string): Promise<string>;
}

export function getProvider(mode = process.env.AI_MODE ?? 'fake'): AiProvider {
  switch (mode) {
    case 'fake':
      return new FakeProvider({});
    case 'claude-code':
      return new ClaudeCodeProvider();
    case 'api':
      throw new Error('Claude API는 비용 승인 전에는 쓸 수 없습니다');
    default:
      throw new Error(`알 수 없는 AI_MODE: ${mode}`);
  }
}
