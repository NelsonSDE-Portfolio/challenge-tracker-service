import * as path from 'node:path';
import { CfnOutput, Duration, Fn, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { Architecture, Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { EnvConfig } from '../../config/EnvConfig';
import { mapRetentionDays } from '../util/retention';

export interface AuthStackProps extends StackProps {
  config: EnvConfig;
}

/**
 * Cognito User Pool + App Client + Hosted UI per environment.
 *
 * Configuration matches the migration brief: email-as-username,
 * email verification required, TOTP MFA optional, 30-day refresh
 * tokens, OAuth Code + PKCE. Placeholder PreSignUp + PostConfirmation
 * triggers wired up front so we can extend without redeploying the
 * UserPool itself.
 *
 * Note on Hosted UI domain prefix: Cognito-managed domains are globally
 * unique across all AWS accounts. We namespace with `nelsonriera-` to
 * reduce collision risk; change here if you hit a conflict on first
 * deploy.
 */
export class AuthStack extends Stack {
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;
  public readonly userPoolDomain: cognito.UserPoolDomain;
  public readonly issuerUrl: string;

  constructor(scope: Construct, id: string, props: AuthStackProps) {
    super(scope, id, props);

    const { config } = props;
    const stage = config.stage;

    // Placeholder triggers — empty no-ops, wired so we can add behavior
    // later without recreating the User Pool.
    const triggerLogGroup = (purpose: string) =>
      new LogGroup(this, `${purpose}LogGroup`, {
        logGroupName: `/aws/lambda/challenge-tracker-${stage}-${purpose}`,
        retention: mapRetentionDays(config.logRetentionDays),
        removalPolicy: RemovalPolicy.DESTROY,
      });

    const preSignUpTrigger = new NodejsFunction(this, 'PreSignUpTrigger', {
      functionName: `challenge-tracker-${stage}-pre-signup`,
      entry: path.join(__dirname, '../../triggers/pre-signup/index.ts'),
      handler: 'handler',
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(5),
      logGroup: triggerLogGroup('pre-signup'),
      bundling: {
        minify: true,
        sourceMap: true,
        target: 'node22',
        format: OutputFormat.ESM,
        externalModules: ['@aws-sdk/*'],
      },
    });

    const postConfirmationTrigger = new NodejsFunction(this, 'PostConfirmationTrigger', {
      functionName: `challenge-tracker-${stage}-post-confirmation`,
      entry: path.join(__dirname, '../../triggers/post-confirmation/index.ts'),
      handler: 'handler',
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(5),
      logGroup: triggerLogGroup('post-confirmation'),
      bundling: {
        minify: true,
        sourceMap: true,
        target: 'node22',
        format: OutputFormat.ESM,
        externalModules: ['@aws-sdk/*'],
      },
    });

    this.userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: `challenge-tracker-${stage}`,
      // Sign-up + sign-in
      selfSignUpEnabled: true,
      signInAliases: { email: true, username: false },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      // Email-as-username — Cognito's standard email-only configuration.
      standardAttributes: {
        email: { required: true, mutable: true },
      },
      // Password policy — brief mandate.
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
      },
      // MFA — optional, TOTP only. SMS is intentionally off to avoid
      // SNS billing surprises.
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { sms: false, otp: true },
      // Email — Cognito default initially. Switch to SES post-sandbox
      // (see README).
      email: cognito.UserPoolEmail.withCognito(),
      // Account recovery via verified email only.
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      // Removal policy — dev: destroy on stack delete. Prod: retain.
      removalPolicy: stage === 'prod' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      // Empty placeholder triggers.
      lambdaTriggers: {
        preSignUp: preSignUpTrigger,
        postConfirmation: postConfirmationTrigger,
      },
      // Essentials tier — 10,000 MAU free. L2 prop added in cdk 2.158+.
      featurePlan: cognito.FeaturePlan.LITE,
    });

    this.userPoolClient = new cognito.UserPoolClient(this, 'UserPoolClient', {
      userPool: this.userPool,
      userPoolClientName: `challenge-tracker-${stage}-spa`,
      // Public SPA — no client secret.
      generateSecret: false,
      // Per the brief: SRP for sign-in, refresh tokens. No admin / no
      // legacy USER_PASSWORD flows.
      authFlows: {
        userSrp: true,
        // adminUserPassword, userPassword, custom all disabled.
      },
      // Refresh = 30 days to minimize MAU billing inflation from
      // background refreshes. Access + ID = 1h each.
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
      // OAuth — Code + PKCE flow only, OpenID + email + profile scopes.
      oAuth: {
        flows: {
          authorizationCodeGrant: true,
          implicitCodeGrant: false,
          clientCredentials: false,
        },
        scopes: [
          cognito.OAuthScope.OPENID,
          cognito.OAuthScope.EMAIL,
          cognito.OAuthScope.PROFILE,
        ],
        callbackUrls: config.cognitoCallbackUrls,
        logoutUrls: config.cognitoLogoutUrls,
      },
      // Anti-account-enumeration — return generic errors on failed
      // login regardless of whether the user exists.
      preventUserExistenceErrors: true,
    });

    // Hosted UI domain — Cognito-managed (e.g.
    // `nelsonriera-challenge-tracker-dev.auth.us-east-2.amazoncognito.com`).
    this.userPoolDomain = this.userPool.addDomain('HostedUiDomain', {
      cognitoDomain: {
        domainPrefix: `nelsonriera-challenge-tracker-${stage}`,
      },
    });

    // Issuer URL — for the JWT authorizer in ApiStack.
    this.issuerUrl = `https://cognito-idp.${this.region}.amazonaws.com/${this.userPool.userPoolId}`;

    // --- Outputs ----------------------------------------------------

    new CfnOutput(this, 'UserPoolId', {
      value: this.userPool.userPoolId,
      description: 'Cognito User Pool ID',
      exportName: `ChallengeTracker-${stage}-UserPoolId`,
    });

    new CfnOutput(this, 'UserPoolClientId', {
      value: this.userPoolClient.userPoolClientId,
      description: 'Cognito App Client ID (public SPA)',
      exportName: `ChallengeTracker-${stage}-UserPoolClientId`,
    });

    new CfnOutput(this, 'HostedUiDomain', {
      value: this.userPoolDomain.domainName,
      description: 'Cognito Hosted UI domain prefix',
      exportName: `ChallengeTracker-${stage}-HostedUiDomain`,
    });

    new CfnOutput(this, 'HostedUiBaseUrl', {
      value: Fn.join('', [
        'https://',
        this.userPoolDomain.domainName,
        '.auth.',
        this.region,
        '.amazoncognito.com',
      ]),
      description: 'Full Cognito Hosted UI base URL',
    });

    new CfnOutput(this, 'IssuerUrl', {
      value: this.issuerUrl,
      description: 'OAuth issuer URL — feeds the API Gateway JWT authorizer',
      exportName: `ChallengeTracker-${stage}-IssuerUrl`,
    });
  }
}
