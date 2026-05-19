# challenge-tracker-service

AWS-serverless backend for the challenge-tracker portfolio project. A single Hono application packaged as one Lambda per environment, fronted by an API Gateway HTTP API with a Cognito JWT authorizer, deployed via AWS CDK v2.

This repo replaces the previous `challenge-api` NestJS service hosted on Render.

---

## Stack

| Concern | Choice |
|---|---|
| IaC | AWS CDK v2 (TypeScript) |
| Backend framework | [Hono](https://hono.dev/) on Lambda |
| Edge | API Gateway HTTP API + JWT authorizer |
| Auth | Amazon Cognito User Pools (Essentials tier) |
| Runtime | Node.js 22 on ARM64 (Graviton) |
| Bundling | esbuild via `NodejsFunction` |
| Database | MongoDB Atlas (M0 free tier, external) |
| Validation | [Zod](https://zod.dev/) via `@hono/zod-validator` |
| Secrets | AWS Secrets Manager (Mongo connection string only) |
| CI/CD | GitHub Actions + OIDC to AWS |
| Region | `us-east-2` (Ohio) |
| Stages | `dev`, `prod` |

---

## Layout

```
bin/app.ts                 # CDK app entrypoint, one Stage per env
config/
  EnvConfig.ts             # Typed config interface
  dev.ts                   # Per-env values
  prod.ts
lib/
  stages/AppStage.ts       # cdk.Stage: composes the 3 stacks
  stacks/
    AuthStack.ts           # Cognito UserPool + App Client + Hosted UI
    ApiStack.ts            # HTTP API + Lambda + Secrets + custom domain
    MonitoringStack.ts     # Alarms + SNS + Budget (prod only)
  util/retention.ts        # days → RetentionDays helper
lambda/
  src/
    index.ts               # Hono `handle()` adapter
    app.ts                 # Hono app composition
    middleware/{claims,errors,logger}.ts
    routes/{health,workouts}.ts
    db/{mongo,schemas}.ts
  package.json             # runtime deps (hono, mongodb, zod)
triggers/
  pre-signup/index.ts      # Cognito trigger placeholders (no-op)
  post-confirmation/index.ts
.github/workflows/         # CI + per-stage deploy
```

---

## Prerequisites

- Node 22 (see `.nvmrc`).
- pnpm 9 (the repo and `lambda/` both use pnpm).
- AWS account + AWS CLI configured (`aws configure` with credentials for the target account).
- CDK CLI bootstrapped per target region:

```bash
pnpm install
pnpm --dir lambda install
pnpm dlx aws-cdk@latest bootstrap aws://<account-id>/us-east-2
```

---

## Deploy

```bash
# Diff before any deploy to see exactly what changes
pnpm diff:dev
pnpm deploy:dev

# Prod is gated through the GitHub Actions UI (workflow_dispatch).
pnpm deploy:prod   # local fallback
```

The first `cdk deploy <stage>` creates:

1. Cognito User Pool, App Client, Hosted UI domain, and the two placeholder triggers.
2. Secrets Manager secret `challenge-tracker/<stage>/mongodb` with a placeholder JSON value.
3. The workouts Lambda function + log group.
4. HTTP API + JWT authorizer + routes + access-log group.
5. SNS topic + 3 CloudWatch alarms.
6. (`prod` only) AWS Budget at $5/$20/$50 USD/month.
7. (When `config.customDomain` is non-null) ACM cert + DomainName + Route 53 A-record.

---

## Post-deploy: one-time manual steps

### 1. Set the Mongo connection string

CDK creates the secret with the placeholder `{"connectionString": "REPLACE_ME"}`. The Lambda refuses to start with that value — replace it.

```bash
aws secretsmanager put-secret-value \
  --secret-id challenge-tracker/dev/mongodb \
  --secret-string '{"connectionString":"mongodb+srv://<user>:<password>@<cluster>.mongodb.net/<dbname>?retryWrites=true&w=majority"}' \
  --region us-east-2
```

Repeat for `challenge-tracker/prod/mongodb`.

### 2. Subscribe an email to the alerts SNS topic

Intentionally not auto-subscribed in CDK so you don't get a confirmation email from an unexpected deploy. Grab the topic ARN from the stack output (`AlertsTopicArn`) and:

```bash
aws sns subscribe \
  --topic-arn arn:aws:sns:us-east-2:<acct>:challenge-tracker-dev-alerts \
  --protocol email \
  --notification-endpoint you@example.com \
  --region us-east-2
```

Confirm the subscription via the email AWS sends.

### 3. Set up GitHub Actions OIDC (one-time, per account)

Allows the GHA workflows to assume a deploy role without long-lived static credentials.

**a) Create the GitHub OIDC provider in your AWS account (once):**

```bash
aws iam create-open-id-connect-provider \
  --url https://token.actions.githubusercontent.com \
  --client-id-list sts.amazonaws.com \
  --thumbprint-list 6938fd4d98bab03faadb97b34396831e3780aea1
```

**b) Create a deploy role** with trust policy scoped to this repo. Save the following as `gha-trust.json`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
        "StringLike": { "token.actions.githubusercontent.com:sub": "repo:NelsonSDE-Portfolio/challenge-tracker-service:*" }
      }
    }
  ]
}
```

```bash
aws iam create-role \
  --role-name gha-deploy-challenge-tracker \
  --assume-role-policy-document file://gha-trust.json

# AdministratorAccess on the deploy role is the pragmatic CDK pattern.
# Tighter policies require enumerating every service CDK touches.
aws iam attach-role-policy \
  --role-name gha-deploy-challenge-tracker \
  --policy-arn arn:aws:iam::aws:policy/AdministratorAccess
```

**c) Add the role ARN as a GitHub Actions secret:**

In repo Settings → Secrets and variables → Actions → New repository secret:
- Name: `AWS_DEPLOY_ROLE_ARN`
- Value: `arn:aws:iam::<ACCOUNT_ID>:role/gha-deploy-challenge-tracker`

### 4. (When ready) Enable the custom domain

1. Migrate `nelsonriera.com` to Route 53 (or delegate a subdomain). Make sure the hosted zone exists in **this AWS account**.
2. Uncomment and fill in `customDomain` in `config/dev.ts` and `config/prod.ts`.
3. `pnpm deploy:<stage>` — CDK creates the ACM cert (DNS validation against the hosted zone) + DomainName + A-record.
4. Once `https://challenge-tracker-api.nelsonriera.com` resolves, update the frontend's `VITE_API_URL` to the new base.

### 5. (Optional) Bump Cognito out of email sandbox

Cognito's default email sender caps at 50 sends/day. Past that:
1. Provision a domain in SES (`aws ses verify-domain-identity --domain nelsonriera.com`).
2. Request production access in the SES console.
3. Update `AuthStack`'s `email:` prop to `UserPoolEmail.withSES(...)`.

---

## Cost estimate

Assumes us-east-2 pricing, May 2026. "Couple invocations per day" baseline; the brief's hypothetical traffic numbers in parens.

| Item | `dev` (~1K req/mo) | `prod` (~60 req/mo actual / ~100K req/mo headroom) | Notes |
|---|---:|---:|---|
| Lambda compute (ARM, 512MB, 1s avg) | $0 | $0 | 400K GB-s always-free; 1M requests always-free |
| HTTP API requests | $0 | $0–$0.10 | Free first 1M/mo for 12 months, then $1/M |
| Cognito Essentials (MAU) | $0 | $0 | 10K MAU free always |
| Secrets Manager | $0.40 | $0.40 | 1 secret per env × $0.40/secret/mo |
| CloudWatch Logs (ingest + storage) | $0 | $0 | 5GB free; this service generates <100MB/mo |
| Route 53 hosted zone | $0 | $0.50 | One zone for nelsonriera.com, shared with other apps |
| ACM cert | $0 | $0 | Public certs are free in ACM |
| SNS notifications | $0 | $0 | First 1K email notifications/mo free |
| AWS Budgets | $0 | $0 | First 2 budgets/account free |
| **Total** | **~$0.40** | **~$0.90–$1.00** | Total across both envs: **< $1.50/mo** |

The `lambdaReservedConcurrency` cap (5 in dev, 10 in prod) and the API Gateway stage throttling (40/100 burst per env) are the hard guardrails preventing a runaway bug from blowing past the AWS Budget thresholds.

---

## Clerk → Cognito migration guide

### Auth flow differences

**Before (Clerk):**

```tsx
// frontend
import { SignIn, useUser } from '@clerk/clerk-react';
const { user } = useUser();
const token = await user?.getToken();

// backend (NestJS guard)
const payload = await verifyToken(token, { secretKey: CLERK_SECRET });
```

**After (Cognito + Amplify Auth v6):**

```tsx
// frontend
import { Amplify } from 'aws-amplify';
import { signIn, getCurrentUser, fetchAuthSession } from 'aws-amplify/auth';

Amplify.configure({
  Auth: {
    Cognito: {
      userPoolId: '<UserPoolId from CDK output>',
      userPoolClientId: '<UserPoolClientId from CDK output>',
      loginWith: {
        oauth: {
          domain: '<HostedUiDomain>.auth.us-east-2.amazoncognito.com',
          scopes: ['openid', 'email', 'profile'],
          redirectSignIn: ['http://localhost:4001/auth/callback'],
          redirectSignOut: ['http://localhost:4001/'],
          responseType: 'code',
        },
      },
    },
  },
});

const session = await fetchAuthSession();
const token = session.tokens?.accessToken.toString();
```

```ts
// backend — NO verification. API Gateway already did it.
const claims = event.requestContext.authorizer.jwt.claims;
const userId = claims.sub;
```

### JWT verification shift

| Stage | Before (Clerk) | After (Cognito) |
|---|---|---|
| Where verified | NestJS middleware against Clerk JWKS | API Gateway HTTP API JWT authorizer against Cognito JWKS |
| App-layer code | `verifyToken(token, ...)` | Read claims from `event.requestContext.authorizer.jwt.claims` — no verification |
| Public routes | Manual `@SkipAuth()` decorator | Route declared without `authorizer` in CDK |

### User migration strategy

Current count: **< 10 users** (portfolio test accounts).

Recommended: **skip the migration script. Have users re-sign-up.**

The Mongo schema makes this painless — Clerk IDs are not stored as foreign keys in `workouts` or other collections. They live only on the `User` document as a `clerkId` field. After re-signup with Cognito, set `cognitoSub` on each User document by email match (one ad-hoc script run).

For larger user bases, see the brief's `AdminCreateUser` + `MessageAction=SUPPRESS` + forced-password-reset flow. Not implemented here — add if/when needed.

### ID mapping

- Clerk `user_xxxxx` ID lived on `User.clerkId`.
- Cognito `sub` is a UUID. Stored as `User.cognitoSub` going forward.
- The two never coexist long-term: after re-signup, drop `clerkId` from the schema.

### Frontend changes (high-level)

```bash
pnpm remove @clerk/clerk-react @clerk/clerk-js
pnpm add aws-amplify @aws-amplify/ui-react
```

- Replace `<ClerkProvider>` with `Amplify.configure(...)` at the app entry.
- Replace `<SignIn />` with Amplify's `<Authenticator>` component (Hosted UI redirect) or build a custom form via `signIn()`.
- Replace `useUser()` reads with `useAuthenticator()` / `getCurrentUser()`.
- Replace token retrieval (`user.getToken()`) with `(await fetchAuthSession()).tokens.accessToken.toString()`.
- Token storage: Amplify defaults to in-memory access token + automatic refresh. Use that unless you have a multi-tab requirement.
- API calls: continue to attach `Authorization: Bearer <accessToken>` per request. The frontend continues to call ONE base URL per environment via `VITE_API_URL`.

---

## Atlas network access — production-grade alternative

The Lambda is not in a VPC, so the simplest path is to allow `0.0.0.0/0` in the Atlas IP allowlist and rely entirely on the database username/password (stored in Secrets Manager) for security. Acceptable for portfolio scale.

Two production hardening paths, both **deferred** (out of scope here):

1. **AWS PrivateLink to Atlas.** Put the Lambda in a VPC (which then needs a NAT Gateway or VPC endpoints for AWS service calls). ~$10/mo per PrivateLink endpoint + NAT hours. Strongly recommended once you have production traffic.
2. **MongoDB `MONGODB-AWS` IAM authentication.** Passwordless — Atlas assumes an IAM role and authenticates via STS. No connection-string secret to manage. Available on M10+ tiers only, so not an option until you outgrow M0.

Both noted here for future-state; revisit when traffic justifies the spend.

---

## Architecture decisions captured upstream

The full decision log + trade-off rationale lives in the portfolio repo:

`/Users/nelsonriera/Documents/Projects/portfolio/_bmad-output/planning-artifacts/architecture-challenge-api-aws.md`
