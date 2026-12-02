const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PALACES = ['경복궁', '창덕궁', '창경궁', '덕수궁', '종묘'];
const GROUPS = ['유료', '무료', '내국인', '영어권', '일어권', '중어권', '기타외국인', '외국인', '전체'];
const SOURCE = '국가유산청 궁능유적본부 「4대궁 관람객 수 현황」, 공공데이터포털';
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

function readRows() {
  const csv = fs.readFileSync(path.join(process.cwd(), 'data', 'visitors.csv'), 'utf8').replace(/^\uFEFF/, '').trim();
  const [head, ...lines] = csv.split(/\r?\n/);
  const headers = head.split(',');
  return lines.filter(Boolean).map(line => {
    const cells = line.split(',');
    return Object.fromEntries(headers.map((name, i) => [name, i === 0 ? cells[i] : Number(cells[i])]));
  });
}

function valueFor(row, palace, category) {
  if (category === '전체') return Number(row[`${palace}(유료)`] || 0) + Number(row[`${palace}(무료)`] || 0);
  if (category === '외국인') return ['영어권', '일어권', '중어권', '기타외국인'].reduce((n, group) => n + Number(row[`${palace}(${group})`] || 0), 0);
  return Number(row[`${palace}(${category})`] || 0);
}

function visitorStats({ palace, category, start_date, end_date, operation }) {
  if (!PALACES.includes(palace)) return { error: `궁궐 이름은 다음 중 하나여야 합니다: ${PALACES.join(', ')}` };
  if (!GROUPS.includes(category)) return { error: `분류는 다음 중 하나여야 합니다: ${GROUPS.join(', ')}` };
  if (!['sum', 'average', 'max', 'min', 'count'].includes(operation)) return { error: '지원하지 않는 계산입니다.' };
  if (!/^2025-\d{2}-\d{2}$/.test(start_date) || !/^2025-\d{2}-\d{2}$/.test(end_date) || start_date > end_date) return { error: '2025년 안의 올바른 날짜 범위를 입력해 주세요.' };
  const values = readRows().filter(row => row.일자 >= start_date && row.일자 <= end_date)
    .map(row => ({ date: row.일자, value: valueFor(row, palace, category) }));
  if (!values.length) return { error: '해당 기간에 자료가 없습니다.' };
  let value;
  if (operation === 'sum') value = values.reduce((n, item) => n + item.value, 0);
  if (operation === 'average') value = Math.round(values.reduce((n, item) => n + item.value, 0) / values.length * 100) / 100;
  if (operation === 'max') value = Math.max(...values.map(item => item.value));
  if (operation === 'min') value = Math.min(...values.map(item => item.value));
  if (operation === 'count') value = values.length;
  const extreme = ['max', 'min'].includes(operation)
    ? values.filter(item => item.value === value).map(item => item.date)
    : undefined;
  return { tool: 'visitor_stats', palace, category, start_date, end_date, operation, value, days_included: values.length, ...(extreme ? { dates: extreme } : {}), source: SOURCE };
}

function searchDocuments({ query, k = 4 }) {
  const q = String(query || '').replace(/\s/g, '');
  const palace = PALACES.find(item => q.includes(item));
  const dateMatch = q.match(/2025[-년/](\d{1,2})[-월/](\d{1,2})일?/);
  const monthMatch = q.match(/2025년?(\d{1,2})월/);
  let start = '2025-01-01'; let end = '2025-12-31';
  if (dateMatch) start = end = `2025-${dateMatch[1].padStart(2, '0')}-${dateMatch[2].padStart(2, '0')}`;
  else if (monthMatch) {
    const month = Number(monthMatch[1]);
    start = `2025-${String(month).padStart(2, '0')}-01`;
    end = `2025-${String(month).padStart(2, '0')}-${String(new Date(2025, month, 0).getDate()).padStart(2, '0')}`;
  }
  const selected = readRows().filter(row => row.일자 >= start && row.일자 <= end).slice(0, Math.max(1, Math.min(Number(k) || 4, 8)));
  const records = selected.flatMap(row => (palace ? [palace] : PALACES).map(site => ({
    date: row.일자,
    palace: site,
    visitors: Object.fromEntries(GROUPS.filter(group => !['외국인', '전체'].includes(group)).map(group => [group, valueFor(row, site, group)])),
  })));
  return { tool: 'search_documents', query, results: records, source: SOURCE };
}

const tools = [
  { type: 'function', function: {
    name: 'visitor_stats',
    description: '원본 CSV에서 2025년 궁궐 관람객 수를 합계·평균·최대·최소·날짜 수로 계산합니다. 종료일을 포함합니다.',
    parameters: { type: 'object', properties: {
      palace: { type: 'string', enum: PALACES },
      category: { type: 'string', enum: GROUPS },
      start_date: { type: 'string', description: 'YYYY-MM-DD 형식, 2025년' },
      end_date: { type: 'string', description: 'YYYY-MM-DD 형식, 2025년' },
      operation: { type: 'string', enum: ['sum', 'average', 'max', 'min', 'count'] },
    }, required: ['palace', 'category', 'start_date', 'end_date', 'operation'], additionalProperties: false },
  } },
  { type: 'function', function: {
    name: 'search_documents',
    description: '특정 날짜·궁궐의 분류별 원본 자료를 검색해 근거를 반환합니다.',
    parameters: { type: 'object', properties: {
      query: { type: 'string', description: '궁궐, 날짜, 분류를 포함한 검색어' },
      k: { type: 'integer', description: '가져올 자료 행 수, 1~8' },
    }, required: ['query'], additionalProperties: false },
  } },
];

function runTool(name, args) {
  if (name === 'visitor_stats') return visitorStats(args);
  if (name === 'search_documents') return searchDocuments(args);
  return { error: `알 수 없는 도구: ${name}` };
}

async function completion(messages, options = {}) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: options.tool_choice || 'auto', ...(options.response_format ? { response_format: options.response_format } : {}) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `LLM API 오류 (${response.status})`);
  return data.choices?.[0]?.message;
}

async function runChat(question) {
  const messages = [
    { role: 'system', content: '너는 한국어 궁궐 관람객 데이터 Agent다. 2025년 CSV에 있는 숫자만 답한다. 합계·평균·최대·최소가 필요하면 반드시 visitor_stats 도구를 호출한다. 특정 날짜의 원자료·분류별 수치가 필요하면 search_documents 도구를 호출한다. 질문에 기간이 불명확하면 임의로 정하지 말고 되묻는다. 도구 결과에 없는 숫자는 만들지 말고, 답변 끝에 자료 출처를 밝힌다. 짧고 자연스럽게 답한다.' },
    { role: 'user', content: question },
  ];
  const toolsUsed = [];
  for (let turn = 0; turn < 5; turn++) {
    const message = await completion(messages);
    if (!message) throw new Error('모델 응답을 받지 못했습니다.');
    if (!message.tool_calls?.length) return { answer: message.content || '답변을 만들지 못했습니다.', tools_used: [...new Set(toolsUsed)] };
    messages.push(message);
    for (const call of message.tool_calls) {
      const args = JSON.parse(call.function.arguments || '{}');
      toolsUsed.push(call.function.name);
      const result = runTool(call.function.name, args);
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }
  throw new Error('도구 호출 횟수 제한에 도달했습니다. 질문을 구체적으로 바꿔주세요.');
}

function seal(payload) {
  const key = crypto.createHash('sha256').update(process.env.OPENAI_API_KEY).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function unseal(token) {
  const bytes = Buffer.from(token, 'base64url');
  if (bytes.length < 29) throw new Error('미션 토큰이 올바르지 않습니다.');
  const key = crypto.createHash('sha256').update(process.env.OPENAI_API_KEY).digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
}

async function newQuiz() {
  const month = 1 + Math.floor(Math.random() * 12);
  const start = `2025-${String(month).padStart(2, '0')}-01`;
  const end = `2025-${String(month).padStart(2, '0')}-${String(new Date(2025, month, 0).getDate()).padStart(2, '0')}`;
  const ranking = PALACES.map(palace => visitorStats({ palace, category: '전체', start_date: start, end_date: end, operation: 'sum' }))
    .sort((a, b) => b.value - a.value);
  const prompt = [
    `월별 관람객 데이터로 퀴즈를 만드세요. 대상 기간은 2025년 ${month}월입니다.`,
    '가장 관람객이 많은 궁궐 이름을 맞히는 문제를 만들고, 정답 궁궐 이름과 정답 숫자를 단서에 쓰지 마세요.',
    '정확한 숫자 비교 대신 검증 가능한 상대 단서 3개를 만드세요. 응답은 JSON 객체 {"question":string,"clues":[string,string,string]}로만 주세요.',
    `도구 visitor_stats 결과로 검증된 순위 자료: ${JSON.stringify(ranking.map(({ palace, value }) => ({ palace, value })))}`,
  ].join('\n');
  const message = await completion([
    { role: 'system', content: '너는 데이터 탐정 퀴즈 출제자다. 제공된 통계만 사용한다. 정답이 노출되지 않도록 문제와 단서를 만들고, 각 단서는 사실이어야 한다.' },
    { role: 'user', content: prompt },
  ], { tool_choice: 'none', response_format: { type: 'json_object' } });
  let puzzle;
  try { puzzle = JSON.parse(message?.content || '{}'); } catch { throw new Error('퀴즈 문장을 만들지 못했습니다. 다시 시도해 주세요.'); }
  if (!puzzle.question || !Array.isArray(puzzle.clues) || puzzle.clues.length !== 3) throw new Error('퀴즈 응답 형식이 올바르지 않습니다. 다시 시도해 주세요.');
  const answer = ranking[0];
  const token = seal({ month, start_date: start, end_date: end, answer: answer.palace, value: answer.value, ranking: ranking.map(({ palace, value }) => ({ palace, value })), created_at: Date.now() });
  return { question: puzzle.question, clues: puzzle.clues, token, tools_used: ['visitor_stats'] };
}

async function checkGuess(token, guess) {
  const puzzle = unseal(token);
  if (Date.now() - puzzle.created_at > 60 * 60 * 1000) return { expired: true, message: '미션 시간이 지났어요. 새 미션을 시작해 주세요.' };
  const correct = String(guess || '').trim().replace(/\s/g, '').includes(puzzle.answer);
  const prompt = `2025년 ${puzzle.month}월 데이터 탐정 퀴즈입니다. 사용자의 답은 「${guess}」이고 정답은 「${puzzle.answer}」입니다. 실제 통계 순위는 ${JSON.stringify(puzzle.ranking)}입니다. 정답 여부 ${correct ? '맞음' : '틀림'}을 친절히 알려주고, 정답 궁궐과 검증 근거를 간결하게 설명하세요. 숫자는 제공된 자료만 사용합니다.`;
  const message = await completion([
    { role: 'system', content: '너는 한국어 데이터 탐정 Agent다. 제공된 CSV 통계만 근거로 답한다. 정답과 비교 순위를 짧고 재미있게 설명하고 자료 출처를 적는다.' },
    { role: 'user', content: prompt },
  ], { tool_choice: 'none' });
  return { correct, answer: puzzle.answer, explanation: message?.content || `${puzzle.answer}이 정답입니다. ${puzzle.month}월 관람객 합계가 가장 많았습니다.`, tools_used: ['visitor_stats'] };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST 요청만 지원합니다.' });
  if (!process.env.OPENAI_API_KEY) return res.status(503).json({ error: '서버에 OpenAI API 키가 설정되지 않았습니다.' });
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    let result;
    if (body.action === 'chat') {
      const question = String(body.question || '').trim();
      if (!question || question.length > 1000) return res.status(400).json({ error: '질문을 1,000자 이내로 입력해 주세요.' });
      result = await runChat(question);
    } else if (body.action === 'new_quiz') result = await newQuiz();
    else if (body.action === 'check_guess') {
      if (!body.token || !body.guess) return res.status(400).json({ error: '미션과 답을 확인해 주세요.' });
      result = await checkGuess(body.token, body.guess);
    } else return res.status(400).json({ error: '알 수 없는 요청입니다.' });
    return res.status(200).json(result);
  } catch (error) {
    console.error('agent_error', error.message);
    return res.status(500).json({ error: '응답을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.' });
  }
};
