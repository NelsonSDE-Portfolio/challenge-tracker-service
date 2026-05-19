import type {
  PostConfirmationTriggerEvent,
  PostConfirmationTriggerHandler,
} from 'aws-lambda';

/**
 * Cognito PostConfirmation trigger — fires after a user confirms their
 * email. Placeholder for now. Extend here when you need to:
 *   - provision a row in your DB keyed by `event.request.userAttributes.sub`,
 *   - send a welcome email,
 *   - emit an audit event.
 */
export const handler: PostConfirmationTriggerHandler = async (
  event: PostConfirmationTriggerEvent,
) => {
  return event;
};
