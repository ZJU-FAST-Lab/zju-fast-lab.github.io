// Write only a randomly salted verifier to the D1 bootstrap SQL on stdout.
// Never pass the password in command-line arguments or store it in the repo.
import { hashPassword } from './passwords.js';

const chunks = [];
for await (const part of process.stdin) chunks.push(part);
const hash = await hashPassword(Buffer.concat(chunks).toString().replace(/\r?\n$/, ''));
console.log("INSERT INTO lab_accounts (id, login, advisor, password_hash) VALUES ('" +
  crypto.randomUUID() + "', 'lab-admin', '*', '" + hash + "');");
