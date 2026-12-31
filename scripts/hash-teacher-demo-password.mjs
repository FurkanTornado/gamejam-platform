import { randomBytes } from 'node:crypto';
import { makePasswordHash } from './teacher-demo/password.mjs';

const password = randomBytes(24).toString('base64url');
const hash = await makePasswordHash(password);
process.stdout.write(`DEMO_TEACHER_PASSWORD=${password}\nDEMO_TEACHER_PASSWORD_HASH=${hash}\n`);
