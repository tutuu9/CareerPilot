import { findSkills } from './dictionary.js';
import type { Claim, CvContent, LetterContent, ProfileFact, ProfilePreferences } from './schemas.js';
import { fold } from './text.js';

export type GuardCode =
  | 'NO_FACT'
  | 'UNKNOWN_FACT'
  | 'SKILL_NOT_IN_FACTS'
  | 'NUMBER_NOT_IN_FACTS'
  | 'NAME_NOT_IN_FACTS'
  | 'TITLE_NOT_IN_FACT'
  | 'PERIOD_NOT_IN_FACT'
  | 'SKILL_ONLY_IN_VACANCY'
  | 'CONTACT_IN_TEXT';

export interface GuardIssue {
  severity: 'error' | 'warning';
  code: GuardCode;
  /** Where the text sits in the document, e.g. "entries.0.bullets.1". */
  path: string;
  text: string;
  value: string;
}

export interface GuardReport {
  ok: boolean;
  issues: GuardIssue[];
  checkedClaims: number;
}

export interface GuardContext {
  facts: readonly ProfileFact[];
  profile: Pick<ProfilePreferences, 'fullName' | 'headline' | 'summary' | 'targetRoles' | 'languages'>;
  /** The vacancy the document answers; its wording may be quoted in claims about the vacancy. */
  vacancyText: string;
  /** May be named anywhere: a letter addresses it. */
  company?: string;
}

const NUMBER = /\d+(?:[.,]\d+)?/g;
/** Capitalised words inside a sentence: companies, products, schools. A full stop ends the name. */
const NAME = /(?<=[\p{L}\p{N},;:)"”»]\s)\p{Lu}(?=[\p{N}.&-]*\p{L})[\p{L}\p{N}]*(?:[.&-][\p{L}\p{N}]+)*(?:\s\p{Lu}[\p{L}\p{N}]*(?:[.&-][\p{L}\p{N}]+)*)*/gu;

const factText = (fact: ProfileFact) => [fact.title, fact.detail, fact.level, fact.period, fact.url, ...fact.tags].filter(Boolean).join('\n');
const wordsOf = (text: string) => fold(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1);
const numbersIn = (text: string) => (text.match(NUMBER) ?? []).map((value) => value.replace(',', '.'));

export class FactGuard {
  private readonly byId: Map<string, ProfileFact>;
  private readonly profileText: string;
  private readonly profileSkills: Set<string>;
  private readonly vacancySkills: Set<string>;
  private readonly issues: GuardIssue[] = [];
  private checked = 0;

  constructor(private readonly context: GuardContext) {
    this.byId = new Map(context.facts.map((fact) => [fact.id, fact]));
    const { profile } = context;
    this.profileText = [
      profile.fullName,
      profile.headline,
      profile.summary,
      ...profile.targetRoles,
      ...profile.languages.map((language) => `${language.code} ${language.level}`),
      ...context.facts.map(factText),
    ].join('\n');
    this.profileSkills = new Set(findSkills(this.profileText));
    this.vacancySkills = new Set(findSkills(context.vacancyText));
  }

  report(): GuardReport {
    return { ok: !this.issues.some((issue) => issue.severity === 'error'), issues: this.issues, checkedClaims: this.checked };
  }

  private add(severity: GuardIssue['severity'], code: GuardCode, path: string, text: string, value: string): void {
    this.issues.push({ severity, code, path, text, value });
  }

  private factsOf(ids: readonly string[], path: string, text: string): ProfileFact[] {
    return ids.flatMap((id) => {
      const fact = this.byId.get(id);
      if (!fact) this.add('error', 'UNKNOWN_FACT', path, text, id);
      return fact ? [fact] : [];
    });
  }

  private checkContacts(text: string, path: string): void {
    const contact = /[\w.+-]+@[\w-]+\.[\w.]+|(?:\+\d[\d\s-]{8,}\d)/.exec(text);
    if (contact) this.add('error', 'CONTACT_IN_TEXT', path, text, contact[0]);
  }

  claim(claim: Claim, path: string): void {
    this.checked += 1;
    this.checkContacts(claim.text, path);
    const facts = this.factsOf(claim.factIds, path, claim.text);
    if (claim.about === 'PROFILE' && facts.length === 0) this.add('error', 'NO_FACT', path, claim.text, '');

    const skills = findSkills(claim.text);
    if (claim.about === 'VACANCY') {
      /* Naming a tool the owner does not know is fine only while describing the job. */
      for (const skill of skills.filter((name) => !this.profileSkills.has(name))) {
        this.add(this.vacancySkills.has(skill) ? 'warning' : 'error', this.vacancySkills.has(skill) ? 'SKILL_ONLY_IN_VACANCY' : 'SKILL_NOT_IN_FACTS', path, claim.text, skill);
      }
    } else {
      const cited = new Set(findSkills(facts.map(factText).join('\n')));
      for (const skill of skills) {
        if (!this.profileSkills.has(skill)) this.add('error', 'SKILL_NOT_IN_FACTS', path, claim.text, skill);
        else if (claim.about === 'PROFILE' && facts.length > 0 && !cited.has(skill)) this.add('error', 'SKILL_NOT_IN_FACTS', path, claim.text, skill);
      }
    }

    const allowed = [facts.map(factText).join('\n'), claim.about === 'PROFILE' ? '' : this.context.vacancyText].join('\n');
    const allowedNumbers = new Set(numbersIn(allowed));
    /* Digits inside product names such as n8n belong to the skill check. */
    const withoutWords = claim.text.replace(/\p{L}+\d+[\p{L}\d]*|\d+\p{L}+/gu, (word) => (numbersIn(allowed).length && fold(allowed).includes(fold(word)) ? ' ' : /^[a-z]\d+[a-z]*$/i.test(word) ? ' ' : word));
    for (const number of numbersIn(withoutWords)) {
      if (!allowedNumbers.has(number)) this.add('error', 'NUMBER_NOT_IN_FACTS', path, claim.text, number);
    }

    /* A name taken from the vacancy is no proof that the owner has worked with it. */
    const own = claim.about === 'PROFILE';
    const known = [...new Set(wordsOf([this.profileText, this.context.company ?? '', own ? '' : this.context.vacancyText].join('\n')))];
    for (const [name] of claim.text.matchAll(NAME)) {
      /* Technologies were checked above. */
      if (findSkills(name).length > 0) continue;
      /* Polish and Russian change the ends of words. */
      const missing = wordsOf(name).some((word) => !known.some((entry) => entry.startsWith(word.slice(0, Math.max(4, word.length - 3)))));
      if (missing) this.add(own ? 'error' : 'warning', 'NAME_NOT_IN_FACTS', path, claim.text, name);
    }
  }

  skill(name: string, factIds: readonly string[], path: string): void {
    this.checked += 1;
    const facts = this.factsOf(factIds, path, name);
    if (facts.length === 0) {
      this.add('error', 'NO_FACT', path, name, name);
      return;
    }
    const text = fold(facts.map(factText).join('\n'));
    const canonical = findSkills(name);
    const cited = new Set(findSkills(facts.map(factText).join('\n')));
    const supported = canonical.length > 0 ? canonical.every((skill) => cited.has(skill)) : text.includes(fold(name));
    if (!supported) this.add('error', 'SKILL_NOT_IN_FACTS', path, name, name);
  }

  entry(entry: CvContent['entries'][number], path: string): void {
    const [fact] = this.factsOf([entry.factId], path, entry.title);
    if (!fact) return;
    const text = fold(factText(fact));
    const words = fold(entry.title).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3);
    if (words.length > 0 && !words.some((word) => text.includes(word))) this.add('error', 'TITLE_NOT_IN_FACT', path, entry.title, entry.title);
    const allowed = new Set(numbersIn(factText(fact)));
    for (const number of numbersIn(entry.period)) {
      if (!allowed.has(number)) this.add('error', 'PERIOD_NOT_IN_FACT', path, entry.title, entry.period);
    }
  }
}

export function guardCv(content: CvContent, context: GuardContext): GuardReport {
  const guard = new FactGuard(context);
  /* The headline states a goal or a role and may rest on the profile itself. */
  guard.claim({ ...content.headline, about: content.headline.factIds.length > 0 ? 'PROFILE' : 'NEUTRAL' }, 'headline');
  content.summary.forEach((claim, index) => guard.claim({ ...claim, about: 'PROFILE' }, `summary.${index}`));
  content.skills.forEach((skill, index) => guard.skill(skill.name, skill.factIds, `skills.${index}`));
  content.entries.forEach((entry, index) => {
    guard.entry(entry, `entries.${index}`);
    entry.bullets.forEach((claim, position) => guard.claim({ ...claim, about: 'PROFILE' }, `entries.${index}.bullets.${position}`));
  });
  return guard.report();
}

export function guardLetter(content: LetterContent, context: GuardContext): GuardReport {
  const guard = new FactGuard(context);
  guard.claim({ text: content.greeting || '-', factIds: [], about: 'NEUTRAL' }, 'greeting');
  content.paragraphs.forEach((claim, index) => guard.claim(claim, `paragraphs.${index}`));
  guard.claim({ text: content.closing || '-', factIds: [], about: 'NEUTRAL' }, 'closing');
  return guard.report();
}
