# Migration Checklist

Ordered steps to get from the current Render-hosted `challenge-api` to this AWS-serverless backend. Tick items off as you go. None of these mutate AWS without a confirmation prompt unless explicitly noted.

---

## Phase 0 — Prep (one-time, no AWS changes)

- [ ] Confirm AWS account ID and that local `aws sts get-caller-identity` returns it.
- [ ] Confirm Node 22 is active locally (`node -v`).
- [ ] `pnpm install` at the repo root.
- [ ] `pnpm --dir lambda install`.
- [ ] `pnpm tsc --noEmit` — should be clean.
- [ ] `pnpm --dir lambda typecheck` — should be clean.

## Phase 1 — Bootstrap AWS for CDK

- [ ] Run `pnpm dlx aws-cdk@latest bootstrap aws://<account-id>/us-east-2`.
- [ ] Set up the GitHub Actions OIDC provider + deploy role (see README §3 "Set up GitHub Actions OIDC").
- [ ] Add `AWS_DEPLOY_ROLE_ARN` as a GitHub Actions secret on the repo.

## Phase 2 — First dev deploy

- [ ] `pnpm synth:dev` — should produce a CloudFormation template offline with no errors.
- [ ] `pnpm diff:dev` — review the resource list.
- [ ] `pnpm deploy:dev` — should land cleanly. Capture the outputs from the terminal (or `aws cloudformation describe-stacks --stack-name ChallengeTracker-dev-Auth`).
- [ ] Set the Mongo connection string in `challenge-tracker/dev/mongodb` (see README §1).
- [ ] Subscribe an email to the `challenge-tracker-dev-alerts` SNS topic.

## Phase 3 — Smoke-test dev

- [ ] Hit `https://<api-id>.execute-api.us-east-2.amazonaws.com/health` — expect `{"ok":true,"stage":"dev",...}`.
- [ ] Sign up a test user via the Cognito Hosted UI (URL is in the `HostedUiBaseUrl` output).
- [ ] Get an access token: `aws cognito-idp initiate-auth --auth-flow USER_SRP_AUTH ...` or use the frontend.
- [ ] `curl -H "Authorization: Bearer <token>" https://<api-id>.execute-api.us-east-2.amazonaws.com/workouts` — expect `{"items":[],"nextCursor":null}`.
- [ ] `curl -X POST -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d '{"date":"2026-05-18","activityType":"running"}' .../workouts` — expect 201 + the created workout.
- [ ] Tail the Lambda log group in CloudWatch to confirm structured logging is landing.

## Phase 4 — Wire the frontend (dev)

- [ ] In `challenge-tracker/.env` (or per-env), set `VITE_API_URL` to the dev API base URL.
- [ ] Swap `@clerk/clerk-react` for `aws-amplify` (see README "Clerk → Cognito migration guide" §"Frontend changes").
- [ ] Configure Amplify with the CDK outputs (User Pool ID, App Client ID, Hosted UI domain).
- [ ] Verify sign-up + sign-in + at least one authenticated API call from the browser.

## Phase 5 — First prod deploy

- [ ] Manually trigger the `Deploy (prod)` workflow from the GitHub Actions UI (or run `pnpm deploy:prod` locally with prod creds).
- [ ] Repeat Mongo secret + SNS subscription for `prod`.
- [ ] Smoke-test the prod API the same way as dev.

## Phase 6 — Custom domain (when ready)

- [ ] Migrate `nelsonriera.com` to Route 53 (or delegate a subdomain). Confirm the hosted zone is in this AWS account.
- [ ] Uncomment `customDomain` in `config/dev.ts` and `config/prod.ts`.
- [ ] Re-deploy both stages. CDK provisions ACM cert + DomainName + A-record.
- [ ] Once `https://challenge-tracker-api.nelsonriera.com` resolves, flip the frontend's `VITE_API_URL` to it.

## Phase 7 — Cutover from Render

- [ ] Migrate / re-create test users in Cognito (see Clerk migration guide).
- [ ] For each User document in Mongo, set `cognitoSub` by email match (one-off ad-hoc script).
- [ ] Soak the new stack for 24h with both AWS + Render running in parallel.
- [ ] Flip the frontend env in Vercel/Netlify to point only at the new AWS backend.
- [ ] Watch the alarms for 24–48h. If clean, tear down the Render service.

## Phase 8 — Migrate the rest of the resources

The brief shipped only `workouts` as the canonical example. Each remaining domain (`challenges`, `stats`, `users`, `upload`) follows the same shape:

- Add `lambda/src/routes/<resource>.ts` mirroring the structure of `workouts.ts`.
- Add a Zod schema in `lambda/src/db/schemas.ts`.
- If the resource needs new IAM permissions (e.g. `upload` needs `s3:PutObject`), add a scoped statement on the Lambda role in `ApiStack.ts`.
- Deploy + smoke-test.

Migrate one resource per PR. Stop and ask if any resource needs more than `secretsmanager:GetSecretValue` + the existing role permissions — every new IAM grant should be justified.
