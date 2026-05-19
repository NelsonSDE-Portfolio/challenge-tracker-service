import type { EnvConfig } from './EnvConfig';

export const devConfig: EnvConfig = {
  stage: 'dev',
  region: 'us-east-2',

  corsOrigins: [
    'http://localhost:4000',
    'http://localhost:4001',
    'http://localhost:5173',
    // Add Vercel preview URLs as you create them, or use a wildcard
    // pattern via the API Gateway L1 escape hatch if needed.
  ],

  logRetentionDays: 14,
  lambdaReservedConcurrency: 5,
  lambdaMemoryMb: 512,
  apiThrottleRate: 20,
  apiThrottleBurst: 40,

  budgetThresholdsUsd: [5, 20, 50],
  budgetAlertEmail: 'nelsonr.sde@gmail.com',

  // Flip to a CustomDomainConfig once the Route 53 hosted zone for
  // `nelsonriera.com` is live in this AWS account.
  customDomain: null,
  // customDomain: {
  //   apex: 'nelsonriera.com',
  //   apiHost: 'challenge-tracker-dev-api.nelsonriera.com',
  // },

  cognitoCallbackUrls: [
    'http://localhost:4000/auth/callback',
    'http://localhost:4001/auth/callback',
  ],
  cognitoLogoutUrls: [
    'http://localhost:4000/',
    'http://localhost:4001/',
  ],
};
