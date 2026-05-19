#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { AppStage } from '../lib/stages/AppStage';
import { devConfig } from '../config/dev';
import { prodConfig } from '../config/prod';

const account = process.env.CDK_DEFAULT_ACCOUNT;
if (!account) {
  throw new Error(
    'CDK_DEFAULT_ACCOUNT is not set. Configure AWS credentials (e.g. ' +
      '`aws configure` or via AWS_PROFILE) before running CDK commands.',
  );
}

const app = new cdk.App();

// One Stage per environment. Each Stage produces an independent set of
// Stacks (Auth, Api, Monitoring) scoped to that environment's config.
new AppStage(app, 'ChallengeTracker-dev', {
  env: { account, region: devConfig.region },
  config: devConfig,
});

new AppStage(app, 'ChallengeTracker-prod', {
  env: { account, region: prodConfig.region },
  config: prodConfig,
});

app.synth();
