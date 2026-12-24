/* Values the server accepts. `import type` keeps the server code out of the page; enums.unit.test.ts keeps the lists equal. */
import type { ApplicationStatus as ServerStatus, ContractType, FactKind, Seniority, WorkMode } from '@careerpilot/core/schemas';

export const WORK_MODES = ['REMOTE', 'HYBRID', 'ONSITE'] as const satisfies readonly WorkMode[];
export const CONTRACT_TYPES = ['EMPLOYMENT', 'B2B', 'MANDATE', 'TASK', 'INTERNSHIP', 'TEMPORARY'] as const satisfies readonly ContractType[];
export const SENIORITIES = ['INTERN', 'JUNIOR', 'MID', 'SENIOR', 'LEAD'] as const satisfies readonly Seniority[];
export const FACT_KINDS = ['SKILL', 'PROJECT', 'EXPERIENCE', 'EDUCATION', 'LANGUAGE', 'CERTIFICATE', 'LINK', 'OTHER'] as const satisfies readonly FactKind[];
export const STATUSES = ['SAVED', 'APPLIED', 'SCREENING', 'TASK', 'INTERVIEW', 'OFFER', 'ACCEPTED', 'REJECTED', 'WITHDRAWN'] as const satisfies readonly ServerStatus[];
export const LANGUAGE_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'NATIVE'] as const;
export type ApplicationStatus = ServerStatus;
export type { ContractType, FactKind, WorkMode };
