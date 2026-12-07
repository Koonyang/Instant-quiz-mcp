import test from 'node:test';
import assert from 'node:assert/strict';
import { clearSessionHistory, quizConstants } from '../quizEngine.js';

test('exports the required logic and question types', () => {
  assert.deepEqual(quizConstants.LOGIC_TYPES, [
    'cause_effect', 'comparison', 'classification', 'sequence', 'exception',
  ]);
  assert.deepEqual(quizConstants.QUESTION_TYPES, ['mcq', 'ox', 'short_answer']);
});

test('session history can be cleared safely', () => {
  assert.equal(clearSessionHistory('test-session'), undefined);
});

test('rejects malformed image inputs before contacting Gemini', async () => {
  const { summarizeStudyImage } = await import('../quizEngine.js');
  await assert.rejects(
    summarizeStudyImage({ imageBase64: 'not-base64!', mimeType: 'image/png' }),
    /Base64 형식이 올바르지 않습니다/
  );
});

test('rejects empty logic summaries before contacting Gemini', async () => {
  const { extractLogicStructure } = await import('../quizEngine.js');
  await assert.rejects(extractLogicStructure({ studySummary: '짧음' }), /10자 이상의 요약/);
});

test('reports a missing Gemini key clearly', async () => {
  const { generateInstantQuiz } = await import('../quizEngine.js');
  const previous = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    await assert.rejects(
      generateInstantQuiz({
        logicFragments: [{ id: 'L1', type: 'cause_effect', summary: '조건과 결과', trap_hint: '' }],
        questionCount: 1,
        sessionId: 'missing-key-test'
      }),
      /GEMINI_API_KEY가 설정되지 않았습니다/
    );
  } finally {
    if (previous !== undefined) process.env.GEMINI_API_KEY = previous;
  }
});
