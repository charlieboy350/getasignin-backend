import nodemailer, { type Transporter } from 'nodemailer';
import { env, isTest } from '../config/env.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

// Sent mails are kept here during tests so they can be inspected.
export const outbox: Mail[] = [];

let transporter: Transporter | undefined;

export async function sendMail(mail: Mail) {
  if (isTest) {
    outbox.push(mail);
    return;
  }

  if (!env.SMTP_URL) {
    console.log(`\n[mail] To: ${mail.to}\n[mail] Subject: ${mail.subject}\n${mail.text}\n`);
    return;
  }

  transporter ??= nodemailer.createTransport(env.SMTP_URL);
  await transporter.sendMail({ from: env.MAIL_FROM, ...mail });
}
