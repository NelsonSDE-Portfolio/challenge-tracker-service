/**
 * Per-environment configuration consumed by the CDK App/Stage/Stack
 * pipeline. All variability lives here — Stacks read from this, never
 * from `process.env` (CDK_DEFAULT_ACCOUNT/REGION excepted, handled in
 * bin/app.ts).
 *
 * To add a new environment: create `config/<stage>.ts` exporting an
 * `EnvConfig`, then wire it in `bin/app.ts`.
 */

import type { Duration } from 'aws-cdk-lib';

export type Stage = 'dev' | 'prod';

export interface CustomDomainConfig {
  /** Apex domain whose Route 53 hosted zone we'll look up. e.g. `nelsonriera.com`. */
  apex: string;
  /** Fully qualified API hostname under the apex. e.g. `challenge-tracker-api.nelsonriera.com`. */
  apiHost: string;
}

export interface EnvConfig {
  /** Logical stage name — drives resource naming and Stack IDs. */
  stage: Stage;

  /** AWS region for ALL resources in this stage. */
  region: string;

  /** Allowed CORS origins for the HTTP API. */
  corsOrigins: string[];

  /** CloudWatch Logs retention in days. */
  logRetentionDays: number;

  /** Lambda concurrency cap — hard upper bound on simultaneous executions. */
  lambdaReservedConcurrency: number;

  /** Lambda memory in MB. 512 is the Node.js cold-start sweet spot. */
  lambdaMemoryMb: number;

  /** API Gateway stage-level throttling. */
  apiThrottleRate: number; // steady-state requests/second
  apiThrottleBurst: number; // burst capacity

  /** AWS Budgets thresholds in USD/month. Alerts fire at each threshold. */
  budgetThresholdsUsd: number[];

  /** Email subscribed to the Budgets SNS topic. */
  budgetAlertEmail: string;

  /**
   * Optional. Null/undefined ⇒ stage uses the bare API Gateway URL
   * (`*.execute-api.<region>.amazonaws.com`). Set this once the apex
   * domain's Route 53 hosted zone is live in this AWS account.
   */
  customDomain: CustomDomainConfig | null;

  /**
   * URLs Cognito's Hosted UI redirects to after sign-in / sign-out.
   * Must be exact-match against the frontend's deployed URLs (and any
   * local dev origins). Wildcards not supported.
   */
  cognitoCallbackUrls: string[];
  cognitoLogoutUrls: string[];
}

export interface AppEnvelope {
  /** AWS account ID — resolved at synth time from `CDK_DEFAULT_ACCOUNT`. */
  account: string;
  envs: EnvConfig[];
}

/**
 * Convenience for stacks: turn days into a `cdk.Duration`. Avoids a
 * `Duration` import inside every config file.
 */
export const days = (n: number): Duration => {
  // Lazy import to keep the config module free of CDK at type-eval time.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Duration: D } = require('aws-cdk-lib');
  return D.days(n);
};
