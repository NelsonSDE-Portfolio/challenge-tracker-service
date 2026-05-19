import type { EnvConfig } from './EnvConfig';

export const prodConfig: EnvConfig = {
  stage: 'prod',
  region: 'us-east-2',

  corsOrigins: [
    'https://nelsonsde-portfolio.netlify.app',
    // Add the production portfolio URL(s) once known. Custom domain
    // (e.g. `https://nelsonriera.com`) gets added here when the
    // Route 53 migration is complete.
  ],

  logRetentionDays: 90,
  lambdaReservedConcurrency: 10,
  lambdaMemoryMb: 512,
  apiThrottleRate: 50,
  apiThrottleBurst: 100,

  budgetThresholdsUsd: [5, 20, 50],
  budgetAlertEmail: 'nelsonr.sde@gmail.com',

  // Flip to a CustomDomainConfig once the Route 53 hosted zone for
  // `nelsonriera.com` is live in this AWS account.
  customDomain: null,
  // customDomain: {
  //   apex: 'nelsonriera.com',
  //   apiHost: 'challenge-tracker-api.nelsonriera.com',
  // },

  cognitoCallbackUrls: [
    'https://nelsonsde-portfolio.netlify.app/auth/callback',
  ],
  cognitoLogoutUrls: [
    'https://nelsonsde-portfolio.netlify.app/',
  ],
};
