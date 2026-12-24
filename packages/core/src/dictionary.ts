import { escapeRegExp, fold, hasTerm } from './text.js';
import type { ContractType, EmploymentType, Seniority, WorkMode } from './schemas.js';

/** Canonical technology or skill name with the spellings found in Polish, English and Russian ads. */
export const SKILLS: Record<string, readonly string[]> = {
  TypeScript: ['typescript'],
  JavaScript: ['javascript', 'ecmascript'],
  'Node.js': ['node.js', 'nodejs', 'node js'],
  NestJS: ['nestjs', 'nest.js'],
  'Next.js': ['next.js', 'nextjs'],
  React: ['react', 'react.js', 'reactjs'],
  Angular: ['angular'],
  Vue: ['vue', 'vue.js', 'vuejs'],
  Python: ['python'],
  Java: ['java'],
  'C#': ['c#'],
  '.NET': ['.net', 'dotnet'],
  'C++': ['c++'],
  PHP: ['php'],
  Golang: ['golang'],
  Rust: ['rust'],
  Kotlin: ['kotlin'],
  Ruby: ['ruby'],
  SQL: ['sql'],
  PostgreSQL: ['postgresql', 'postgres'],
  MySQL: ['mysql'],
  MongoDB: ['mongodb'],
  Redis: ['redis'],
  Docker: ['docker'],
  Kubernetes: ['kubernetes', 'k8s'],
  Terraform: ['terraform'],
  AWS: ['aws', 'amazon web services'],
  Azure: ['azure'],
  GCP: ['gcp', 'google cloud'],
  Linux: ['linux', 'linuks'],
  Git: ['git', 'gita', 'gitem', 'gicie', 'github', 'gitlab'],
  'CI/CD': ['ci/cd', 'cicd'],
  n8n: ['n8n'],
  Make: ['make.com', 'integromat'],
  Zapier: ['zapier'],
  'Power Automate': ['power automate', 'power platform'],
  UiPath: ['uipath'],
  RPA: ['rpa'],
  LLM: ['llm', 'llms', 'large language models', 'large language model'],
  'Prompt engineering': ['prompt engineering', 'prompting', 'promptowanie', 'prompt engineer'],
  Claude: ['claude', 'claude code', 'anthropic'],
  Codex: ['codex'],
  ChatGPT: ['chatgpt', 'openai', 'gpt'],
  LangChain: ['langchain', 'langgraph'],
  RAG: ['rag', 'retrieval augmented generation'],
  MCP: ['mcp', 'model context protocol'],
  'AI agents': ['ai agents', 'ai agent', 'agentic', 'agenci ai', 'agentow ai', 'ии-агенты'],
  'AI automation': ['ai automation', 'automatyzacja ai', 'automatyzacji ai', 'автоматизация ии'],
  'Machine learning': ['machine learning', 'uczenie maszynowe', 'uczenia maszynowego'],
  'REST API': ['rest api', 'rest-api', 'api rest', 'restful', 'restowe', 'restowych', 'rest apis'],
  GraphQL: ['graphql'],
  Webhooks: ['webhook', 'webhooks', 'webhooki'],
  HTML: ['html', 'html5'],
  CSS: ['css', 'css3'],
  'Tailwind CSS': ['tailwind', 'tailwindcss'],
  Prisma: ['prisma'],
  Playwright: ['playwright'],
  Selenium: ['selenium'],
  Jira: ['jira'],
  ServiceNow: ['servicenow'],
  Salesforce: ['salesforce'],
  HubSpot: ['hubspot'],
  Airtable: ['airtable'],
  Excel: ['excel'],
  'Google Workspace': ['google workspace', 'g suite'],
  'Microsoft 365': ['microsoft 365', 'office 365', 'm365', 'o365'],
  'Active Directory': ['active directory', 'entra id', 'azure ad'],
  Windows: ['windows', 'windows server'],
  'Help desk': ['help desk', 'helpdesk', 'service desk', 'servicedesk', 'wsparcie techniczne', 'wsparcia technicznego', 'техподдержка'],
  Networking: ['tcp/ip', 'dns', 'dhcp', 'vpn', 'sieci komputerowe', 'sieci komputerowych'],
  PowerShell: ['powershell'],
  Bash: ['bash'],
  Telegram: ['telegram'],
};

/**
 * Polish and Russian texts inflect product names: "w Pythonie", "znajomość Jiry", "Docker'а".
 * One plain word may take such an ending; phrases and names with signs match as they are.
 */
function skillPattern(spelling: string): string {
  const term = fold(spelling);
  const foreign = "(?:['’]\\p{L}{1,3})?";
  if (!/^[a-z]{4,}$/.test(term)) return escapeRegExp(term) + foreign;
  if (term.endsWith('a')) return `${term.slice(0, -1)}(?:a|y|i|e|ie|ze|o)${foreign}`;
  return `${term}(?:(?:a|u|y|i|e|em|ie|iem|ze|owi|om|ow|ach|ami)|${foreign})`;
}

const SKILL_PATTERNS = Object.entries(SKILLS).map(
  ([name, spellings]) => [name, new RegExp(`(?<![\\p{L}\\p{N}])(?:${spellings.map(skillPattern).join('|')})(?![\\p{L}\\p{N}+#])`, 'u')] as const,
);

/** English verbs that look like product names. */
const VERBS = /\b(?:react (?:to|quickly|fast)|excel (?:at|in))\b/g;
const forSkills = (text: string) => fold(text).replace(VERBS, ' ');

export function findSkills(text: string): string[] {
  const prepared = forSkills(text);
  return SKILL_PATTERNS.filter(([, pattern]) => pattern.test(prepared)).map(([name]) => name);
}

export function mentionsSkill(text: string, skills: readonly string[]): boolean {
  const prepared = forSkills(text);
  return SKILL_PATTERNS.some(([name, pattern]) => skills.includes(name) && pattern.test(prepared));
}

/** City name with inflected and foreign spellings. */
const CITIES: Record<string, readonly string[]> = {
  Gdańsk: ['gdansk', 'gdansku', 'gdanska', 'danzig', 'гданьск', 'гданьске'],
  Gdynia: ['gdynia', 'gdyni', 'gdynie', 'гдыня', 'гдыне'],
  Sopot: ['sopot', 'sopocie', 'sopotu', 'сопот', 'сопоте'],
  Warszawa: ['warszawa', 'warszawie', 'warszawy', 'warsaw', 'варшава'],
  Kraków: ['krakow', 'krakowie', 'cracow', 'краков'],
  Wrocław: ['wroclaw', 'wroclawiu', 'вроцлав'],
  Poznań: ['poznan', 'poznaniu', 'познань'],
  Łódź: ['lodz', 'lodzi', 'лодзь'],
  Katowice: ['katowice', 'katowicach'],
  Szczecin: ['szczecin', 'szczecinie'],
  Bydgoszcz: ['bydgoszcz', 'bydgoszczy'],
  Toruń: ['torun', 'toruniu'],
  Lublin: ['lublin', 'lublinie'],
  Olsztyn: ['olsztyn', 'olsztynie'],
  Rumia: ['rumia', 'rumi'],
  Pruszcz: ['pruszcz gdanski', 'pruszczu gdanskim'],
};
const TRICITY = ['Gdańsk', 'Gdynia', 'Sopot'] as const;
const TRICITY_NAMES = ['trojmiasto', 'trojmiescie', 'tricity', 'tri-city', 'труймясто', 'трехградье', 'трёхградье'];

export function findCities(text: string): string[] {
  const folded = fold(text);
  const found = new Set(
    Object.entries(CITIES)
      .filter(([, spellings]) => spellings.some((spelling) => hasTerm(folded, spelling)))
      .map(([city]) => city),
  );
  if (TRICITY_NAMES.some((name) => hasTerm(folded, name))) TRICITY.forEach((city) => found.add(city));
  return [...found];
}

const WORK_MODE_TERMS: Record<Exclude<WorkMode, 'UNKNOWN'>, readonly string[]> = {
  HYBRID: ['hybrydowa', 'hybrydowo', 'hybrydowy', 'hybrydowej', 'hybrydowym', 'hybrid', 'гибрид', 'гибридный'],
  REMOTE: [
    'praca zdalna',
    'zdalna',
    'zdalnie',
    'zdalny',
    'w pelni zdalna',
    '100% zdalnie',
    'fully remote',
    'remote',
    'work from home',
    'удаленно',
    'удаленная',
  ],
  ONSITE: ['stacjonarna', 'stacjonarnie', 'praca w biurze', 'on-site', 'onsite', 'office-based', 'в офисе'],
};

export function findWorkMode(text: string): WorkMode {
  const folded = fold(text);
  const has = (mode: Exclude<WorkMode, 'UNKNOWN'>) => WORK_MODE_TERMS[mode].some((term) => hasTerm(folded, term));
  if (has('HYBRID')) return 'HYBRID';
  if (has('REMOTE')) return has('ONSITE') ? 'HYBRID' : 'REMOTE';
  return has('ONSITE') ? 'ONSITE' : 'UNKNOWN';
}

const OPEN_REGIONS = ['worldwide', 'anywhere', 'global', 'everywhere', 'europe', 'european union', 'eu', 'eea', 'emea', 'cet', 'poland', 'polska', 'polsce', 'european timezones'];
const CLOSED_REGIONS = [
  'us', 'usa', 'u.s.', 'united states', 'us only', 'canada', 'north america', 'americas', 'latam', 'latin america', 'south america', 'brazil', 'mexico', 'argentina', 'colombia',
  'uk', 'united kingdom', 'ireland', 'germany', 'deutschland', 'france', 'spain', 'portugal', 'netherlands', 'india', 'philippines', 'pakistan', 'apac', 'asia', 'singapore', 'japan',
  'australia', 'new zealand', 'africa', 'nigeria', 'kenya', 'south africa', 'israel', 'uae',
];

/** Remote rarely means "from anywhere": tells whether the stated regions include Poland. */
export function remoteRegion(locations: readonly string[]): 'OPEN' | 'CLOSED' | 'UNKNOWN' {
  const text = fold(locations.join('\n'));
  if (OPEN_REGIONS.some((term) => hasTerm(text, term)) || findCities(text).length > 0) return 'OPEN';
  return CLOSED_REGIONS.some((term) => hasTerm(text, term)) ? 'CLOSED' : 'UNKNOWN';
}

const CONTRACT_TERMS: Record<ContractType, readonly string[]> = {
  EMPLOYMENT: ['umowa o prace', 'umowe o prace', 'umowy o prace', 'uop', 'contract of employment', 'employment contract', 'permanent contract'],
  B2B: ['b2b', 'kontrakt b2b'],
  MANDATE: ['umowa zlecenie', 'umowe zlecenie', 'umowa-zlecenie', 'umowy zlecenia', 'zlecenie', 'uz', 'contract of mandate', 'mandate contract'],
  TASK: ['umowa o dzielo', 'umowe o dzielo'],
  INTERNSHIP: ['staz', 'stazu', 'praktyki', 'praktyka', 'internship', 'umowa o staz', 'стажировка'],
  TEMPORARY: ['praca tymczasowa', 'temporary work', 'umowa na zastepstwo'],
};

export function findContracts(text: string): ContractType[] {
  const folded = fold(text);
  return (Object.keys(CONTRACT_TERMS) as ContractType[]).filter((type) =>
    CONTRACT_TERMS[type].some((term) => hasTerm(folded, term)),
  );
}

const PART_TIME = ['part-time', 'part time', 'pol etatu', '1/2 etatu', 'niepelny etat', 'niepelnym wymiarze', 'czesc etatu', 'czesci etatu', '3/4 etatu', '1/4 etatu', 'praca dorywcza', 'dodatkowa praca', 'подработка', 'частичная занятость'];
const FULL_TIME = ['full-time', 'full time', 'pelny etat', 'pelen etat', 'pelnym wymiarze', 'полная занятость'];

export function findEmployment(text: string): EmploymentType {
  const folded = fold(text);
  if (PART_TIME.some((term) => hasTerm(folded, term))) return 'PART_TIME';
  if (FULL_TIME.some((term) => hasTerm(folded, term))) return 'FULL_TIME';
  return 'UNKNOWN';
}

const SENIORITY_TERMS: ReadonlyArray<[Exclude<Seniority, 'UNKNOWN'>, readonly string[]]> = [
  ['INTERN', ['intern', 'internship', 'trainee', 'stazysta', 'stazystka', 'staz', 'praktykant', 'praktyki', 'стажер']],
  ['JUNIOR', ['junior', 'mlodszy', 'mlodsza', 'entry level', 'entry-level', 'graduate', 'джуниор', 'младший']],
  ['LEAD', ['lead', 'team leader', 'head', 'principal', 'architect', 'architekt', 'manager', 'kierownik', 'dyrektor']],
  ['SENIOR', ['senior', 'starszy', 'starsza', 'sr', 'expert', 'ekspert', 'старший']],
  ['MID', ['mid', 'regular', 'medior', 'mid-level', 'intermediate']],
];

/** Reads the level from the title only: descriptions mention other levels too often. */
export function findSeniority(title: string): Seniority {
  const folded = fold(title);
  return SENIORITY_TERMS.find(([, terms]) => terms.some((term) => hasTerm(folded, term)))?.[0] ?? 'UNKNOWN';
}

const LANGUAGE_TERMS: Record<string, readonly string[]> = {
  pl: ['polish', 'polski', 'polskiego', 'polskim', 'jezyk polski', 'польский'],
  en: ['english', 'angielski', 'angielskiego', 'angielskim', 'jezyk angielski', 'английский'],
  de: ['german', 'niemiecki', 'niemieckiego', 'niemieckim', 'deutsch', 'deutschkenntnisse', 'немецкий'],
  fr: ['french', 'francuski', 'francuskiego'],
  uk: ['ukrainian', 'ukrainski', 'ukrainskiego'],
  ru: ['russian', 'rosyjski', 'rosyjskiego', 'русский'],
  es: ['spanish', 'hiszpanski', 'hiszpanskiego'],
  no: ['norwegian', 'norweski', 'norweskiego'],
  sv: ['swedish', 'szwedzki', 'szwedzkiego'],
  da: ['danish', 'dunski', 'dunskiego'],
  nl: ['dutch', 'niderlandzki', 'niderlandzkiego', 'holenderski'],
};
const LEVEL = /\b(a1|a2|b1|b2|c1|c2)\b/;
const RANK: Record<string, number> = { a1: 1, a2: 2, b1: 3, b2: 4, c1: 5, c2: 6, native: 7 };
const FLUENT = /\b(fluent|fluently|biegl\w*|native|ojczyst\w*|very good|bardzo dobr\w*|komunikatywn\w*|communicative|proficien\w*)\b/;
const FLUENT_RANK: Array<[RegExp, string]> = [
  [/\b(native|ojczyst\w*)\b/, 'native'],
  [/\b(fluent|fluently|biegl\w*|proficien\w*)\b/, 'c1'],
  [/\b(very good|bardzo dobr\w*)\b/, 'b2'],
  [/\b(komunikatywn\w*|communicative)\b/, 'b1'],
];

export interface LanguageRequirement {
  code: string;
  level: string;
  quote: string;
}

/** Finds languages stated together with a level, so a passing mention is not a requirement. */
export function findLanguageRequirements(text: string): LanguageRequirement[] {
  const result = new Map<string, LanguageRequirement>();
  for (const line of text.split(/\n|(?<=[.;])\s+/)) {
    const folded = fold(line);
    if (!LEVEL.test(folded) && !FLUENT.test(folded)) continue;
    for (const part of folded.split(/,| and | oraz | i | и /)) {
      const own = LEVEL.exec(part)?.[1] ?? FLUENT_RANK.find(([pattern]) => pattern.test(part))?.[1];
      const level = own ?? LEVEL.exec(folded)?.[1] ?? FLUENT_RANK.find(([pattern]) => pattern.test(folded))?.[1];
      if (!level) continue;
      for (const [code, terms] of Object.entries(LANGUAGE_TERMS)) {
        if (result.has(code) || !terms.some((term) => hasTerm(part, term))) continue;
        result.set(code, { code, level: level.toUpperCase(), quote: line.trim().slice(0, 200) });
      }
    }
  }
  return [...result.values()];
}

export function languageRank(level: string): number {
  return RANK[level.toLowerCase()] ?? 0;
}
