import { RetentionDays } from 'aws-cdk-lib/aws-logs';

/**
 * Map a numeric day count (from EnvConfig) to the CDK RetentionDays
 * enum. Throws if the day count doesn't have a corresponding enum
 * value — CloudWatch only supports a fixed set of retention windows.
 */
export const mapRetentionDays = (days: number): RetentionDays => {
  const table: Record<number, RetentionDays> = {
    1: RetentionDays.ONE_DAY,
    3: RetentionDays.THREE_DAYS,
    5: RetentionDays.FIVE_DAYS,
    7: RetentionDays.ONE_WEEK,
    14: RetentionDays.TWO_WEEKS,
    30: RetentionDays.ONE_MONTH,
    60: RetentionDays.TWO_MONTHS,
    90: RetentionDays.THREE_MONTHS,
    120: RetentionDays.FOUR_MONTHS,
    150: RetentionDays.FIVE_MONTHS,
    180: RetentionDays.SIX_MONTHS,
    365: RetentionDays.ONE_YEAR,
    400: RetentionDays.THIRTEEN_MONTHS,
    545: RetentionDays.EIGHTEEN_MONTHS,
    731: RetentionDays.TWO_YEARS,
    1827: RetentionDays.FIVE_YEARS,
    3653: RetentionDays.TEN_YEARS,
  };
  const value = table[days];
  if (!value) {
    throw new Error(
      `Unsupported logRetentionDays=${days}. CloudWatch accepts one of: ${Object.keys(table).join(', ')}.`,
    );
  }
  return value;
};
