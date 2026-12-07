import { randomUUID } from 'node:crypto';

const LOGIC_TYPES = ['cause_effect', 'comparison', 'classification', 'sequence', 'exception'];
const QUESTION_TYPES = ['mcq', 'ox', 'short_answer'];
const ANGLES = ['forward_inference', 'reverse_trace', 'comparison_boundary', 'trap_counterexample'];
const TRAP_PATTERNS = ['reverse_causality', 'missing_or_reversed_condition', 'neighboring_concept_mixup'];

let aiClient;
const sessionHistory = new Map();
const HISTORY_LIMIT = 60;

async function getClient() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY가 설정되지 않았습니다. .env 파일에 Gemini API 키를 입력하세요.');
  }
  if (!aiClient) {
    const { GoogleGenAI } = await import('@google/genai');
    aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return aiClient;
}

function getModel() {
  return process.env.GEMINI_MODEL || 'gemini-2.5-flash';
}

function parseJsonResponse(response, label) {
  const text = response.text?.trim();
  if (!text) throw new Error(`${label}: Gemini가 빈 응답을 반환했습니다.`);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${label}: JSON 응답을 해석하지 못했습니다. (${error.message})`);
  }
}

function assertImageInput({ imageBase64, mimeType }) {
  if (typeof imageBase64 !== 'string' || imageBase64.length === 0) {
    throw new Error('imageBase64는 비어 있지 않은 Base64 문자열이어야 합니다.');
  }
  if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(mimeType || '')) {
    throw new Error('지원하는 mimeType은 image/png, image/jpeg, image/webp, image/gif입니다.');
  }
  const normalized = imageBase64.replace(/^data:image\/[\w.+-]+;base64,/, '').replace(/\s/g, '');
  if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1) {
    throw new Error('imageBase64 형식이 올바르지 않습니다.');
  }
  return normalized;
}

/** Recognize a study image and produce a source-faithful Markdown summary. */
export async function summarizeStudyImage({ imageBase64, mimeType, subjectHint }) {
  const data = assertImageInput({ imageBase64, mimeType });
  const hint = subjectHint?.trim() ? `과목/주제 힌트: ${subjectHint.trim()}` : '과목 힌트 없음';
  const prompt = `너는 학습 자료를 정확하게 정리하는 도우미다. 첨부 이미지에 실제로 보이는 정보만 사용해 한국어 Markdown 요약을 작성하라.\n${hint}\n\n요구사항:\n- 핵심 개념과 정의\n- 작동/발생 조건\n- 인과 관계와 흐름\n- 단계·순서 및 분류 체계\n- 예외, 주의사항, 함정\n- 이미지에 적힌 핵심 수치·단위\n- 글자가 판독되지 않거나 이미지에 근거가 없는 내용은 추측하지 말고 [판독 불가] 또는 [자료에 없음]으로 표시\n- 원문에서 서로 모순되는 내용이 보이면 임의로 해결하지 말고 그대로 구분해 표시\n- 학습에 필요한 세부사항을 생략하지 말 것`;
  const response = await (await getClient()).models.generateContent({
    model: getModel(),
    contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType, data } }] }],
  });
  const summary = response.text?.trim();
  if (!summary) throw new Error('이미지 요약 결과가 비어 있습니다.');
  return { studySummary: summary, model: getModel() };
}

/** Extract independently testable logical fragments from a Markdown summary. */
export async function extractLogicStructure({ studySummary }) {
  if (typeof studySummary !== 'string' || studySummary.trim().length < 10) {
    throw new Error('studySummary는 10자 이상의 요약 문자열이어야 합니다.');
  }
  const prompt = `다음 학습 요약에서 실제로 근거가 있는 출제용 논리 조각을 추출하라. 문장 단위로 무작정 자르지 말고 하나의 검증 가능한 관계를 하나의 조각으로 만든다. 자료에 없는 사실은 추가하지 않는다.\n\n허용 type: ${LOGIC_TYPES.join(', ')}\n각 항목 필수 필드: id(고유 문자열), type, summary(독립적으로 이해 가능한 핵심 관계), trap_hint(혼동하거나 오답으로 만들기 쉬운 지점; 근거 없으면 빈 문자열).\n가능하면 서로 다른 개념·조건·단계가 균형 있게 포함되도록 한다. 유효한 조각이 없으면 빈 배열을 반환한다.\n응답은 아래 JSON 형식만 반환한다: {"logicFragments":[{"id":"L1","type":"cause_effect","summary":"...","trap_hint":"..."}]}\n\n학습 요약:\n${studySummary}`;
  const response = await (await getClient()).models.generateContent({
    model: getModel(),
    contents: prompt,
    config: { responseMimeType: 'application/json' },
  });
  const parsed = parseJsonResponse(response, '논리 구조 추출');
  const fragments = parsed.logicFragments;
  if (!Array.isArray(fragments)) throw new Error('논리 구조 응답에 logicFragments 배열이 없습니다.');
  const seen = new Set();
  const logicFragments = fragments.map((item, index) => {
    if (!item || !LOGIC_TYPES.includes(item.type) || typeof item.summary !== 'string' || !item.summary.trim()) {
      throw new Error(`논리 조각 ${index + 1}의 필드가 올바르지 않습니다.`);
    }
    let id = String(item.id || `L${index + 1}`).trim();
    if (seen.has(id)) id = `${id}-${index + 1}`;
    seen.add(id);
    return { id, type: item.type, summary: item.summary.trim(), trap_hint: String(item.trap_hint || '').trim() };
  });
  return { logicFragments };
}

function randomInt(max) {
  return Math.floor(Math.random() * max);
}

function shuffled(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function chooseCombinations(fragments, count, sessionId, allowedTypes) {
  const history = sessionHistory.get(sessionId) || [];
  const used = new Set(history);
  const candidates = [];
  for (const fragment of fragments) {
    for (const angle of ANGLES) {
      for (const type of allowedTypes) {
        candidates.push({ fragment, angle, type, key: `${fragment.id}|${angle}|${type}` });
      }
    }
  }
  const fresh = shuffled(candidates.filter(item => !used.has(item.key)));
  const fallback = shuffled(candidates.filter(item => used.has(item.key)));
  const ordered = [...fresh, ...fallback];
  const selected = ordered.slice(0, count);
  while (selected.length < count) selected.push(...shuffled(candidates).slice(0, count - selected.length));
  const updated = [...history, ...selected.map(item => item.key)].slice(-HISTORY_LIMIT);
  sessionHistory.set(sessionId, updated);
  return selected;
}

/** Generate new questions at request time; only combination history is retained. */
export async function generateInstantQuiz({ logicFragments, questionCount = 5, allowedTypes = QUESTION_TYPES, sessionId = 'default' }) {
  if (!Array.isArray(logicFragments) || logicFragments.length === 0) {
    throw new Error('출제할 논리 조각이 없습니다. 먼저 학습 자료를 요약하고 논리 구조를 추출하세요.');
  }
  if (!Number.isInteger(questionCount) || questionCount < 1 || questionCount > 30) {
    throw new Error('questionCount는 1~30 사이의 정수여야 합니다.');
  }
  if (!Array.isArray(allowedTypes) || allowedTypes.length === 0 || allowedTypes.some(type => !QUESTION_TYPES.includes(type))) {
    throw new Error(`allowedTypes는 ${QUESTION_TYPES.join(', ')} 중 하나 이상이어야 합니다.`);
  }
  const uniqueTypes = [...new Set(allowedTypes)];
  const selections = chooseCombinations(logicFragments, questionCount, String(sessionId), uniqueTypes);
  const seedId = randomUUID();
  const plan = selections.map((item, index) => ({
    number: index + 1,
    logic_id: item.fragment.id,
    logic_type: item.fragment.type,
    logic_summary: item.fragment.summary,
    trap_hint: item.fragment.trap_hint,
    angle: item.angle,
    type: item.type,
    trapPattern: item.type === 'mcq' ? TRAP_PATTERNS[randomInt(TRAP_PATTERNS.length)] : null,
  }));
  const prompt = `너는 엄밀한 시험문제 출제자다. 제공된 논리 조각만 근거로 새 문제를 작성하라. 외부 지식을 넣지 않는다. 각 문항은 서로 다른 표현과 사고 방향을 사용한다.\n\n질문 각도 해석:\n- forward_inference: 조건/개념에서 결과/핵심 추론\n- reverse_trace: 결과/사례에서 원인/전제 역추적\n- comparison_boundary: 두 개념·조건의 경계와 차이 비교(근거가 부족하면 해당 조각 내 비교 가능한 요소만 사용)\n- trap_counterexample: 잘못된 전제, 뒤집힌 인과, 예외 상황 판별\n\n문항 생성 규칙:\n- mcq: 정확히 4개 보기, 정답은 보기 문구와 완전히 일치. 오답은 논리적으로 그럴듯하되 제공 자료와 모순되게 만든다. 지정된 trapPattern을 반영한다.\n- ox: options는 빈 배열, answer는 반드시 O 또는 X\n- short_answer: options는 빈 배열, answer는 간결한 모범답안, keywords는 필수 채점 키워드 배열\n- 모든 문항에 explanation을 작성하고, 근거가 된 논리 조각을 설명한다.\n- 모호하거나 자료에 없는 세부사항을 정답으로 요구하지 않는다.\n\n요청 seed: ${seedId}\n출제 계획(JSON): ${JSON.stringify(plan)}\n\n아래 JSON 형식만 반환: {"questions":[{"number":1,"type":"mcq","angle":"forward_inference","logic_id":"L1","question":"...","options":["...","...","...","..."],"answer":"...","keywords":[],"explanation":"..."}]}`;
  const response = await (await getClient()).models.generateContent({
    model: getModel(),
    contents: prompt,
    config: { responseMimeType: 'application/json' },
  });
  const parsed = parseJsonResponse(response, '퀴즈 생성');
  if (!Array.isArray(parsed.questions) || parsed.questions.length !== selections.length) {
    throw new Error('퀴즈 생성 결과의 문항 수가 요청한 수와 일치하지 않습니다. 다시 실행하세요.');
  }
  const questions = parsed.questions.map((question, index) => {
    const expected = plan[index];
    if (question.type !== expected.type) throw new Error(`${index + 1}번 문항의 유형이 출제 계획과 다릅니다.`);
    if (typeof question.question !== 'string' || !question.question.trim() || typeof question.answer !== 'string' || !question.answer.trim()) {
      throw new Error(`${index + 1}번 문항의 질문 또는 정답이 비어 있습니다.`);
    }
    const options = question.type === 'mcq' ? question.options : [];
    if (question.type === 'mcq' && (!Array.isArray(options) || options.length !== 4 || new Set(options).size !== 4 || !options.includes(question.answer))) {
      throw new Error(`${index + 1}번 객관식 문항의 보기/정답 형식이 올바르지 않습니다.`);
    }
    if (question.type === 'ox' && !['O', 'X'].includes(question.answer)) {
      throw new Error(`${index + 1}번 OX 문항의 정답은 O 또는 X여야 합니다.`);
    }
    return {
      number: index + 1,
      type: expected.type,
      angle: expected.angle,
      logic_id: expected.logic_id,
      question: question.question.trim(),
      options,
      answer: question.answer.trim(),
      ...(expected.type === 'short_answer' ? { keywords: Array.isArray(question.keywords) ? question.keywords : [] } : {}),
      explanation: String(question.explanation || '').trim(),
    };
  });
  return { seed_id: seedId, questions };
}

export async function createQuizFromImage(input) {
  const summaryResult = await summarizeStudyImage(input);
  const logicResult = await extractLogicStructure({ studySummary: summaryResult.studySummary });
  const quiz = await generateInstantQuiz({
    logicFragments: logicResult.logicFragments,
    questionCount: input.questionCount ?? 5,
    allowedTypes: input.allowedTypes ?? QUESTION_TYPES,
    sessionId: input.sessionId ?? 'default',
  });
  return {
    study_summary: summaryResult.studySummary,
    logic_fragments: logicResult.logicFragments,
    ...quiz,
  };
}

export function clearSessionHistory(sessionId) {
  sessionHistory.delete(String(sessionId));
}

export const quizConstants = Object.freeze({ LOGIC_TYPES, QUESTION_TYPES, ANGLES, TRAP_PATTERNS });
