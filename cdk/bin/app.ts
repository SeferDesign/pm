#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { PmStack } from '../lib/pm-stack';

const app = new cdk.App();
const context = (key: string, envKey: string): string | undefined =>
  app.node.tryGetContext(key) ?? (process.env[envKey] || undefined);
// Who and where this deployment is are not in the repository: they come from .env (`npm run cloud` loads it) or, in
// GitHub Actions, from repository variables (see docs/operations.md).
const required = (key: string, envKey: string): string => {
  const value = context(key, envKey);
  if (!value) throw new Error(`${envKey} is not set. Put it in .env (see .env.sample), or set it as a GitHub Actions variable.`);
  return value;
};

new PmStack(app, 'pm-prod', {
  stackName: 'pm-prod',
  env: {
    account: context('account', 'CDK_DEFAULT_ACCOUNT'),
    region: context('region', 'CDK_DEFAULT_REGION') ?? 'us-east-1',
  },
  tags: {
    Project: 'pm',
    Environment: 'prod',
  },
  appDomainName: required('appDomainName', 'APP_DOMAIN_NAME'),
  apiDomainName: required('apiDomainName', 'API_DOMAIN_NAME'),
  imagesDomainName: context('imagesDomainName', 'IMAGES_DOMAIN_NAME'),
  hostedZoneId: context('hostedZoneId', 'HOSTED_ZONE_ID'),
  hostedZoneName: required('hostedZoneName', 'HOSTED_ZONE_NAME'),
  acmeEmail: required('acmeEmail', 'ACME_EMAIL'),
  alertEmail: context('alertEmail', 'ALERT_EMAIL'),
  instanceType: context('instanceType', 'INSTANCE_TYPE') ?? 't4g.micro',
  githubRepository: context('githubRepository', 'GITHUB_REPOSITORY'),
  githubSubjectPrefix: context('githubSubjectPrefix', 'OIDC_SUBJECT_PREFIX'),
});
