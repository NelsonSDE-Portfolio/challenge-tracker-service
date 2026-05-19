import type { PreSignUpTriggerEvent, PreSignUpTriggerHandler } from 'aws-lambda';

/**
 * Cognito PreSignUp trigger — fires before a user is created.
 * Placeholder for now. Extend here when you need to:
 *   - auto-confirm users matching a domain rule,
 *   - reject sign-ups based on attributes,
 *   - link an external IdP identity.
 */
export const handler: PreSignUpTriggerHandler = async (event: PreSignUpTriggerEvent) => {
  return event;
};
