import { CfnOutput, Duration, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import {
  Alarm,
  ComparisonOperator,
  MathExpression,
  Metric,
  TreatMissingData,
} from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import type { HttpApi } from 'aws-cdk-lib/aws-apigatewayv2';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import type { LogGroup } from 'aws-cdk-lib/aws-logs';
import type { EnvConfig } from '../../config/EnvConfig';

export interface MonitoringStackProps extends StackProps {
  config: EnvConfig;
  lambdaFunction: IFunction;
  httpApi: HttpApi;
  lambdaLogGroup: LogGroup;
}

/**
 * Alarms + SNS topic per environment, plus the account-wide AWS Budget
 * (created only in `prod` so we don't duplicate it).
 *
 * No email subscription is created automatically — that's a manual
 * `aws sns subscribe` step documented in the README, by design, so a
 * stray deploy can't send a confirmation email you don't expect.
 */
export class MonitoringStack extends Stack {
  public readonly alertsTopic: Topic;

  constructor(scope: Construct, id: string, props: MonitoringStackProps) {
    super(scope, id, props);

    const { config, lambdaFunction, httpApi } = props;
    const stage = config.stage;

    // --- Single SNS topic per env for all alarm actions ------------
    this.alertsTopic = new Topic(this, 'AlertsTopic', {
      topicName: `challenge-tracker-${stage}-alerts`,
      displayName: `challenge-tracker (${stage}) alerts`,
    });

    const action = new SnsAction(this.alertsTopic);

    // --- Lambda error-rate alarm (errors / invocations > 1%) -------
    const lambdaErrors = lambdaFunction.metricErrors({
      period: Duration.minutes(5),
      statistic: 'Sum',
    });
    const lambdaInvocations = lambdaFunction.metricInvocations({
      period: Duration.minutes(5),
      statistic: 'Sum',
    });
    const errorRate = new MathExpression({
      expression: '(errors / invocations) * 100',
      usingMetrics: {
        errors: lambdaErrors,
        invocations: lambdaInvocations,
      },
      period: Duration.minutes(5),
      label: 'Lambda error rate (%)',
    });
    const errorRateAlarm = new Alarm(this, 'LambdaErrorRateAlarm', {
      alarmName: `challenge-tracker-${stage}-lambda-error-rate`,
      alarmDescription: 'Lambda error rate over 1% (5-min window)',
      metric: errorRate,
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
    errorRateAlarm.addAlarmAction(action);

    // --- Lambda throttle alarm -------------------------------------
    const throttleAlarm = new Alarm(this, 'LambdaThrottleAlarm', {
      alarmName: `challenge-tracker-${stage}-lambda-throttles`,
      alarmDescription:
        'Lambda concurrency cap is hitting. Either bump reservedConcurrency or investigate.',
      metric: lambdaFunction.metricThrottles({
        period: Duration.minutes(5),
        statistic: 'Sum',
      }),
      threshold: 0,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
    throttleAlarm.addAlarmAction(action);

    // --- API Gateway 5XX rate alarm --------------------------------
    const apiCount = new Metric({
      namespace: 'AWS/ApiGateway',
      metricName: 'Count',
      dimensionsMap: { ApiId: httpApi.apiId, Stage: '$default' },
      period: Duration.minutes(5),
      statistic: 'Sum',
    });
    const api5xx = new Metric({
      namespace: 'AWS/ApiGateway',
      metricName: '5xx',
      dimensionsMap: { ApiId: httpApi.apiId, Stage: '$default' },
      period: Duration.minutes(5),
      statistic: 'Sum',
    });
    const apiErrorRate = new MathExpression({
      expression: '(fivexx / count) * 100',
      usingMetrics: { fivexx: api5xx, count: apiCount },
      period: Duration.minutes(5),
      label: 'API Gateway 5xx rate (%)',
    });
    const api5xxAlarm = new Alarm(this, 'ApiGw5xxRateAlarm', {
      alarmName: `challenge-tracker-${stage}-apigw-5xx-rate`,
      alarmDescription: 'API Gateway 5xx error rate over 1% (5-min window)',
      metric: apiErrorRate,
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
    api5xxAlarm.addAlarmAction(action);

    // --- AWS Budget at account level (prod only) -------------------
    // Budgets are account-scoped, so we create them only in the prod
    // stage. Thresholds are absolute USD amounts per the brief.
    if (stage === 'prod') {
      const highest = Math.max(...config.budgetThresholdsUsd);
      new CfnBudget(this, 'AccountBudget', {
        budget: {
          budgetName: 'challenge-tracker-monthly',
          budgetType: 'COST',
          timeUnit: 'MONTHLY',
          budgetLimit: { amount: highest, unit: 'USD' },
        },
        notificationsWithSubscribers: config.budgetThresholdsUsd.map(
          (threshold) => ({
            notification: {
              notificationType: 'ACTUAL',
              comparisonOperator: 'GREATER_THAN',
              threshold,
              thresholdType: 'ABSOLUTE_VALUE',
            },
            subscribers: [
              {
                subscriptionType: 'EMAIL',
                address: config.budgetAlertEmail,
              },
            ],
          }),
        ),
      });
    }

    // --- Outputs ---------------------------------------------------
    new CfnOutput(this, 'AlertsTopicArn', {
      value: this.alertsTopic.topicArn,
      description: 'Subscribe with: aws sns subscribe --topic-arn <this> --protocol email --notification-endpoint <you>',
      exportName: `ChallengeTracker-${stage}-AlertsTopicArn`,
    });
  }
}
