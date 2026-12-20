import * as fs from 'node:fs';
import * as path from 'node:path';
import { CfnOutput, CustomResource, Duration, RemovalPolicy, Size, Stack, StackProps, Tags } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cloudwatchActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as dlm from 'aws-cdk-lib/aws-dlm';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecrAssets from 'aws-cdk-lib/aws-ecr-assets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as route53Targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3Assets from 'aws-cdk-lib/aws-s3-assets';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as snsSubscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as cr from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

const repoRoot = path.join(__dirname, '..', '..');
const buildEnv = Object.fromEntries(
  fs
    .readFileSync(path.join(repoRoot, 'build.env'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.includes('=') && !line.startsWith('#'))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);

export interface PmStackProps extends StackProps {
  appDomainName: string;
  apiDomainName: string;
  /**
   * Where the CDN is (such as `cdn.pm.example.com`): a CloudFront distribution in front of a private bucket that holds pasted pictures.
   * Needs the hosted zone (to prove the certificate and point the name here) and the stack in us-east-1, where CloudFront takes its
   * certificates. Without it the pictures are served from the distribution's own address (`d1234.cloudfront.net`), which is what
   * every note then says, so choose a name before pasting pictures you want to keep.
   */
  cdnDomainName?: string;
  hostedZoneId?: string;
  hostedZoneName: string;
  acmeEmail: string;
  /** Receives alarm notifications; defaults to acmeEmail. The subscription must be confirmed from that inbox once. */
  alertEmail?: string;
  instanceType: string;
  githubRepository?: string;
  /**
   * New GitHub repositories put immutable ids in the OIDC subject (`repo:owner@123/name@456`) instead of the names, so a role
   * that trusts only `repo:owner/name` refuses their workflows. This is the prefix GitHub reports for the repository (Settings
   * of the repo's Actions OIDC customization, or `gh api repos/<repo>/actions/oidc/customization/sub`); both forms are trusted.
   */
  githubSubjectPrefix?: string;
}

const hostMetricsNamespace = 'Pm/Host';

export class PmStack extends Stack {
  constructor(scope: Construct, id: string, props: PmStackProps) {
    super(scope, id, props);

    const instanceType = new ec2.InstanceType(props.instanceType);
    const isArm = instanceType.architecture === ec2.InstanceArchitecture.ARM_64;
    const secretsParameterName = `/${this.stackName}/secrets`;

    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 1,
      natGateways: 0,
      subnetConfiguration: [{ name: 'Public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 }],
    });

    const hostSecurityGroup = new ec2.SecurityGroup(this, 'HostSecurityGroup', {
      vpc,
      allowAllOutbound: true,
      description: 'pm app host (Caddy on 80/443, no SSH; use SSM)',
    });
    hostSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'HTTP');
    hostSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), 'HTTPS');
    hostSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.udp(443), 'HTTP/3');

    const backupBucket = new s3.Bucket(this, 'Backups', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      lifecycleRules: [{ prefix: 'mysql/', expiration: Duration.days(30) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const zone = props.hostedZoneId
      ? route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', { hostedZoneId: props.hostedZoneId, zoneName: props.hostedZoneName })
      : undefined;

    // The CDN: a private bucket that only CloudFront reads, for what pm serves to the public by address. Today that is the pictures pasted
    // into notes and descriptions, under images/ (api/src/images.js); the API writes with a user that can only add objects there.
    // Never expired or deleted: a note may still show a picture years on.
    const cdnBucket = new s3.Bucket(this, 'Cdn', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    let cdnCertificate: acm.ICertificate | undefined;
    if (props.cdnDomainName) {
      if (this.region !== 'us-east-1') throw new Error('CDN_DOMAIN_NAME needs the stack in us-east-1: CloudFront only takes certificates from there.');
      if (!zone) throw new Error('CDN_DOMAIN_NAME needs HOSTED_ZONE_ID, to validate its certificate and point the name at CloudFront.');
      cdnCertificate = new acm.Certificate(this, 'CdnCertificate', {
        domainName: props.cdnDomainName,
        validation: acm.CertificateValidation.fromDns(zone),
      });
    }
    const cdnDistribution = new cloudfront.Distribution(this, 'CdnDistribution', {
      comment: `${this.stackName} CDN`,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(cdnBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        // What is kept here never changes at its address (the names are random), so the CDN and browsers may keep it.
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        compress: true,
      },
      ...(props.cdnDomainName && { domainNames: [props.cdnDomainName], certificate: cdnCertificate }),
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
    });
    const cdnUrl = props.cdnDomainName ? `https://${props.cdnDomainName}` : `https://${cdnDistribution.distributionDomainName}`;
    // Long-lived keys, as for SES: the host makes one once (host/deploy.sh) and gives it to the API, which runs in a container that
    // cannot reach the host's own role. The user can add objects under images/ and nothing else.
    const cdnUser = new iam.User(this, 'CdnUser');
    cdnBucket.grantPut(cdnUser, 'images/*');
    if (zone && props.cdnDomainName) {
      const target = route53.RecordTarget.fromAlias(new route53Targets.CloudFrontTarget(cdnDistribution));
      new route53.ARecord(this, 'CdnRecord', { zone, recordName: props.cdnDomainName, target });
      new route53.AaaaRecord(this, 'CdnRecordIpv6', { zone, recordName: props.cdnDomainName, target });
    }

    const platform = isArm ? ecrAssets.Platform.LINUX_ARM64 : ecrAssets.Platform.LINUX_AMD64;
    // GitHub Actions only: a local Docker without the containerd image store can't export gha caches. Cache options don't affect asset hashes.
    const ciCache = process.env.GITHUB_ACTIONS === 'true';
    const image = (target: string) =>
      new ecrAssets.DockerImageAsset(this, `${target}Image`, {
        directory: repoRoot,
        file: 'Dockerfile',
        target,
        platform,
        buildArgs: {
          NODE_VERSION_MAJOR: process.env.NODE_VERSION_MAJOR ?? buildEnv.NODE_VERSION_MAJOR,
          TZ: buildEnv.TZ,
          BUILD_ENV: 'prod',
          APP_VERSION: process.env.APP_VERSION || 'dev',
        },
        ...(ciCache && {
          cacheFrom: [{ type: 'gha', params: { scope: target } }],
          cacheTo: { type: 'gha', params: { scope: target, mode: 'max' } },
        }),
      });
    const apiImage = image('api-production');
    const webImage = image('web-production');
    // Every deploy pushes new images to the bootstrap repository and CDK never removes old ones, so cap it. The repository
    // is shared by every stack in the account and region (Biz too), so the policy keeps a generous number of the newest
    // images: an image a stack still runs but has not rebuilt for a while must survive, and CDK re-pushes a missing one on
    // the next deploy anyway. Deleting the stack leaves the policy in place, since the repository is not ours to reset.
    const assetsRepository = apiImage.repository;
    new cr.AwsCustomResource(this, 'AssetsRepositoryLifecycle', {
      onUpdate: {
        service: 'ECR',
        action: 'putLifecyclePolicy',
        parameters: {
          repositoryName: assetsRepository.repositoryName,
          lifecyclePolicyText: JSON.stringify({
            rules: [
              {
                rulePriority: 1,
                description: 'Keep the newest 60 images',
                selection: { tagStatus: 'any', countType: 'imageCountMoreThan', countNumber: 60 },
                action: { type: 'expire' },
              },
            ],
          }),
        },
        physicalResourceId: cr.PhysicalResourceId.of(`${assetsRepository.repositoryName}-lifecycle`),
      },
      policy: cr.AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({ actions: ['ecr:PutLifecyclePolicy'], resources: [assetsRepository.repositoryArn] }),
      ]),
      installLatestAwsSdk: false,
    });

    const hostBundle = new s3Assets.Asset(this, 'HostBundle', { path: path.join(__dirname, '..', 'host') });

    const logGroup = new logs.LogGroup(this, 'Logs', {
      logGroupName: `/${this.stackName}/containers`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // SES SMTP needs long-lived IAM keys; the host creates the key and derives the SMTP password itself.
    const sesSmtpUser = new iam.User(this, 'SesSmtpUser');
    sesSmtpUser.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ses:SendRawEmail'],
        resources: [`arn:${this.partition}:ses:${this.region}:${this.account}:identity/*`],
        conditions: { StringLike: { 'ses:FromAddress': `*@${props.hostedZoneName}` } },
      }),
    );

    // MySQL's data lives on its own volume, so it has its own snapshots and can outlive the root volume. The host
    // formats, mounts and migrates onto it (see host/deploy.sh); the volume is retained if the stack is deleted.
    const dataVolume = new ec2.Volume(this, 'DataVolume', {
      availabilityZone: vpc.availabilityZones[0],
      size: Size.gibibytes(10),
      volumeType: ec2.EbsDeviceVolumeType.GP3,
      encrypted: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    Tags.of(dataVolume).add('Backup', 'pm-data');

    const deployParameter = new ssm.StringParameter(this, 'DeployParameter', {
      parameterName: `/${this.stackName}/deploy`,
      stringValue: JSON.stringify({
        api: apiImage.imageUri,
        web: webImage.imageUri,
        hostBundle: hostBundle.s3ObjectUrl,
        mysqlVersion: buildEnv.MYSQL_VERSION,
        timezone: buildEnv.TZ,
        appDomain: props.appDomainName,
        apiDomain: props.apiDomainName,
        acmeEmail: props.acmeEmail,
        logGroup: logGroup.logGroupName,
        backupBucket: backupBucket.bucketName,
        secretsParameter: secretsParameterName,
        sesSmtpUser: sesSmtpUser.userName,
        cdnBucket: cdnBucket.bucketName,
        cdnUrl,
        cdnUser: cdnUser.userName,
        hostedZoneName: props.hostedZoneName,
        githubRepository: props.githubRepository ?? '',
        dataVolumeId: dataVolume.volumeId,
      }),
    });

    const role = new iam.Role(this, 'HostRole', {
      assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore')],
    });
    apiImage.repository.grantPull(role);
    webImage.repository.grantPull(role);
    hostBundle.grantRead(role);
    deployParameter.grantRead(role);
    backupBucket.grantReadWrite(role);
    logGroup.grantWrite(role);
    // The host creates this SecureString itself (CloudFormation cannot), encrypted with the free aws/ssm key.
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter', 'ssm:PutParameter'],
        resources: [`arn:${this.partition}:ssm:${this.region}:${this.account}:parameter${secretsParameterName}`],
      }),
    );
    role.addToPolicy(new iam.PolicyStatement({ actions: ['iam:CreateAccessKey'], resources: [sesSmtpUser.userArn, cdnUser.userArn] }));
    // The host reports disk usage and backup age (see host/report-metrics.sh) so alarms can watch them.
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['cloudwatch:PutMetricData'],
        resources: ['*'],
        conditions: { StringEquals: { 'cloudwatch:namespace': hostMetricsNamespace } },
      }),
    );

    // Kept stable on purpose: all deploy logic ships in the host bundle so user data never changes.
    const userData = ec2.UserData.forLinux();
    userData.addCommands(
      'set -euxo pipefail',
      'dnf install -y docker jq unzip',
      'systemctl enable --now docker',
      'if [ ! -f /swapfile ]; then fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && echo "/swapfile none swap sw 0 0" >> /etc/fstab; fi',
      'swapon -a',
      'mkdir -p /opt/pm',
      "cat > /opt/pm/update.sh <<'PM_UPDATE'",
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      `export AWS_REGION=${this.region} AWS_DEFAULT_REGION=${this.region}`,
      `config="$(aws ssm get-parameter --name ${deployParameter.parameterName} --query Parameter.Value --output text)"`,
      'bundle="$(mktemp -d)"',
      'aws s3 cp "$(jq -r .hostBundle <<<"$config")" "$bundle/host.zip" --only-show-errors',
      'unzip -q "$bundle/host.zip" -d "$bundle/host"',
      'chmod 700 "$bundle"/host/*.sh',
      'rm -rf /opt/pm/host && mv "$bundle/host" /opt/pm/host && rm -rf "$bundle"',
      'PM_CONFIG="$config" exec /opt/pm/host/deploy.sh',
      'PM_UPDATE',
      'chmod 700 /opt/pm/update.sh',
      '/opt/pm/update.sh',
    );

    const host = new ec2.Instance(this, 'PmHost', {
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      instanceType,
      // Resolved at launch so new AMI releases never replace the instance (the database lives on it).
      machineImage: ec2.MachineImage.resolveSsmParameterAtLaunch(
        `/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-${isArm ? 'arm64' : 'x86_64'}`,
      ),
      securityGroup: hostSecurityGroup,
      role,
      userData,
      userDataCausesReplacement: false,
      requireImdsv2: true,
      creditSpecification: ec2.CpuCredits.STANDARD,
      blockDevices: [
        {
          deviceName: '/dev/xvda',
          volume: ec2.BlockDeviceVolume.ebs(8, {
            volumeType: ec2.EbsDeviceVolumeType.GP3,
            encrypted: true,
            deleteOnTermination: false,
          }),
        },
      ],
    });

    const dataVolumeAttachment = new ec2.CfnVolumeAttachment(this, 'DataVolumeAttachment', {
      instanceId: host.instanceId,
      volumeId: dataVolume.volumeId,
      device: '/dev/sdf',
    });

    // Daily crash-consistent snapshots of the data volume, kept for a week. They complement the nightly logical
    // dumps in S3: a snapshot restores the whole database in minutes, a dump survives a MySQL-level mistake.
    const snapshotRole = new iam.Role(this, 'SnapshotRole', {
      assumedBy: new iam.ServicePrincipal('dlm.amazonaws.com'),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSDataLifecycleManagerServiceRole')],
    });
    new dlm.CfnLifecyclePolicy(this, 'DataSnapshots', {
      description: `${this.stackName} daily data volume snapshots`,
      state: 'ENABLED',
      executionRoleArn: snapshotRole.roleArn,
      policyDetails: {
        resourceTypes: ['VOLUME'],
        targetTags: [{ key: 'Backup', value: 'pm-data' }],
        schedules: [
          {
            name: 'Daily',
            createRule: { interval: 24, intervalUnit: 'HOURS', times: ['09:30'] },
            retainRule: { count: 7 },
            copyTags: true,
          },
        ],
      },
    });

    const eip = new ec2.CfnEIP(this, 'HostIp', { domain: 'vpc', instanceId: host.instanceId });

    // Rolls new images/scripts onto the running host. Ignored on first boot, when user data deploys itself.
    const deployProviderCode = lambda.Code.fromAsset(path.join(__dirname, '..', 'deploy-provider'));
    const deployOnEvent = new lambda.Function(this, 'DeployOnEvent', {
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.on_event',
      code: deployProviderCode,
      timeout: Duration.seconds(60),
    });
    deployOnEvent.addToRolePolicy(new iam.PolicyStatement({
      actions: ['ssm:SendCommand'],
      resources: [
        `arn:${this.partition}:ssm:${this.region}::document/AWS-RunShellScript`,
        `arn:${this.partition}:ec2:${this.region}:${this.account}:instance/${host.instanceId}`,
      ],
    }));

    const deployIsComplete = new lambda.Function(this, 'DeployIsComplete', {
      runtime: lambda.Runtime.PYTHON_3_13,
      handler: 'handler.is_complete',
      code: deployProviderCode,
      timeout: Duration.seconds(60),
    });
    deployIsComplete.addToRolePolicy(new iam.PolicyStatement({
      actions: ['ssm:GetCommandInvocation'],
      resources: ['*'],
    }));

    const deployProvider = new cr.Provider(this, 'DeployProvider', {
      onEventHandler: deployOnEvent,
      isCompleteHandler: deployIsComplete,
      queryInterval: Duration.seconds(5),
      totalTimeout: Duration.minutes(35),
    });
    const deployCommand = new CustomResource(this, 'DeployCommand', {
      serviceToken: deployProvider.serviceToken,
      properties: {
        instanceId: host.instanceId,
        logGroup: logGroup.logGroupName,
        deploymentVersion: [host.instanceId, apiImage.assetHash, webImage.assetHash, hostBundle.assetHash].join(':'),
      },
    });
    deployCommand.node.addDependency(deployParameter);
    // The host moves MySQL onto the data volume during a deploy, so the volume must be attached first.
    deployCommand.node.addDependency(dataVolumeAttachment);

    const alertTopic = new sns.Topic(this, 'Alerts', { displayName: `${this.stackName} alerts` });
    alertTopic.addSubscription(new snsSubscriptions.EmailSubscription(props.alertEmail ?? props.acmeEmail));
    const alarmAction = new cloudwatchActions.SnsAction(alertTopic);
    const addAlarm = (id: string, alarmProps: cloudwatch.AlarmProps) => {
      const alarm = new cloudwatch.Alarm(this, id, alarmProps);
      alarm.addAlarmAction(alarmAction);
      alarm.addOkAction(alarmAction);
      return alarm;
    };
    const fiveMinutes = Duration.minutes(5);

    addAlarm('HostStatusCheckAlarm', {
      alarmDescription: 'The pm host failed its EC2 system or instance status checks.',
      metric: new cloudwatch.Metric({
        namespace: 'AWS/EC2',
        metricName: 'StatusCheckFailed',
        dimensionsMap: { InstanceId: host.instanceId },
        statistic: 'Maximum',
        period: fiveMinutes,
      }),
      threshold: 1,
      evaluationPeriods: 2,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
    });

    addAlarm('RootDiskAlarm', {
      alarmDescription: 'The pm host root volume is more than 80% full.',
      metric: new cloudwatch.Metric({
        namespace: hostMetricsNamespace,
        metricName: 'DiskUsedPercent',
        dimensionsMap: { Mount: 'root' },
        statistic: 'Maximum',
        period: fiveMinutes,
      }),
      threshold: 80,
      evaluationPeriods: 3,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    addAlarm('DataDiskAlarm', {
      alarmDescription: 'The pm database volume is more than 80% full.',
      metric: new cloudwatch.Metric({
        namespace: hostMetricsNamespace,
        metricName: 'DiskUsedPercent',
        dimensionsMap: { Mount: 'data' },
        statistic: 'Maximum',
        period: fiveMinutes,
      }),
      threshold: 80,
      evaluationPeriods: 3,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    // The host reports the age of the last good backup every five minutes. A backup that stopped succeeding makes
    // the age grow past the threshold, and a host that stopped reporting at all leaves the data missing, which
    // counts as breaching, so one alarm covers both a failed backup and a silent host. The metric is only
    // published once a backup has succeeded, so a brand-new stack alarms until its first nightly backup.
    addAlarm('BackupStaleAlarm', {
      alarmDescription: 'No successful database backup in the last 26 hours, or the host stopped reporting.',
      metric: new cloudwatch.Metric({
        namespace: hostMetricsNamespace,
        metricName: 'BackupAgeHours',
        statistic: 'Maximum',
        period: fiveMinutes,
      }),
      threshold: 26,
      evaluationPeriods: 6,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
    });

    // Route 53 health checks publish their metrics only in us-east-1, and only make sense with real DNS.
    if (props.hostedZoneId && this.region === 'us-east-1') {
      // The API answers 200 even when its database is down (so a deploy is not held up by a blip) and says so in the body, so its check reads the body.
      for (const [checkId, domainName, resourcePath, label, searchString] of [
        ['AppHealthCheck', props.appDomainName, '/healthz', 'web app', undefined],
        ['ApiHealthCheck', props.apiDomainName, '/v1/health', 'API', '"database":"ok"'],
      ] as const) {
        const check = new route53.CfnHealthCheck(this, checkId, {
          healthCheckConfig: {
            type: searchString ? 'HTTPS_STR_MATCH' : 'HTTPS',
            searchString,
            fullyQualifiedDomainName: domainName,
            port: 443,
            resourcePath,
            requestInterval: 30,
            failureThreshold: 3,
            enableSni: true,
          },
          healthCheckTags: [{ key: 'Name', value: `${this.stackName}-${label}` }],
        });
        addAlarm(`${checkId}Alarm`, {
          alarmDescription: `The ${label} at https://${domainName}${resourcePath} is failing external health checks.`,
          metric: new cloudwatch.Metric({
            namespace: 'AWS/Route53',
            metricName: 'HealthCheckStatus',
            dimensionsMap: { HealthCheckId: check.attrHealthCheckId },
            statistic: 'Minimum',
            period: Duration.minutes(1),
          }),
          threshold: 1,
          evaluationPeriods: 3,
          comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
          treatMissingData: cloudwatch.TreatMissingData.BREACHING,
        });
      }
    }

    if (zone) {
      for (const [recordId, recordName] of [
        ['AppRecord', props.appDomainName],
        ['ApiRecord', props.apiDomainName],
      ]) {
        const record = new route53.ARecord(this, recordId, {
          zone,
          recordName,
          target: route53.RecordTarget.fromIpAddresses(eip.attrPublicIp),
          ttl: Duration.minutes(5),
        });
        // Point the name at the host only once the first deploy has put the app on it.
        record.node.addDependency(deployCommand);
      }
    }

    if (props.githubRepository) {
      const githubSubjects = [`repo:${props.githubRepository}`, ...(props.githubSubjectPrefix ? [props.githubSubjectPrefix] : [])].flatMap(
        (prefix) => ['main', 'master'].map((branch) => `${prefix}:ref:refs/heads/${branch}`),
      );
      // An account can have only one GitHub OIDC provider, and the biz stack already made it, so use that one.
      const githubOidc = iam.OpenIdConnectProvider.fromOpenIdConnectProviderArn(
        this,
        'GitHubOidc',
        `arn:${this.partition}:iam::${this.account}:oidc-provider/token.actions.githubusercontent.com`,
      );
      const githubDeployRole = new iam.Role(this, 'GitHubDeployRole', {
        roleName: `${this.stackName}-github-deploy`,
        assumedBy: new iam.WebIdentityPrincipal(githubOidc.openIdConnectProviderArn, {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
            'token.actions.githubusercontent.com:sub': githubSubjects,
          },
        }),
      });
      // cdk deploy does all its work through the bootstrap roles.
      githubDeployRole.addToPolicy(
        new iam.PolicyStatement({
          actions: ['sts:AssumeRole'],
          resources: [`arn:${this.partition}:iam::${this.account}:role/cdk-hnb659fds-*-${this.account}-${this.region}`],
        }),
      );
      new CfnOutput(this, 'GitHubDeployRoleArn', { value: githubDeployRole.roleArn });

      // Read-only: lets the scheduled "Verify backup" workflow download the newest dump and find the bucket's name.
      const githubBackupVerifyRole = new iam.Role(this, 'GitHubBackupVerifyRole', {
        roleName: `${this.stackName}-github-backup-verify`,
        assumedBy: new iam.WebIdentityPrincipal(githubOidc.openIdConnectProviderArn, {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
            'token.actions.githubusercontent.com:sub': githubSubjects,
          },
        }),
      });
      backupBucket.grantRead(githubBackupVerifyRole);
      deployParameter.grantRead(githubBackupVerifyRole);
    }

    new CfnOutput(this, 'AlertsTopicArn', { value: alertTopic.topicArn });
    new CfnOutput(this, 'DataVolumeId', { value: dataVolume.volumeId });
    new CfnOutput(this, 'InstanceId', { value: host.instanceId });
    new CfnOutput(this, 'PublicIp', { value: eip.attrPublicIp });
    new CfnOutput(this, 'AppUrl', { value: `https://${props.appDomainName}` });
    new CfnOutput(this, 'ApiUrl', { value: `https://${props.apiDomainName}` });
    new CfnOutput(this, 'BackupBucketName', { value: backupBucket.bucketName });
    new CfnOutput(this, 'CdnBucketName', { value: cdnBucket.bucketName });
    new CfnOutput(this, 'CdnUrl', { value: cdnUrl });
    new CfnOutput(this, 'SecretsParameterName', { value: secretsParameterName });
    new CfnOutput(this, 'LogGroupName', { value: logGroup.logGroupName });
  }
}
