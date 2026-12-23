/**
 * Controlled owner-account setup (SRS FR-AUTH-02). There is no public sign-up.
 *
 *   npm run owner:create           create the single owner account
 *   npm run owner:reset-password   set a new password for the owner
 *                                  (also signs out every device)
 *
 * Prompts interactively (password input hidden). For automation, the values
 * can come from OWNER_NAME / OWNER_EMAIL / OWNER_PASSWORD environment
 * variables instead. Nothing is ever hardcoded.
 */
import "./lib/env";

import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { createPrismaClient } from "@/lib/db/create-client";
import { hashPassword } from "@/lib/auth/password";
import { emailSchema, newPasswordSchema } from "@/lib/auth/validation";

const prisma = createPrismaClient();

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

/** Reads a line without echoing it to the terminal. */
function askHidden(question: string): Promise<string> {
  if (!stdin.isTTY) {
    throw new Error("No terminal available for a hidden password prompt. Set OWNER_PASSWORD instead.");
  }
  return new Promise((resolve, reject) => {
    stdout.write(question);
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (char === "\u0003") {
          cleanup();
          reject(new Error("Cancelled."));
          return;
        }
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else value += char;
      }
    };
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
    };
    stdin.on("data", onData);
  });
}

async function readNewPassword(): Promise<string> {
  const fromEnv = process.env.OWNER_PASSWORD;
  const password = fromEnv ?? (await askHidden("Password (min 12 characters): "));
  const checked = newPasswordSchema.safeParse(password);
  if (!checked.success) throw new Error(checked.error.issues[0].message);
  if (!fromEnv && (await askHidden("Confirm password: ")) !== password) {
    throw new Error("Passwords don't match.");
  }
  return password;
}

async function createOwner() {
  const existing = await prisma.user.count();
  if (existing > 0) {
    throw new Error(
      "An owner account already exists. Only one owner is allowed. Use `npm run owner:reset-password` to change its password.",
    );
  }

  const name = (process.env.OWNER_NAME ?? (await ask("Owner name: "))).trim();
  if (!name || name.length > 100) throw new Error("Enter a name (1-100 characters).");
  const email = emailSchema.parse(process.env.OWNER_EMAIL ?? (await ask("Owner email: ")));
  const passwordHash = await hashPassword(await readNewPassword());

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: { name, email, passwordHash, passwordChangedAt: new Date() },
      select: { id: true, email: true },
    });
    await tx.auditLog.create({
      data: {
        actorId: null,
        action: "auth.owner_create",
        entityType: "user",
        entityId: created.id,
        reason: "Initial owner setup via CLI",
      },
    });
    return created;
  });
  console.log(`Owner account created for ${user.email}. Sign in at /login.`);
}

async function resetPassword() {
  const owners = await prisma.user.findMany({ select: { id: true, email: true } });
  if (owners.length === 0) throw new Error("No owner account exists yet. Run `npm run owner:create` first.");
  const email = emailSchema.parse(process.env.OWNER_EMAIL ?? (await ask("Owner email: ")));
  const owner = owners.find((candidate) => candidate.email === email);
  if (!owner) throw new Error("No account with that email.");

  const passwordHash = await hashPassword(await readNewPassword());
  const now = new Date();
  await prisma.$transaction([
    prisma.user.update({ where: { id: owner.id }, data: { passwordHash, passwordChangedAt: now, isActive: true } }),
    prisma.session.updateMany({ where: { userId: owner.id, revokedAt: null }, data: { revokedAt: now } }),
    prisma.auditLog.create({
      data: {
        actorId: null,
        action: "auth.password_reset",
        entityType: "user",
        entityId: owner.id,
        reason: "Password reset via CLI; all sessions revoked",
      },
    }),
  ]);
  console.log(`Password updated for ${owner.email}. All devices were signed out.`);
}

const command = process.argv[2];
const run = command === "create" ? createOwner : command === "reset-password" ? resetPassword : null;

if (!run) {
  console.error("Usage: tsx scripts/owner.ts <create|reset-password>");
  process.exit(1);
}

run()
  .catch((error: unknown) => {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
