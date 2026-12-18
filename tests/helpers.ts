import request from 'supertest';
import { expect } from 'vitest';
import { createApp } from '../src/app.js';
import { outbox } from '../src/lib/mailer.js';

export const app = createApp();
export const api = () => request(app);

export const PASSWORD = 'Str0ngPassword';

export function tokenFromLastMail(to: string) {
  const mail = [...outbox].reverse().find((m) => m.to === to);
  const token = mail?.text.match(/token=([\w-]+)/)?.[1];
  if (!token) throw new Error(`No token mail for ${to}`);
  return token;
}

export async function signupAndLogin(email = 'naeem@example.com', firstName = 'Naeem') {
  await api().post('/api/v1/auth/signup').send({ email, password: PASSWORD, firstName, lastName: 'Test' }).expect(201);
  await api().post('/api/v1/auth/verify-email').send({ token: tokenFromLastMail(email) }).expect(200);
  const res = await api().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
  expect(res.body.accessToken).toBeTypeOf('string');
  return { token: res.body.accessToken as string, refreshToken: res.body.refreshToken as string, account: res.body.account };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

export async function createProject(token: string, name = 'My Shop') {
  const res = await api().post('/api/v1/projects').set(auth(token)).send({ name, businessType: 'ecommerce' }).expect(201);
  return res.body;
}
