import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { env, isTest } from '../config/env.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

// Sent mails are kept here during tests so they can be inspected.
export const outbox: Mail[] = [];

let ses: SESv2Client | undefined;

// Uses Amazon SES when MAIL_TRANSPORT=ses. On EC2 the instance role supplies AWS credentials.
export async function sendMail(mail: Mail) {
  if (isTest) {
    outbox.push(mail);
    return;
  }

  if (env.MAIL_TRANSPORT === 'console') {
    console.log(`\n[mail] To: ${mail.to}\n[mail] Subject: ${mail.subject}\n${mail.text}\n`);
    return;
  }

  ses ??= new SESv2Client({ region: env.AWS_REGION });
  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: env.MAIL_FROM,
      Destination: { ToAddresses: [mail.to] },
      Content: {
        Simple: {
          Subject: { Data: mail.subject, Charset: 'UTF-8' },
          Body: { Text: { Data: mail.text, Charset: 'UTF-8' } },
        },
      },
    }),
  );
}
