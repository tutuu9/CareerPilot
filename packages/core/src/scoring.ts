import { findCities, findSkills, languageRank, mentionsSkill, remoteRegion } from './dictionary.js';
import { monthlyPln, type EnrichedVacancy } from './extract.js';
import type { AiScoreItem, ProfileFact, ProfilePreferences, Seniority } from './schemas.js';
import { fold } from './text.js';

export const RULES_VERSION = 'rules-1';

export type Criterion = 'role' | 'skills' | 'seniority' | 'location' | 'contract' | 'languages' | 'salary';

export interface CriterionResult {
  criterion: Criterion;
  points: number;
  max: number;
  verdict: 'good' | 'partial' | 'bad' | 'unknown';
  /** Raw values for the interface to translate; never a finished sentence. */
  data: Record<string, string | number | string[]>;
  factIds: string[];
  quote: string;
}

export interface RuleScore {
  score: number;
  results: CriterionResult[];
  matchedSkills: string[];
  missingSkills: string[];
}

export type ScorableVacancy = Pick<
  EnrichedVacancy,
  'title' | 'description' | 'skills' | 'seniority' | 'locations' | 'cities' | 'workMode' | 'contractTypes' | 'employmentType' | 'languages' | 'salary'
>;

const WEIGHTS: Record<Criterion, number> = { role: 20, skills: 30, seniority: 15, location: 15, contract: 5, languages: 10, salary: 5 };
const LEVELS: Record<Exclude<Seniority, 'UNKNOWN'>, number> = { INTERN: 0, JUNIOR: 1, MID: 2, SENIOR: 3, LEAD: 4 };

/** The line that proves the finding, so the owner can check it. */
export function quoteForSkills(text: string, skills: readonly string[]): string {
  return (text.split('\n').find((line) => line.trim() && mentionsSkill(line, skills)) ?? '').trim().slice(0, 200);
}

export function skillsOfFacts(facts: readonly ProfileFact[]): Map<string, string[]> {
  const byName = new Map<string, string[]>();
  for (const fact of facts) {
    for (const skill of findSkills([fact.title, fact.detail, ...fact.tags].join('\n'))) {
      byName.set(skill, [...(byName.get(skill) ?? []), fact.id]);
    }
  }
  return byName;
}

function result(criterion: Criterion, ratio: number | null, data: CriterionResult['data'], factIds: string[] = [], quote = ''): CriterionResult {
  const max = WEIGHTS[criterion];
  /* Missing information earns half: it is neither a match nor a mismatch. */
  const points = Math.round(max * (ratio ?? 0.5));
  const verdict = ratio === null ? 'unknown' : ratio >= 0.75 ? 'good' : ratio >= 0.35 ? 'partial' : 'bad';
  return { criterion, points, max, verdict, data, factIds, quote };
}

function scoreRole(vacancy: ScorableVacancy, profile: ProfilePreferences): CriterionResult {
  const stop = new Set(['junior', 'mid', 'senior', 'mlodszy', 'the', 'and', 'of', 'i', 'w', 'ds', 'do', 'spraw']);
  const words = (text: string) => fold(text).split(/[^\p{L}\p{N}+#.]+/u).filter((word) => word.length > 1 && !stop.has(word));
  const title = new Set(words(vacancy.title));
  let best = { role: '', ratio: 0 };
  for (const role of profile.targetRoles) {
    const wanted = words(role);
    if (wanted.length === 0) continue;
    const ratio = wanted.filter((word) => title.has(word)).length / wanted.length;
    if (ratio > best.ratio) best = { role, ratio };
  }
  if (profile.targetRoles.length === 0) return result('role', null, {});
  return result('role', best.ratio, { role: best.role, title: vacancy.title }, [], vacancy.title);
}

function scoreSkills(vacancy: ScorableVacancy, profile: ProfilePreferences, owned: Map<string, string[]>): CriterionResult & { matched: string[]; missing: string[] } {
  /* "AI automation" in the title of a wanted role names the job, it is not a skill to lack. */
  const roleTerms = new Set(findSkills(profile.targetRoles.join('\n')));
  const matched = vacancy.skills.filter((skill) => owned.has(skill));
  const missing = vacancy.skills.filter((skill) => !owned.has(skill) && !roleTerms.has(skill));
  const total = matched.length + missing.length;
  /* One matching skill out of one says little, so short lists are pulled towards the middle. */
  const ratio = total === 0 ? null : (matched.length + 0.5) / (total + 1);
  const factIds = [...new Set(matched.flatMap((skill) => owned.get(skill) ?? []))];
  return { ...result('skills', ratio, { matched, missing }, factIds, quoteForSkills(vacancy.description, matched.length > 0 ? matched : missing)), matched, missing };
}

function scoreSeniority(vacancy: ScorableVacancy, profile: ProfilePreferences): CriterionResult {
  const years = /(\d{1,2})\s?\+?\s?(?:-\s?\d{1,2}\s?)?(?:lat|lata|years?|yrs|лет|года)\b[^.\n]{0,60}/i.exec(vacancy.description);
  const quote = years ? years[0].trim() : vacancy.title;
  const wantedYears = years ? Number(years[1]) : 0;
  const ceiling = profile.maxSeniority === 'UNKNOWN' ? LEVELS.JUNIOR : LEVELS[profile.maxSeniority];
  if (vacancy.seniority === 'UNKNOWN') {
    if (wantedYears === 0) return result('seniority', null, { level: 'UNKNOWN' });
    return result('seniority', wantedYears <= ceiling * 2 ? 0.8 : wantedYears <= ceiling * 2 + 1 ? 0.4 : 0.1, { years: wantedYears }, [], quote);
  }
  const gap = LEVELS[vacancy.seniority] - ceiling;
  const byTitle = gap <= 0 ? 1 : gap === 1 ? 0.4 : 0;
  const byYears = wantedYears > ceiling * 2 + 1 ? 0.4 : 1;
  return result('seniority', Math.min(byTitle, byYears), { level: vacancy.seniority, years: wantedYears }, [], quote);
}

function scoreLocation(vacancy: ScorableVacancy, profile: ProfilePreferences): CriterionResult {
  const wanted = new Set(findCities(profile.cities.join('\n')));
  const data = { mode: vacancy.workMode, cities: vacancy.cities };
  const modeWanted = profile.workModes.length === 0 || profile.workModes.includes(vacancy.workMode);
  if (vacancy.workMode === 'REMOTE') {
    const region = remoteRegion(vacancy.locations);
    const ratio = region === 'CLOSED' ? 0 : !modeWanted ? 0.4 : region === 'OPEN' ? 1 : 0.8;
    return result('location', ratio, { ...data, region }, [], vacancy.locations.join(', ').slice(0, 200));
  }
  if (vacancy.cities.length === 0 || wanted.size === 0) return result('location', null, data);
  const near = vacancy.cities.some((city) => wanted.has(city));
  if (!near) return result('location', 0, data);
  return result('location', vacancy.workMode === 'UNKNOWN' || modeWanted ? 1 : 0.5, data);
}

function scoreContract(vacancy: ScorableVacancy, profile: ProfilePreferences): CriterionResult {
  const data = { contracts: [...vacancy.contractTypes], employment: vacancy.employmentType };
  if (vacancy.employmentType === 'PART_TIME' && !profile.partTimeOk) return result('contract', 0, data);
  if (vacancy.contractTypes.length === 0 || profile.contractTypes.length === 0) return result('contract', null, data);
  return result('contract', vacancy.contractTypes.some((type) => profile.contractTypes.includes(type)) ? 1 : 0, data);
}

function scoreLanguages(vacancy: ScorableVacancy, profile: ProfilePreferences): CriterionResult {
  if (vacancy.languages.length === 0) return result('languages', null, {});
  const owned = new Map(profile.languages.map((language) => [language.code, languageRank(language.level)]));
  const missing = vacancy.languages.filter((need) => (owned.get(need.code) ?? 0) < languageRank(need.level));
  const label = (need: { code: string; level: string }) => `${need.code} ${need.level}`;
  const worst = missing.reduce((gap, need) => Math.max(gap, languageRank(need.level) - (owned.get(need.code) ?? 0)), 0);
  const ratio = worst === 0 ? 1 : worst === 1 ? 0.5 : 0;
  return result(
    'languages',
    ratio,
    { required: vacancy.languages.map(label), missing: missing.map(label) },
    [],
    (missing[0] ?? vacancy.languages[0])?.quote ?? '',
  );
}

function scoreSalary(vacancy: ScorableVacancy, profile: ProfilePreferences): CriterionResult {
  const pay = monthlyPln(vacancy.salary);
  if (!pay || profile.minMonthlyPln === null) return result('salary', null, {});
  const top = pay.max ?? pay.min ?? 0;
  const ratio = top >= profile.minMonthlyPln ? 1 : top >= profile.minMonthlyPln * 0.85 ? 0.5 : 0;
  return result('salary', ratio, { offered: top, wanted: profile.minMonthlyPln });
}

export function scoreByRules(vacancy: ScorableVacancy, profile: ProfilePreferences, facts: readonly ProfileFact[]): RuleScore {
  const { matched, missing, ...skills } = scoreSkills(vacancy, profile, skillsOfFacts(facts));
  const results = [
    scoreRole(vacancy, profile),
    skills,
    scoreSeniority(vacancy, profile),
    scoreLocation(vacancy, profile),
    scoreContract(vacancy, profile),
    scoreLanguages(vacancy, profile),
    scoreSalary(vacancy, profile),
  ];
  const sum = results.reduce((total, item) => total + item.points, 0);
  /* A job in another city or far above the level cannot be rescued by matching keywords. */
  const blocked = results.some((item) => ['location', 'seniority'].includes(item.criterion) && item.verdict === 'bad');
  return { score: blocked ? Math.min(sum, 40) : sum, results, matchedSkills: matched, missingSkills: missing };
}

/** Removes AI evidence that points at facts or quotes that do not exist. */
export function verifyAiScore(item: AiScoreItem, vacancyText: string, factIds: ReadonlySet<string>): { item: AiScoreItem; dropped: number } {
  const source = fold(vacancyText);
  const real = (quote: string) => quote.trim().length >= 3 && source.includes(fold(quote).replace(/^[„"“«]+|["”»…]+$|\.{3}$/g, '').trim());
  const strengths = item.strengths
    .map((entry) => ({ ...entry, factIds: entry.factIds.filter((id) => factIds.has(id)) }))
    .filter((entry) => entry.factIds.length > 0 && real(entry.quote));
  const gaps = item.gaps.map((entry) => ({ ...entry, factIds: entry.factIds.filter((id) => factIds.has(id)) })).filter((entry) => real(entry.quote));
  const redFlags = item.redFlags.filter((entry) => real(entry.quote));
  const dropped = item.strengths.length + item.gaps.length + item.redFlags.length - strengths.length - gaps.length - redFlags.length;
  return { item: { ...item, strengths, gaps, redFlags }, dropped };
}
