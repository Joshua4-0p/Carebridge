# CareBridge

CareBridge (also called Health Track in parts of the backend) is an offline-first health access web app for Buea and nearby communities in Cameroon.

## Problem

When internet access is unreliable, people can have trouble finding nearby care, getting timely guidance about symptoms, and contacting a doctor without travelling. People may also need to seek care for a household member who does not have their own phone.

## Proposed solution

CareBridge brings facility discovery, symptom guidance, and remote doctor consultations into one installable web app. It is designed to keep key information available offline and sync supported actions when connectivity returns. Triage is advisory and does not diagnose or replace emergency care.

## Main features

- Find nearby health facilities and view contact details, capabilities, and maps.
- Complete RED / AMBER / GREEN symptom triage, including offline use.
- Send text or voice consultations to doctors and pay by mobile money.
- Manage household members and consult on their behalf.
- Get prescriptions and referrals through shareable lookup codes.
- Use appointments, lab requests, blood requests, emergency location sharing, and health tips.
- Support doctor, operator, and admin workflows; SMS / USSD access is also included in the backend.

## Tools and technologies

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, and a Progressive Web App service worker.
- **Offline support:** browser storage and queued sync for supported actions.
- **Backend and infrastructure:** Python, AWS Lambda, and AWS CDK.
- **Authentication:** Amazon Cognito.

## AWS services

The infrastructure uses Amazon API Gateway, Lambda, DynamoDB, S3, Cognito, KMS, Systems Manager Parameter Store, CloudWatch, SNS, CloudTrail, and AWS Budgets. EventBridge supports backend workflows. SES is used when email sending is configured.

## Run the frontend locally

Requirements: Git, Node.js with npm, Python 3.12, AWS CLI, and GNU Make for the backend deployment commands.

```bash
git clone https://github.com/Numfor13/Lambda-Girls.git
cd Lambda-Girls/Frontend
npm install
npm run dev:mock
```

Open the local URL printed by Vite. Mock mode uses the built-in mock API and demo sign-in; it does not require AWS. `npm run dev` is also available. To connect to a deployed backend, create `Frontend/.env.local` from `Frontend/.env.example` and set the API and Cognito values from the CDK deployment outputs.

## Deploy the AWS infrastructure

Use an AWS account with permissions to create the required resources. Configure credentials with `aws configure` or your organization’s AWS SSO process. The CDK stacks deploy to `us-east-1`.

From the repository root:

```bash
cd Backend
python -m pip install -r requirements.txt
make bootstrap ENV=dev
make deploy ENV=dev
make seed ENV=dev
```

`make bootstrap` prepares the AWS account for CDK. `make deploy` deploys the data stack, required parameters, and the remaining infrastructure. `make seed` loads the sample facility directory and published language data. Use `ENV=staging` or `ENV=prod` only after configuring that environment in `Backend/cdk.json` and completing the deployment prerequisites in `Backend/PENDING_BEFORE_DEPLOY.md`. AWS usage may incur charges.
