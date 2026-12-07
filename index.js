try { process.loadEnvFile(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  summarizeStudyImage,
  extractLogicStructure,
  generateInstantQuiz,
  createQuizFromImage,
  quizConstants,
} from './quizEngine.js';

const server = new McpServer({
  name: 'instant-quiz-mcp',
  version: '1.0.0',
});

const imageInput = {
  imageBase64: z.string().min(1).max(25_000_000).describe('이미지 파일의 Base64 문자열(data URL 접두사는 선택 사항)'),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']),
  subjectHint: z.string().max(200).optional().describe('선택적 과목 또는 주제 힌트'),
};

const allowedTypesSchema = z.array(z.enum(quizConstants.QUESTION_TYPES)).min(1).optional();

function toolResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function toolError(error) {
  console.error(`[instant-quiz-mcp] ${error.stack || error.message || error}`);
  return { isError: true, content: [{ type: 'text', text: error.message || '알 수 없는 오류가 발생했습니다.' }] };
}

server.registerTool(
  'summarize_study_image',
  {
    title: '학습 이미지 요약',
    description: '학습 이미지에서 핵심 개념, 정의, 조건, 인과 흐름, 예외, 주의사항 및 수치를 추출해 Markdown으로 요약합니다. 이미지에 없는 지식은 추가하지 않습니다.',
    inputSchema: imageInput,
  },
  async (args) => {
    try { return toolResult(await summarizeStudyImage(args)); }
    catch (error) { return toolError(error); }
  },
);

server.registerTool(
  'extract_logic_structure',
  {
    title: '논리 구조 추출',
    description: '학습 요약에서 인과·조건, 비교, 분류, 순서, 예외 유형의 출제용 논리 조각 배열을 추출합니다.',
    inputSchema: { studySummary: z.string().min(10).max(100_000) },
  },
  async (args) => {
    try { return toolResult(await extractLogicStructure(args)); }
    catch (error) { return toolError(error); }
  },
);

server.registerTool(
  'generate_instant_quiz',
  {
    title: '즉석 퀴즈 생성',
    description: '논리 조각을 무작위 샘플링하고 질문 각도·문제 유형을 조합해 새로운 객관식/OX/주관식 문제를 생성합니다. sessionId별 최근 조합을 우선 회피합니다.',
    inputSchema: {
      logicFragments: z.array(z.object({
        id: z.string().min(1),
        type: z.enum(quizConstants.LOGIC_TYPES),
        summary: z.string().min(1),
        trap_hint: z.string().default(''),
      })).min(1),
      questionCount: z.number().int().min(1).max(30).default(5),
      allowedTypes: allowedTypesSchema,
      sessionId: z.string().min(1).max(200).default('default'),
    },
  },
  async (args) => {
    try { return toolResult(await generateInstantQuiz(args)); }
    catch (error) { return toolError(error); }
  },
);

server.registerTool(
  'create_quiz_from_image',
  {
    title: '이미지에서 퀴즈 원샷 생성',
    description: '이미지 요약 → 논리 구조 추출 → 즉석 퀴즈 생성 파이프라인을 순서대로 실행하고 전체 결과를 반환합니다.',
    inputSchema: {
      ...imageInput,
      questionCount: z.number().int().min(1).max(30).default(5),
      allowedTypes: allowedTypesSchema,
      sessionId: z.string().min(1).max(200).default('default'),
    },
  },
  async (args) => {
    try { return toolResult(await createQuizFromImage(args)); }
    catch (error) { return toolError(error); }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error('[instant-quiz-mcp] MCP server started (stdio)');
