import { Stage, StageProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { AuthStack } from '../stacks/AuthStack';
import { ApiStack } from '../stacks/ApiStack';
import { MonitoringStack } from '../stacks/MonitoringStack';
import type { EnvConfig } from '../../config/EnvConfig';

export interface AppStageProps extends StageProps {
  config: EnvConfig;
}

/**
 * One AppStage per environment. Each Stage instantiates the same set of
 * Stacks parameterized by EnvConfig. Stack IDs are stage-suffixed via
 * the parent Stage's path so deployments stay isolated.
 *
 * Wiring order: Auth → Api (consumes Cognito outputs) → Monitoring
 * (alarms on Api + Auth log groups, Budget at the account level).
 */
export class AppStage extends Stage {
  public readonly auth: AuthStack;
  public readonly api: ApiStack;
  public readonly monitoring: MonitoringStack;

  constructor(scope: Construct, id: string, props: AppStageProps) {
    super(scope, id, props);

    const { config } = props;

    this.auth = new AuthStack(this, 'Auth', { config });

    this.api = new ApiStack(this, 'Api', {
      config,
      userPool: this.auth.userPool,
      userPoolClient: this.auth.userPoolClient,
    });
    this.api.addDependency(this.auth);

    this.monitoring = new MonitoringStack(this, 'Monitoring', {
      config,
      lambdaFunction: this.api.workoutsLambda,
      httpApi: this.api.httpApi,
      lambdaLogGroup: this.api.lambdaLogGroup,
    });
    this.monitoring.addDependency(this.api);
  }
}
