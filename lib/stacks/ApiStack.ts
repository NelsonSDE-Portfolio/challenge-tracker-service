import * as path from 'node:path';
import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  StackProps,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import {
  CorsHttpMethod,
  DomainName,
  HttpApi,
  HttpMethod,
  HttpStage,
} from 'aws-cdk-lib/aws-apigatewayv2';
import { CfnStage } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import {
  Architecture,
  IFunction,
  LoggingFormat,
  Runtime,
  Tracing,
} from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Certificate, CertificateValidation } from 'aws-cdk-lib/aws-certificatemanager';
import { ARecord, HostedZone, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { ApiGatewayv2DomainProperties } from 'aws-cdk-lib/aws-route53-targets';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import type { EnvConfig } from '../../config/EnvConfig';
import { mapRetentionDays } from '../util/retention';

export interface ApiStackProps extends StackProps {
  config: EnvConfig;
  userPool: cognito.UserPool;
  userPoolClient: cognito.UserPoolClient;
}

/**
 * HTTP API + JWT authorizer + workouts Lambda + Secrets Manager secret
 * for the Mongo connection string. Custom domain is optional and gated
 * on `config.customDomain` — flip it on in the config file once the
 * apex domain's Route 53 hosted zone is in this AWS account.
 */
export class ApiStack extends Stack {
  public readonly httpApi: HttpApi;
  public readonly workoutsLambda: IFunction;
  public readonly lambdaLogGroup: LogGroup;
  public readonly mongoSecret: Secret;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const { config, userPool, userPoolClient } = props;
    const stage = config.stage;

    // --- Mongo connection-string secret ----------------------------
    // CDK creates the secret with a placeholder JSON. The real value
    // must be set manually in the AWS Console / CLI after the first
    // deploy. README has the step-by-step.
    this.mongoSecret = new Secret(this, 'MongoConnectionString', {
      secretName: `challenge-tracker/${stage}/mongodb`,
      description: 'MongoDB Atlas SRV connection string for the Lambda',
      secretStringValue: undefined,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ connectionString: 'REPLACE_ME' }),
        generateStringKey: '_placeholder',
      },
      removalPolicy:
        stage === 'prod' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    // --- Workouts Lambda log group (explicit, retention-enforced) ---
    this.lambdaLogGroup = new LogGroup(this, 'WorkoutsLambdaLogs', {
      logGroupName: `/aws/lambda/challenge-tracker-${stage}-workouts`,
      retention: mapRetentionDays(config.logRetentionDays),
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // --- Workouts Lambda -------------------------------------------
    const workoutsLambda = new NodejsFunction(this, 'WorkoutsLambda', {
      functionName: `challenge-tracker-${stage}-workouts`,
      entry: path.join(__dirname, '../../lambda/src/index.ts'),
      handler: 'handler',
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: config.lambdaMemoryMb,
      timeout: Duration.seconds(10),
      reservedConcurrentExecutions: config.lambdaReservedConcurrency,
      logGroup: this.lambdaLogGroup,
      loggingFormat: LoggingFormat.JSON,
      tracing: Tracing.DISABLED, // X-Ray costs money; enable post-MVP if needed
      environment: {
        STAGE: stage,
        MONGO_SECRET_ARN: this.mongoSecret.secretArn,
        COGNITO_USER_POOL_ID: userPool.userPoolId,
        COGNITO_APP_CLIENT_ID: userPoolClient.userPoolClientId,
        LOG_LEVEL: stage === 'prod' ? 'info' : 'debug',
        // AWS_REGION is provided by the Lambda runtime automatically.
      },
      bundling: {
        minify: true,
        sourceMap: true,
        target: 'node22',
        format: OutputFormat.ESM,
        // `mainFields` is required for ESM packages that publish both
        // CJS and ESM (most of npm). Without it, esbuild can pick the
        // CJS entry and the resulting ESM bundle won't run.
        mainFields: ['module', 'main'],
        // Lambda's Node 22 runtime ships AWS SDK v3 — exclude it from
        // the bundle to shrink cold-start.
        externalModules: ['@aws-sdk/*'],
        // Lambda's ESM runtime needs Node-style require shims for some
        // CJS-only deps used by `mongodb`.
        banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
        // Honor the lambda subproject's lockfile so NodejsFunction's
        // dependency tree is reproducible.
        nodeModules: ['hono', 'mongodb', 'zod'],
      },
      projectRoot: path.join(__dirname, '../../lambda'),
      depsLockFilePath: path.join(__dirname, '../../lambda/pnpm-lock.yaml'),
    });

    this.workoutsLambda = workoutsLambda;

    // Scoped read on the Mongo secret — no wildcards.
    this.mongoSecret.grantRead(workoutsLambda);

    // --- HTTP API --------------------------------------------------
    this.httpApi = new HttpApi(this, 'HttpApi', {
      apiName: `challenge-tracker-${stage}`,
      description: `challenge-tracker HTTP API (${stage})`,
      // Built-in CORS handles OPTIONS preflight at the edge — saves a
      // Lambda invocation per preflight and keeps Hono CORS-free.
      corsPreflight: {
        allowOrigins: config.corsOrigins,
        allowMethods: [
          CorsHttpMethod.GET,
          CorsHttpMethod.POST,
          CorsHttpMethod.PUT,
          CorsHttpMethod.PATCH,
          CorsHttpMethod.DELETE,
          CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['Authorization', 'Content-Type'],
        maxAge: Duration.seconds(600),
        allowCredentials: false,
      },
      createDefaultStage: true,
    });

    // --- JWT authorizer --------------------------------------------
    const issuer = `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`;
    const jwtAuthorizer = new HttpJwtAuthorizer('JwtAuth', issuer, {
      authorizerName: `challenge-tracker-${stage}-jwt`,
      jwtAudience: [userPoolClient.userPoolClientId],
      identitySource: ['$request.header.Authorization'],
    });

    const integration = new HttpLambdaIntegration(
      'WorkoutsIntegration',
      workoutsLambda,
    );

    // --- Routes ----------------------------------------------------
    // Public health probe — no authorizer.
    this.httpApi.addRoutes({
      path: '/health',
      methods: [HttpMethod.GET],
      integration,
    });

    // Catch-all authenticated routes. ANY excludes OPTIONS in practice
    // because API Gateway's built-in CORS short-circuits preflight at
    // the edge before this route is matched.
    this.httpApi.addRoutes({
      path: '/{proxy+}',
      methods: [HttpMethod.ANY],
      integration,
      authorizer: jwtAuthorizer,
    });

    // --- Stage-level throttling + access logging (L1 escape hatch) -
    const accessLogGroup = new LogGroup(this, 'HttpApiAccessLogs', {
      logGroupName: `/aws/apigateway/challenge-tracker-${stage}`,
      retention: mapRetentionDays(config.logRetentionDays),
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const defaultStage = this.httpApi.defaultStage as HttpStage;
    const cfnStage = defaultStage.node.defaultChild as CfnStage;
    cfnStage.defaultRouteSettings = {
      throttlingBurstLimit: config.apiThrottleBurst,
      throttlingRateLimit: config.apiThrottleRate,
      detailedMetricsEnabled: false, // billable, leave off
    };
    cfnStage.accessLogSettings = {
      destinationArn: accessLogGroup.logGroupArn,
      format: JSON.stringify({
        requestId: '$context.requestId',
        ip: '$context.identity.sourceIp',
        requestTime: '$context.requestTime',
        httpMethod: '$context.httpMethod',
        routeKey: '$context.routeKey',
        status: '$context.status',
        protocol: '$context.protocol',
        responseLength: '$context.responseLength',
        responseLatency: '$context.responseLatency',
        sub: '$context.authorizer.claims.sub',
        userAgent: '$context.identity.userAgent',
        integrationStatus: '$context.integrationStatus',
        integrationErrorMessage: '$context.integrationErrorMessage',
      }),
    };

    // --- Optional custom domain ------------------------------------
    if (config.customDomain) {
      const { apex, apiHost } = config.customDomain;

      // The hosted zone for `apex` must already exist in this AWS
      // account. `fromLookup` reads it at synth time; ensure your CDK
      // CLI has credentials for the right account.
      const hostedZone = HostedZone.fromLookup(this, 'HostedZone', {
        domainName: apex,
      });

      // Regional ACM cert — HTTP APIs don't support edge-optimized.
      const certificate = new Certificate(this, 'ApiCertificate', {
        domainName: apiHost,
        validation: CertificateValidation.fromDns(hostedZone),
      });

      const customDomain = new DomainName(this, 'ApiDomain', {
        domainName: apiHost,
        certificate,
      });

      // Map the API's default stage to the custom domain root path.
      this.httpApi.addStage(`${stage}-custom`, {
        autoDeploy: true,
        domainMapping: { domainName: customDomain },
      });

      new ARecord(this, 'ApiAliasRecord', {
        zone: hostedZone,
        recordName: apiHost.replace(`.${apex}`, ''),
        target: RecordTarget.fromAlias(
          new ApiGatewayv2DomainProperties(
            customDomain.regionalDomainName,
            customDomain.regionalHostedZoneId,
          ),
        ),
      });

      new CfnOutput(this, 'CustomDomainUrl', {
        value: `https://${apiHost}`,
        description: 'Custom-domain API base URL',
      });
    }

    // --- Outputs ---------------------------------------------------
    new CfnOutput(this, 'HttpApiUrl', {
      value: this.httpApi.apiEndpoint,
      description: 'Bare API Gateway invoke URL (no custom domain)',
      exportName: `ChallengeTracker-${stage}-HttpApiUrl`,
    });

    new CfnOutput(this, 'MongoSecretArn', {
      value: this.mongoSecret.secretArn,
      description: 'Secrets Manager ARN holding the Mongo connection string',
      exportName: `ChallengeTracker-${stage}-MongoSecretArn`,
    });
  }
}
