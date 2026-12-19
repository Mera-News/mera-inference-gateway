/**
 * Plan tier, as carried by the auth service's JWT `tier` claim. Picks the read
 * meter's daily byte budget. Budgets are static per tier and set in infra
 * (READ_BUDGET_{STARTER,INDIVIDUAL,PROFESSIONAL}_BYTES); mera-server reads the
 * same three vars, so no copy of the numbers lives in code.
 * 'none' (Free) budgets 0 and is refused 402 plan-required on jobs and on sync chat
 * outside the free lanes; an unknown tier (old or read-failure tokens) budgets as Starter.
 */
export type Tier = 'none' | 'starter' | 'individual' | 'professional';

const TIERS: ReadonlySet<string> = new Set<Tier>(['none', 'starter', 'individual', 'professional']);

/** A claim value we recognise, else undefined (which budgets as Starter). */
export function parseTier(value: unknown): Tier | undefined {
  return typeof value === 'string' && TIERS.has(value) ? (value as Tier) : undefined;
}

/** Lanes (X-Mera-Lane) a Free caller may still use on sync chat completions. */
const FREE_LANES: ReadonlySet<string> = new Set(['translate', 'follow', 'story_headline']);

export function isFreeLane(lane: unknown): boolean {
  return typeof lane === 'string' && FREE_LANES.has(lane);
}

/** 402 body for a Free caller on a Mera AI route. Never `daily-quota-exceeded`. */
export const PLAN_REQUIRED_BODY = { code: 'plan-required' } as const;
