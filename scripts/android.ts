/**
 * Android app builds (Stage 12). The APK is a Capacitor shell that loads the
 * hosted site, so the only build input is the site's address.
 *
 *   npm run android:debug                       debug APK for the local test server
 *                                               (http://localhost:3100 via `adb reverse`)
 *   CAP_SERVER_URL=https://erp.example.lk npm run android:release
 *                                               signed release APK for production
 *   npm run android:keystore                    create the release signing key (once)
 *   npm run android:open                        open the project in Android Studio
 *
 * Release signing reads a keystore.properties file kept OUTSIDE the repository
 * (default %USERPROFILE%\.retail-distribution-android\keystore.properties, or
 * ANDROID_KEYSTORE_PROPERTIES). Nothing secret is ever written into the repo.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

type Env = Record<string, string | undefined>;
const root = path.resolve(__dirname, "..");
const androidDir = path.join(root, "android");
const DEBUG_URL = "http://localhost:3100";
const KEY_DIR = path.join(homedir(), ".retail-distribution-android");
const KEY_PROPERTIES = process.env.ANDROID_KEYSTORE_PROPERTIES || path.join(KEY_DIR, "keystore.properties");

function fail(message: string): never {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}

/** Runs a program directly (no shell, so paths with spaces and arguments are passed safely). */
function run(command: string, args: string[], options: { cwd?: string; env?: Env } = {}): void {
  const result = spawnSync(command, args, { stdio: "inherit", cwd: options.cwd ?? root, env: { ...process.env, ...options.env } });
  if (result.status !== 0) fail(`${path.basename(command)} ${args.join(" ")} failed (exit ${result.status ?? result.error?.message}).`);
}

const CAP_CLI = path.join(root, "node_modules", "@capacitor", "cli", "bin", "capacitor");
const cap = (args: string[], env: Env = {}) => run(process.execPath, [CAP_CLI, ...args], { env });

/** The site address for this build type, validated. */
export function serverUrlFor(type: "debug" | "release", value: string | undefined): string {
  if (type === "debug") {
    const url = value || DEBUG_URL;
    const host = new URL(url).hostname;
    if (url.startsWith("http://") && host !== "localhost") throw new Error("Debug builds may use plain HTTP only for localhost (the test server via adb reverse).");
    return url.replace(/\/$/, "");
  }
  if (!value) throw new Error("Set CAP_SERVER_URL to the production HTTPS address, e.g. CAP_SERVER_URL=https://erp.example.lk");
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("Release builds must load the site over HTTPS.");
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname) || url.hostname.endsWith(".local")) {
    throw new Error("Release builds must use the public production address, not a local or development server.");
  }
  if (url.pathname !== "/" || url.search || url.hash) throw new Error("Use the site's root address only (https://host).");
  return url.origin;
}

/** Gradle (AGP 9) needs Java 21: use JAVA_HOME if it is 21+, else Android Studio's bundled JDK. */
function javaHome(): string {
  const major = (home: string) => {
    const java = path.join(home, "bin", process.platform === "win32" ? "java.exe" : "java");
    if (!existsSync(java)) return 0;
    const out = spawnSync(java, ["-version"], { encoding: "utf8" });
    const match = /version "(\d+)/.exec(`${out.stderr}${out.stdout}`);
    return match ? Number(match[1]) : 0;
  };
  const candidates = [process.env.ANDROID_JAVA_HOME, process.env.JAVA_HOME, "C:\\Program Files\\Android\\Android Studio\\jbr", "/Applications/Android Studio.app/Contents/jbr/Contents/Home"].filter(Boolean) as string[];
  const found = candidates.find((home) => major(home) >= 21);
  if (!found) fail("Java 21 not found. Install Android Studio (it bundles Java 21) or set ANDROID_JAVA_HOME.");
  return found;
}

function sync(type: "debug" | "release"): string {
  let url: string;
  try {
    url = serverUrlFor(type, process.env.CAP_SERVER_URL);
  } catch (error) {
    fail((error as Error).message);
  }
  // The bundled pages (mobile/src -> mobile/www) get the address inlined for the
  // error page's "Try again" button. (With a remote server.url, Capacitor serves
  // only the error page itself from the APK, not other local files.)
  const www = path.join(root, "mobile", "www");
  mkdirSync(www, { recursive: true });
  const config = JSON.stringify({ serverUrl: url, build: type }).replace(/</g, "\\u003c");
  for (const file of ["error.html", "index.html"]) {
    const source = readFileSync(path.join(root, "mobile", "src", file), "utf8");
    if (!source.includes("/*APP_CONFIG*/ null")) fail(`mobile/src/${file} lost its /*APP_CONFIG*/ placeholder.`);
    writeFileSync(path.join(www, file), source.replace("/*APP_CONFIG*/ null", config));
  }
  console.log(`▶ Capacitor sync (${type}) → ${url}`);
  if (!existsSync(androidDir)) cap(["add", "android"], { CAP_SERVER_URL: url });
  cap(["sync", "android"], { CAP_SERVER_URL: url });
  return url;
}

function build(type: "debug" | "release"): void {
  const url = sync(type);
  const env: Env = { JAVA_HOME: javaHome() };
  if (type === "release") {
    if (!existsSync(KEY_PROPERTIES)) fail(`No signing key found at ${KEY_PROPERTIES}. Run \`npm run android:keystore\` first.`);
    env.ANDROID_KEYSTORE_PROPERTIES = KEY_PROPERTIES;
  }
  const task = type === "debug" ? "assembleDebug" : "assembleRelease";
  if (process.platform === "win32") run(process.env.ComSpec || "cmd.exe", ["/d", "/c", path.join(androidDir, "gradlew.bat"), task, "--no-daemon"], { cwd: androidDir, env });
  else run("./gradlew", [task, "--no-daemon"], { cwd: androidDir, env });
  const apk = path.join(androidDir, "app", "build", "outputs", "apk", type, type === "debug" ? "app-debug.apk" : "app-release.apk");
  if (!existsSync(apk)) fail(`Build finished but ${apk} is missing.`);
  console.log(`\n✔ ${type} APK (loads ${url}):\n  ${apk}`);
}

function keystore(): void {
  if (existsSync(KEY_PROPERTIES)) fail(`A signing key already exists (${KEY_PROPERTIES}). Never replace it: updates must be signed with the same key.`);
  mkdirSync(path.dirname(KEY_PROPERTIES), { recursive: true });
  const store = path.join(path.dirname(KEY_PROPERTIES), "retail-distribution-release.jks");
  const password = randomBytes(24).toString("base64url");
  const keytool = path.join(javaHome(), "bin", process.platform === "win32" ? "keytool.exe" : "keytool");
  run(keytool, ["-genkeypair", "-keystore", store, "-alias", "retail-distribution", "-keyalg", "RSA", "-keysize", "4096", "-validity", "10000", "-storepass", password, "-keypass", password, "-dname", "CN=Retail Distribution, O=Retail Distribution, C=LK"]);
  writeFileSync(KEY_PROPERTIES, [`storeFile=${store.replace(/\\/g, "/")}`, `storePassword=${password}`, "keyAlias=retail-distribution", `keyPassword=${password}`, ""].join("\n"), { mode: 0o600 });
  console.log(`\n✔ Release signing key created OUTSIDE the repository:\n  ${store}\n  ${KEY_PROPERTIES}\nBack up BOTH files somewhere safe (e.g. an encrypted USB drive and a password manager).\nIf they are lost, installed apps can no longer be updated.`);
}

const [command, type] = process.argv.slice(2);
if (require.main === module) {
  if (command === "sync" && (type === "debug" || type === "release")) sync(type);
  else if (command === "build" && (type === "debug" || type === "release")) build(type);
  else if (command === "keystore") keystore();
  else if (command === "open") cap(["open", "android"]);
  else fail("Usage: tsx scripts/android.ts build debug|release | sync debug|release | keystore | open");
}
