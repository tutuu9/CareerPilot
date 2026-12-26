// Stands in for the Claude CLI: same arguments, same stream of events, answers made up from the input.
import process from 'node:process';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('9.9.9 (Fake Claude)');
  process.exit(0);
}
let raw = '';
for await (const chunk of process.stdin) raw += chunk;
const input = JSON.parse(raw);
const system = args[args.indexOf('--system-prompt') + 1];
const print = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

const facts = input.candidate?.facts ?? [];
const named = (name) => facts.find((fact) => fact.title === name);
const project = facts.find((fact) => fact.kind === 'PROJECT');
const claim = (text, factIds, about = 'PROFILE') => ({ text, factIds, about });
const MAIL_ID = '18f0aa11bb22cc33';

const score = () => ({
  items: input.vacancies.map((vacancy) => {
    const skill = ['n8n', 'TypeScript', 'Node.js'].map(named).find((fact) => fact && vacancy.text.includes(fact.title));
    const wants = ['Docker', 'Java'].find((word) => vacancy.text.includes(word));
    return {
      vacancyId: vacancy.id,
      score: /senior/i.test(vacancy.title) ? 12 : skill ? 82 : 50,
      summary: `Test summary for ${vacancy.title}.`,
      strengths: [...(skill ? [{ text: `You know ${skill.title}.`, factIds: [skill.id], quote: skill.title }] : []), { text: 'This quote is made up.', factIds: [facts[0].id], quote: 'words that the posting never had' }],
      gaps: wants ? [{ text: `${wants} is not in your profile.`, factIds: [], quote: wants }] : [],
      redFlags: [],
    };
  }),
});

/* The CV keeps one unsupported claim even after the request to correct it, so the owner has to. */
const cv = () => ({
  headline: claim('Junior AI Automation Specialist', []),
  summary: [claim('Builds automations with n8n.', [named('n8n').id])],
  skills: [{ name: 'n8n', factIds: [named('n8n').id] }, { name: 'TypeScript', factIds: [named('TypeScript').id] }],
  entries: [{ factId: project.id, section: 'PROJECT', title: project.title, period: project.period, bullets: [claim('Built a workflow in n8n that sorts incoming mail.', [project.id]), claim('Deployed it to Kubernetes.', [project.id])] }],
  notes: ['The posting asks for Docker, and the profile does not mention it.'],
});
const letter = () => ({
  greeting: 'Dzień dobry,',
  paragraphs: [claim('Piszę w sprawie oferty na stanowisko związane z automatyzacją.', [], 'NEUTRAL'), claim('W projekcie używałem n8n.', [project.id])],
  closing: 'Z poważaniem',
  notes: [],
});
const interview = () => ({
  overview: 'The talk will probably be about automations.',
  questions: [{ question: 'What have you automated?', why: 'The posting mentions n8n.', answerOutline: 'Tell about the mail project.', factIds: [project.id] }, { question: 'Do you know Docker?', why: 'It is a requirement.', answerOutline: 'Say that you are learning it.', factIds: [] }],
  topicsToReview: [{ topic: 'Docker', reason: 'Required and missing in the profile.' }],
  questionsToAsk: ['Who maintains the workflows now?'],
});
const parse = () => ({ fullName: '', headline: '', facts: [{ kind: 'PROJECT', title: 'Mail sorter', detail: 'A workflow in n8n that sorts incoming mail with Claude.', tags: ['n8n', 'Claude'], level: '', period: '2026', url: '' }] });
/* The invitation arrives once the owner has an application at that company. */
const mail = () => ({
  messages: !input.query.includes('Testowa Automatyka') ? [] : [
    { messageId: MAIL_ID, threadId: MAIL_ID, from: 'Rekrutacja <hr@testowa-automatyka.example>', subject: 'Zaproszenie na rozmowę: AI Operator', receivedAt: new Date(Date.now() - 3_600_000).toISOString(), snippet: 'Zapraszamy na rozmowę online.', classification: 'INTERVIEW_INVITE', confidence: 0.95, reason: 'zapraszamy na rozmowę', company: 'Testowa Automatyka', role: 'AI Operator', interviewAt: '', vacancies: [] },
    { messageId: 'ffffffffffffffff', threadId: 'ffffffffffffffff', from: 'Nobody <a@b.example>', subject: 'This mail does not exist', receivedAt: new Date().toISOString(), snippet: '', classification: 'OFFER', confidence: 1, reason: '', company: '', role: '', interviewAt: '', vacancies: [] },
  ],
});

const TASKS = [['compare job postings', score], ['tailor a CV', cv], ['cover letter', letter], ['prepare a candidate', interview], ['text of a CV', parse], ['sort mail', mail]];
const isMail = args.includes('--allowedTools');
print({ type: 'system', subtype: 'init', model: 'fake', tools: ['StructuredOutput', ...(isMail ? ['search_threads', 'get_thread'].map((tool) => `mcp__claude_ai_Gmail__${tool}`) : [])] });
if (isMail) print({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: JSON.stringify({ id: MAIL_ID }) }] }] } });
const answer = TASKS.find(([words]) => system.includes(words))[1];
print({ type: 'result', is_error: false, result: '', total_cost_usd: 0, modelUsage: { 'fake-model': {} }, structured_output: answer() });
