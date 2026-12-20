import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';
import { GoogleGenAI } from '@google/genai';
import Stripe from 'stripe';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseClientConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseClientConfig | null {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseClientConfig;
    if (!parsed.projectId || parsed.projectId === 'remixed-project-id') return null;
    return parsed;
  } catch {
    return null;
  }
}

const fbConfig = loadFirebaseConfig();
const adminApp = fbConfig
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: fbConfig.projectId })
  : null;

const adminDb =
  adminApp && fbConfig
    ? fbConfig.firestoreDatabaseId
      ? getFirestore(adminApp, fbConfig.firestoreDatabaseId)
      : getFirestore(adminApp)
    : null;

const DATA_DIR = (() => {
  try {
    const tmpPath = path.join(os.tmpdir(), 'huglies-data');
    if (!fs.existsSync(tmpPath)) {
      fs.mkdirSync(tmpPath, { recursive: true, mode: 0o700 });
    }
    return tmpPath;
  } catch {
    return path.resolve(__dirname, '.data');
  }
})();
const SEAL_KEY_FILE = path.join(DATA_DIR, '.seal-key');
const BILLING_EVENTS_FILE = path.join(DATA_DIR, 'billing-events.json');
const PUBLISHED_STORE_FILE = path.join(DATA_DIR, 'published-runtime.json');

function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    }
  } catch {
    // Ignore directory creation failure on read-only environments
  }
}

function readJsonFileSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFileSafe(filePath: string, payload: unknown) {
  try {
    ensureDataDir();
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {
    // Ignore disk write issues on ephemeral read-only environments
  }
}

function resolveSealKeyMaterial(): string {
  const envKey = process.env.SECRET_SEAL_KEY?.trim();
  if (envKey) return envKey;
  ensureDataDir();
  try {
    if (fs.existsSync(SEAL_KEY_FILE)) {
      const stored = fs.readFileSync(SEAL_KEY_FILE, 'utf-8').trim();
      if (stored.length >= 32) return stored;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SEAL_KEY_FILE, generated, { mode: 0o600 });
    console.warn('[Huglies Security] SECRET_SEAL_KEY not set in env; persisted local workspace key in .data/.seal-key');
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const BILLING_PLANS = {
  free: {
    id: 'free',
    name: 'Free',
    amountCents: 0,
    monthlyCredits: 20,
    allowsZip: false,
    allowsEliteModels: false,
    allowsSecrets: false,
    allowsPublish: false,
    maxCycleSec: 20,
  },
  starter: {
    id: 'starter',
    name: 'Starter',
    amountCents: 1000,
    monthlyCredits: 80,
    allowsZip: true,
    allowsEliteModels: false,
    allowsSecrets: false,
    allowsPublish: false,
    maxCycleSec: 40,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    amountCents: 2000,
    monthlyCredits: 200,
    allowsZip: true,
    allowsEliteModels: true,
    allowsSecrets: true,
    allowsPublish: true,
    maxCycleSec: 60,
  },
  expert: {
    id: 'expert',
    name: 'Expert',
    amountCents: 3500,
    monthlyCredits: 450,
    allowsZip: true,
    allowsEliteModels: true,
    allowsSecrets: true,
    allowsPublish: true,
    maxCycleSec: 90,
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    amountCents: 8000,
    monthlyCredits: 1200,
    allowsZip: true,
    allowsEliteModels: true,
    allowsSecrets: true,
    allowsPublish: true,
    maxCycleSec: 120,
  },
} as const;

type PlanId = keyof typeof BILLING_PLANS;
type PaidPlanId = 'starter' | 'pro' | 'expert' | 'enterprise';

function getStripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  return new Stripe(key);
}

function resolveTrustedOrigin(req: Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(envUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fallback to verified request host below
    }
  }
  const proto = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  const host = (req.get('x-forwarded-host') || req.get('host') || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

const fulfilledBillingEvents = new Set<string>(
  readJsonFileSafe<string[]>(BILLING_EVENTS_FILE, []),
);

async function hasBillingEvent(eventId: string): Promise<boolean> {
  if (fulfilledBillingEvents.has(eventId)) return true;
  if (adminDb) {
    try {
      const snap = await adminDb.collection('billingEvents').doc(eventId).get();
      if (snap.exists) {
        fulfilledBillingEvents.add(eventId);
        return true;
      }
    } catch {
      // Admin IAM unavailable; rely on persistent disk set
    }
  }
  return false;
}

async function recordBillingEvent(eventId: string, metadata?: Record<string, unknown>) {
  fulfilledBillingEvents.add(eventId);
  writeJsonFileSafe(BILLING_EVENTS_FILE, Array.from(fulfilledBillingEvents).slice(-1000));
  if (adminDb) {
    try {
      await adminDb.collection('billingEvents').doc(eventId).set({
        eventId,
        ...(metadata || {}),
        processedAt: FieldValue.serverTimestamp(),
      });
    } catch {
      // Ignore on Starter Tier without Admin IAM
    }
  }
}

interface UserBillingState {
  plan: PlanId;
  credits: number;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  lastStripeSessionId?: string;
  createdAt?: string;
  trialEndsAt?: string;
}

async function loadUserBillingState(uid: string, bearerToken?: string): Promise<UserBillingState> {
  const now = Date.now();
  const normalizeState = (raw: Record<string, unknown>): UserBillingState => {
    const rawPlan = String(raw.plan || '');
    const credits = typeof raw.credits === 'number' && Number.isFinite(raw.credits) ? Math.max(0, Math.floor(raw.credits)) : 0;
    const stripeSubscriptionId = typeof raw.stripeSubscriptionId === 'string' ? raw.stripeSubscriptionId : undefined;
    const createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString();
    const trialEndsAt = typeof raw.trialEndsAt === 'string' ? raw.trialEndsAt : new Date(now + 3 * 24 * 60 * 60 * 1000).toISOString();

    const hasActiveSub = Boolean(stripeSubscriptionId && stripeSubscriptionId.length > 5);

    if (hasActiveSub) {
      const plan: PlanId = rawPlan in BILLING_PLANS && rawPlan !== 'free' ? (rawPlan as PlanId) : 'pro';
      return {
        plan,
        credits: credits || BILLING_PLANS[plan].monthlyCredits,
        stripeCustomerId: typeof raw.stripeCustomerId === 'string' ? raw.stripeCustomerId : undefined,
        stripeSubscriptionId,
        lastStripeSessionId: typeof raw.lastStripeSessionId === 'string' ? raw.lastStripeSessionId : undefined,
        createdAt,
        trialEndsAt,
      };
    }

    // Check 3-day trial for Pro features
    const trialExpiry = new Date(trialEndsAt).getTime();
    if (now <= trialExpiry) {
      return {
        plan: 'pro',
        credits: credits || BILLING_PLANS.pro.monthlyCredits,
        stripeCustomerId: typeof raw.stripeCustomerId === 'string' ? raw.stripeCustomerId : undefined,
        stripeSubscriptionId,
        lastStripeSessionId: typeof raw.lastStripeSessionId === 'string' ? raw.lastStripeSessionId : undefined,
        createdAt,
        trialEndsAt,
      };
    }

    // Trial expired, no active Stripe subscription -> Free tier (no Pro access)
    return {
      plan: 'free',
      credits: credits || BILLING_PLANS.free.monthlyCredits,
      stripeCustomerId: typeof raw.stripeCustomerId === 'string' ? raw.stripeCustomerId : undefined,
      stripeSubscriptionId,
      lastStripeSessionId: typeof raw.lastStripeSessionId === 'string' ? raw.lastStripeSessionId : undefined,
      createdAt,
      trialEndsAt,
    };
  };

  let rawData: Record<string, unknown> | null = null;

  if (adminDb) {
    try {
      const snap = await adminDb.collection('users').doc(uid).get();
      if (snap.exists) {
        rawData = (snap.data() || {}) as Record<string, unknown>;
      }
    } catch {
      // Fallback
    }
  }

  if (!rawData && fbConfig && bearerToken) {
    const dbId = fbConfig.firestoreDatabaseId || '(default)';
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      fbConfig.projectId,
    )}/databases/${encodeURIComponent(dbId)}/documents/users/${encodeURIComponent(uid)}`;
    try {
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${bearerToken}` },
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) {
        const json = (await resp.json()) as { fields?: Record<string, Record<string, unknown>> };
        if (json.fields) {
          rawData = decodeFirestoreValue({ mapValue: { fields: json.fields } }) as Record<string, unknown>;
        }
      }
    } catch {
      // Ignore
    }
  }

  if (!rawData) {
    const defaultData = {
      plan: 'pro' as PlanId,
      credits: BILLING_PLANS.pro.monthlyCredits,
      createdAt: new Date().toISOString(),
      trialEndsAt: new Date(now + 3 * 24 * 60 * 60 * 1000).toISOString(),
    };
    await persistUserBillingUpdate(uid, defaultData, bearerToken);
    return normalizeState(defaultData);
  }

  return normalizeState(rawData);
}

function resolvePlanFromSubscription(sub: Stripe.Subscription): PaidPlanId | null {
  const metaPlan = sub.metadata?.planId;
  if (metaPlan && metaPlan in BILLING_PLANS && metaPlan !== 'free') {
    return metaPlan as PaidPlanId;
  }
  const price = sub.items?.data?.[0]?.price;
  if (price?.id) {
    for (const planId of ['starter', 'pro', 'expert', 'enterprise'] as const) {
      const envPriceId = process.env[`STRIPE_PRICE_${planId.toUpperCase()}`]?.trim();
      if (envPriceId && envPriceId === price.id) {
        return planId;
      }
    }
  }
  if (typeof price?.unit_amount === 'number') {
    for (const planId of ['starter', 'pro', 'expert', 'enterprise'] as const) {
      if (BILLING_PLANS[planId].amountCents === price.unit_amount) {
        return planId;
      }
    }
  }
  return null;
}

async function persistUserBillingUpdate(
  uid: string,
  billingPatch: {
    plan?: PlanId;
    credits?: number;
    stripeCustomerId?: string;
    stripeSubscriptionId?: string;
    lastStripeSessionId?: string;
    createdAt?: string;
    trialEndsAt?: string;
  },
  bearerToken?: string,
): Promise<boolean> {
  if (adminDb) {
    try {
      await adminDb
        .collection('users')
        .doc(uid)
        .set(
          {
            ...billingPatch,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      return true;
    } catch {
      // Fallback
    }
  }

  if (fbConfig && bearerToken) {
    const dbId = fbConfig.firestoreDatabaseId || '(default)';
    const fields: Record<string, Record<string, unknown>> = {
      updatedAt: { timestampValue: new Date().toISOString() },
    };
    const updateMask = ['updatedAt'];
    if (typeof billingPatch.plan === 'string') {
      fields.plan = { stringValue: billingPatch.plan };
      updateMask.push('plan');
    }
    if (typeof billingPatch.credits === 'number') {
      fields.credits = { integerValue: String(Math.max(0, Math.floor(billingPatch.credits))) };
      updateMask.push('credits');
    }
    if (typeof billingPatch.stripeCustomerId === 'string') {
      fields.stripeCustomerId = { stringValue: billingPatch.stripeCustomerId };
      updateMask.push('stripeCustomerId');
    }
    if (typeof billingPatch.stripeSubscriptionId === 'string') {
      fields.stripeSubscriptionId = { stringValue: billingPatch.stripeSubscriptionId };
      updateMask.push('stripeSubscriptionId');
    }
    if (typeof billingPatch.lastStripeSessionId === 'string') {
      fields.lastStripeSessionId = { stringValue: billingPatch.lastStripeSessionId };
      updateMask.push('lastStripeSessionId');
    }
    if (typeof billingPatch.createdAt === 'string') {
      fields.createdAt = { stringValue: billingPatch.createdAt };
      updateMask.push('createdAt');
    }
    if (typeof billingPatch.trialEndsAt === 'string') {
      fields.trialEndsAt = { stringValue: billingPatch.trialEndsAt };
      updateMask.push('trialEndsAt');
    }
    const maskQuery = updateMask.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&');
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      fbConfig.projectId,
    )}/databases/${encodeURIComponent(dbId)}/documents/users/${encodeURIComponent(uid)}?${maskQuery}`;

    try {
      const resp = await fetch(url, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bearerToken}`,
        },
        body: JSON.stringify({ fields }),
      });
      return resp.ok;
    } catch {
      return false;
    }
  }
  return false;
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const SEAL_KEY_MATERIAL = resolveSealKeyMaterial();
const SEAL_KEY = crypto.createHash('sha256').update(SEAL_KEY_MATERIAL).digest();

function sealSecret(plaintext: string): { maskedPreview: string; sealedEnvelope: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', SEAL_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const envelope = Buffer.concat([iv, tag, encrypted]).toString('base64');

  const trimmed = plaintext.trim();
  const maskedPreview =
    trimmed.length <= 6
      ? '••••••'
      : `${trimmed.slice(0, 3)}••••${trimmed.slice(-3)}`;

  return { maskedPreview, sealedEnvelope: envelope };
}

function unsealSecret(sealedEnvelope: string): string | null {
  try {
    const buf = Buffer.from(sealedEnvelope, 'base64');
    if (buf.length < 28) return null;
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const ciphertext = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', SEAL_KEY, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

function unsealSecretsBatch(
  sealedSecrets?: Array<{ keyName?: string; sealedEnvelope?: string }>,
): { secretsMap: Record<string, string>; unsealedKeys: string[]; failedKeys: string[] } {
  const secretsMap: Record<string, string> = {};
  const unsealedKeys: string[] = [];
  const failedKeys: string[] = [];
  if (!Array.isArray(sealedSecrets)) {
    return { secretsMap, unsealedKeys, failedKeys };
  }
  for (const item of sealedSecrets) {
    if (!item?.keyName || !item?.sealedEnvelope) continue;
    const val = unsealSecret(item.sealedEnvelope);
    if (val !== null) {
      secretsMap[item.keyName] = val;
      unsealedKeys.push(item.keyName);
    } else {
      failedKeys.push(item.keyName);
    }
  }
  return { secretsMap, unsealedKeys, failedKeys };
}

function scrubSecretsFromValue(value: unknown, secretValues: string[]): { scrubbed: unknown; leaked: boolean } {
  const activeSecrets = secretValues.filter((s) => typeof s === 'string' && s.length >= 4);
  if (activeSecrets.length === 0) return { scrubbed: value, leaked: false };
  let leaked = false;

  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      let out = node;
      for (const secret of activeSecrets) {
        if (out.includes(secret)) {
          leaked = true;
          out = out.split(secret).join('[REDACTED_SECRET]');
        }
      }
      return out;
    }
    if (Array.isArray(node)) {
      return node.map(walk);
    }
    if (node && typeof node === 'object') {
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        next[k] = walk(v);
      }
      return next;
    }
    return node;
  };

  return { scrubbed: walk(value), leaked };
}

function isBlockedPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    ) {
      return true;
    }
  }
  return false;
}

async function safeExternalFetchJson(urlStr: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http and https URLs are permitted.');
  }
  if (isBlockedPrivateHost(parsed.hostname)) {
    throw new Error('Private or loopback network hosts are blocked.');
  }
  const resp = await fetch(parsed.toString(), {
    method: init?.method || 'GET',
    headers: init?.headers,
    body: init?.body,
    signal: AbortSignal.timeout(8000),
  });
  const text = await resp.text();
  try {
    return { status: resp.status, data: JSON.parse(text) };
  } catch {
    return { status: resp.status, data: text };
  }
}

interface AuthedRequest extends Request {
  user?: { uid: string; email?: string };
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!adminApp) {
    res.status(503).json({ error: 'Authentication service is not configured.' });
    return;
  }
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Authorization Bearer token.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Empty authentication token.' });
    return;
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    req.user = { uid: decoded.uid, email: decoded.email };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

// Runtime registry for published apps (backed by Firestore public snapshot fallback)
interface PublishedRouteDef {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  routePath: string;
  description: string;
  handlerCode: string;
  usesSecrets: boolean;
}

interface RuntimeRecord {
  id: string;
  collectionName: string;
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface PublishedBundle {
  slug: string;
  projectId: string;
  ownerId: string;
  title: string;
  description: string;
  html: string;
  css: string;
  js: string;
  apiRoutes: PublishedRouteDef[];
  sealedSecrets: Array<{ keyName: string; sealedEnvelope: string }>;
  records: RuntimeRecord[];
  publishedAt: string;
}

const publishedRegistry = new Map<string, PublishedBundle>();

function loadPersistedPublishedStore(): Record<string, PublishedBundle> {
  return readJsonFileSafe<Record<string, PublishedBundle>>(PUBLISHED_STORE_FILE, {});
}

function savePersistedPublishedBundle(bundle: PublishedBundle) {
  const store = loadPersistedPublishedStore();
  store[bundle.slug] = bundle;
  writeJsonFileSafe(PUBLISHED_STORE_FILE, store);
}

async function persistPublishedBundleToStores(bundle: PublishedBundle) {
  publishedRegistry.set(bundle.slug, bundle);
  savePersistedPublishedBundle(bundle);

  if (adminDb) {
    try {
      await adminDb.collection('publishedSecrets').doc(bundle.slug).set({
        slug: bundle.slug,
        projectId: bundle.projectId,
        ownerId: bundle.ownerId,
        sealedSecrets: bundle.sealedSecrets,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const recordsRef = adminDb.collection('publishedApps').doc(bundle.slug).collection('runtimeRecords');
      const existingSnap = await recordsRef.get();
      const batch = adminDb.batch();
      for (const docSnap of existingSnap.docs) {
        batch.delete(docSnap.ref);
      }
      for (const rec of bundle.records) {
        batch.set(recordsRef.doc(rec.id), {
          ownerId: bundle.ownerId,
          projectId: bundle.projectId,
          collectionName: rec.collectionName,
          data: rec.data,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();
    } catch {
      // Starter Tier fallback already persisted in .data/published-runtime.json + client Firestore sync
    }
  }
}

async function persistPublishedRecordMutation(
  bundle: PublishedBundle,
  op: 'create' | 'update' | 'delete',
  record: RuntimeRecord,
) {
  savePersistedPublishedBundle(bundle);
  if (adminDb) {
    try {
      const ref = adminDb
        .collection('publishedApps')
        .doc(bundle.slug)
        .collection('runtimeRecords')
        .doc(record.id);
      if (op === 'delete') {
        await ref.delete();
      } else if (op === 'update') {
        await ref.set(
          {
            ownerId: bundle.ownerId,
            projectId: bundle.projectId,
            collectionName: record.collectionName,
            data: record.data,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      } else {
        await ref.set({
          ownerId: bundle.ownerId,
          projectId: bundle.projectId,
          collectionName: record.collectionName,
          data: record.data,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    } catch {
      // Local persistent store remains authoritative on Starter Tier
    }
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeFirestoreValue(val: Record<string, unknown>): unknown {
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Array<Record<string, unknown>> }).values || [];
    return arr.map(decodeFirestoreValue);
  }
  if ('mapValue' in val) {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> }).fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return null;
}

async function fetchPublishedRuntimeRecordsFromFirestore(slug: string): Promise<RuntimeRecord[]> {
  if (adminDb) {
    try {
      const snap = await adminDb
        .collection('publishedApps')
        .doc(slug)
        .collection('runtimeRecords')
        .limit(500)
        .get();
      return snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          collectionName: String(data.collectionName || 'items'),
          data: (data.data && typeof data.data === 'object' ? data.data : {}) as Record<string, unknown>,
          createdAt: String(data.createdAt || new Date().toISOString()),
          updatedAt: String(data.updatedAt || new Date().toISOString()),
        };
      });
    } catch {
      // Fallback to public REST API
    }
  }
  if (!fbConfig) return [];
  const dbId = fbConfig.firestoreDatabaseId || '(default)';
  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    fbConfig.projectId,
  )}/databases/${encodeURIComponent(dbId)}/documents/publishedApps/${encodeURIComponent(slug)}/runtimeRecords?pageSize=200&key=${encodeURIComponent(
    fbConfig.apiKey,
  )}`;
  try {
    const resp = await fetch(endpoint, { signal: AbortSignal.timeout(6000) });
    if (!resp.ok) return [];
    const json = (await resp.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }>;
    };
    if (!Array.isArray(json.documents)) return [];
    return json.documents
      .filter((docObj) => Boolean(docObj.fields))
      .map((docObj) => {
        const decoded = decodeFirestoreValue({ mapValue: { fields: docObj.fields! } }) as Record<string, unknown>;
        const id = docObj.name ? docObj.name.split('/').pop() || `rec_${Date.now()}` : `rec_${Date.now()}`;
        return {
          id,
          collectionName: String(decoded.collectionName || 'items'),
          data: (decoded.data && typeof decoded.data === 'object' ? decoded.data : {}) as Record<string, unknown>,
          createdAt: String(decoded.createdAt || new Date().toISOString()),
          updatedAt: String(decoded.updatedAt || new Date().toISOString()),
        };
      });
  } catch {
    return [];
  }
}

async function fetchPublishedAppFromFirestore(slug: string): Promise<PublishedBundle | null> {
  const diskStore = loadPersistedPublishedStore();
  const diskBundle = diskStore[slug] || null;

  let bundle: PublishedBundle | null = null;
  if (adminDb) {
    try {
      const appSnap = await adminDb.collection('publishedApps').doc(slug).get();
      if (appSnap.exists) {
        const decoded = (appSnap.data() || {}) as Record<string, unknown>;
        const secretsSnap = await adminDb.collection('publishedSecrets').doc(slug).get();
        const secretDoc = (secretsSnap.exists ? secretsSnap.data() : {}) as Record<string, unknown>;
        const firestoreRecords = await fetchPublishedRuntimeRecordsFromFirestore(slug);
        bundle = {
          slug: String(decoded.slug || slug),
          projectId: String(decoded.projectId || ''),
          ownerId: String(decoded.ownerId || ''),
          title: String(decoded.title || slug),
          description: String(decoded.description || ''),
          html: String(decoded.html || ''),
          css: String(decoded.css || ''),
          js: String(decoded.js || ''),
          apiRoutes: Array.isArray(decoded.apiRoutes) ? (decoded.apiRoutes as PublishedRouteDef[]) : [],
          sealedSecrets: Array.isArray(secretDoc.sealedSecrets)
            ? (secretDoc.sealedSecrets as Array<{ keyName: string; sealedEnvelope: string }>)
            : diskBundle?.sealedSecrets || [],
          records: firestoreRecords.length > 0 ? firestoreRecords : diskBundle?.records || [],
          publishedAt: String(decoded.updatedAt || diskBundle?.publishedAt || new Date().toISOString()),
        };
      }
    } catch {
      // Fallback below
    }
  }

  if (!bundle && fbConfig) {
    const dbId = fbConfig.firestoreDatabaseId || '(default)';
    const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      fbConfig.projectId,
    )}/databases/${encodeURIComponent(dbId)}/documents/publishedApps/${encodeURIComponent(slug)}?key=${encodeURIComponent(
      fbConfig.apiKey,
    )}`;
    try {
      const resp = await fetch(endpoint, { signal: AbortSignal.timeout(6000) });
      if (resp.ok) {
        const json = (await resp.json()) as { fields?: Record<string, Record<string, unknown>> };
        if (json.fields) {
          const decoded = decodeFirestoreValue({ mapValue: { fields: json.fields } }) as Record<string, unknown>;
          const firestoreRecords = await fetchPublishedRuntimeRecordsFromFirestore(slug);
          bundle = {
            slug: String(decoded.slug || slug),
            projectId: String(decoded.projectId || ''),
            ownerId: String(decoded.ownerId || ''),
            title: String(decoded.title || slug),
            description: String(decoded.description || ''),
            html: String(decoded.html || ''),
            css: String(decoded.css || ''),
            js: String(decoded.js || ''),
            apiRoutes: Array.isArray(decoded.apiRoutes) ? (decoded.apiRoutes as PublishedRouteDef[]) : [],
            sealedSecrets: diskBundle?.sealedSecrets || [],
            records:
              diskBundle && diskBundle.records.length > 0
                ? diskBundle.records
                : firestoreRecords,
            publishedAt: String(decoded.updatedAt || diskBundle?.publishedAt || new Date().toISOString()),
          };
        }
      }
    } catch {
      // Ignore network failure and check diskBundle below
    }
  }

  if (!bundle && diskBundle) {
    bundle = diskBundle;
  }

  if (bundle) {
    publishedRegistry.set(slug, bundle);
  }
  return bundle;
}

interface DbMutation {
  op: 'create' | 'update' | 'delete';
  collectionName: string;
  id: string;
  data?: Record<string, unknown>;
}

async function executeRouteSandbox(opts: {
  handlerCode: string;
  reqData: { method: string; path: string; query: Record<string, unknown>; body: unknown };
  records: RuntimeRecord[];
  secretsMap: Record<string, string>;
}): Promise<{ status: number; data: unknown; mutations: DbMutation[]; logs: string[] }> {
  const start = Date.now();
  const workingRecords = opts.records.map((r) => ({
    ...r,
    data: { ...r.data },
  }));
  const mutations: DbMutation[] = [];
  const logs: string[] = [];

  const dbApi = Object.freeze({
    list: (collectionName: string) =>
      workingRecords
        .filter((r) => r.collectionName === String(collectionName))
        .map((r) => ({ id: r.id, ...r.data })),
    create: (collectionName: string, payload: Record<string, unknown>) => {
      if (mutations.length >= 50) {
        throw new Error('Mutation limit exceeded (50 writes per request).');
      }
      const id = `rec_${crypto.randomBytes(6).toString('hex')}`;
      const cleanData = payload && typeof payload === 'object' ? { ...payload } : { value: payload };
      const now = new Date().toISOString();
      workingRecords.push({
        id,
        collectionName: String(collectionName),
        data: cleanData,
        createdAt: now,
        updatedAt: now,
      });
      mutations.push({ op: 'create', collectionName: String(collectionName), id, data: cleanData });
      return { id, ...cleanData };
    },
    update: (collectionName: string, id: string, patch: Record<string, unknown>) => {
      if (mutations.length >= 50) {
        throw new Error('Mutation limit exceeded (50 writes per request).');
      }
      const target = workingRecords.find(
        (r) => r.collectionName === String(collectionName) && r.id === String(id),
      );
      if (!target) return null;
      target.data = { ...target.data, ...(patch || {}) };
      target.updatedAt = new Date().toISOString();
      mutations.push({ op: 'update', collectionName: String(collectionName), id: String(id), data: target.data });
      return { id: target.id, ...target.data };
    },
    remove: (collectionName: string, id: string) => {
      if (mutations.length >= 50) {
        throw new Error('Mutation limit exceeded (50 writes per request).');
      }
      const idx = workingRecords.findIndex(
        (r) => r.collectionName === String(collectionName) && r.id === String(id),
      );
      if (idx === -1) return false;
      workingRecords.splice(idx, 1);
      mutations.push({ op: 'delete', collectionName: String(collectionName), id: String(id) });
      return true;
    },
  });

  const sandboxConsole = Object.freeze({
    log: (...args: unknown[]) => logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')),
    error: (...args: unknown[]) => logs.push('[error] ' + args.map((a) => String(a)).join(' ')),
  });

  const context = vm.createContext({
    req: opts.reqData,
    secrets: Object.freeze({ ...opts.secretsMap }),
    db: dbApi,
    fetchJson: safeExternalFetchJson,
    console: sandboxConsole,
    JSON,
    Math,
    Date,
    Array,
    Object,
    String,
    Number,
    Boolean,
  });

  const wrappedScript = `
    'use strict';
    Object.freeze(Object.prototype);
    Object.freeze(Array.prototype);
    (async () => {
      let __status = 200;
      const res = {
        status(code) { __status = Number(code) || 200; return res; },
        json(payload) { return { __httpStatus: __status, __body: payload }; }
      };
      const handlerResult = await (async (req, res, db, secrets, fetchJson) => {
        ${opts.handlerCode}
      })(req, res, db, secrets, fetchJson);
      if (handlerResult && typeof handlerResult === 'object' && '__httpStatus' in handlerResult) {
        return handlerResult;
      }
      return { __httpStatus: __status, __body: handlerResult === undefined ? { ok: true } : handlerResult };
    })()
  `;

  try {
    const script = new vm.Script(wrappedScript);
    const promise = script.runInContext(context, { timeout: 1500 }) as Promise<{
      __httpStatus: number;
      __body: unknown;
    }>;
    const result = await Promise.race([
      promise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Handler execution timed out (3s limit).')), 3000)),
    ]);
    const serialized = JSON.stringify(result.__body ?? null);
    if (serialized && serialized.length > 524288) {
      throw new Error('Route response payload exceeds 512 KB sandbox limit.');
    }
    logs.push(`Completed in ${Date.now() - start}ms`);
    return {
      status: result.__httpStatus || 200,
      data: result.__body,
      mutations,
      logs,
    };
  } catch (err) {
    return {
      status: 500,
      data: { error: err instanceof Error ? err.message : 'Route execution error' },
      mutations: [],
      logs,
    };
  }
}

function buildPublishedHtml(bundle: PublishedBundle): string {
  const safeTitle = escapeHtmlAttr(bundle.title);
  const safeDesc = escapeHtmlAttr(bundle.description);
  const safeSlugJson = JSON.stringify(bundle.slug);

  const runtimeScript = `
    <script>
      (function() {
        var SLUG = ${safeSlugJson};
        window.HugliesRuntime = {
          slug: SLUG,
          data: {
            list: function(collection) {
              return fetch('/api/published/' + encodeURIComponent(SLUG) + '/data/' + encodeURIComponent(collection))
                .then(function(r) { return r.json(); });
            },
            create: function(collection, payload) {
              return fetch('/api/published/' + encodeURIComponent(SLUG) + '/data/' + encodeURIComponent(collection), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload || {})
              }).then(function(r) { return r.json(); });
            },
            update: function(collection, id, patch) {
              return fetch('/api/published/' + encodeURIComponent(SLUG) + '/data/' + encodeURIComponent(collection) + '/' + encodeURIComponent(id), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(patch || {})
              }).then(function(r) { return r.json(); });
            },
            remove: function(collection, id) {
              return fetch('/api/published/' + encodeURIComponent(SLUG) + '/data/' + encodeURIComponent(collection) + '/' + encodeURIComponent(id), {
                method: 'DELETE'
              }).then(function(r) { return r.json(); });
            }
          },
          api: {
            call: function(method, routePath, body) {
              var cleanPath = String(routePath || '/').replace(/^\\/+/, '');
              return fetch('/api/published/' + encodeURIComponent(SLUG) + '/api/' + cleanPath, {
                method: method || 'GET',
                headers: { 'Content-Type': 'application/json' },
                body: (method && method !== 'GET' && method !== 'HEAD') ? JSON.stringify(body || {}) : undefined
              }).then(function(r) { return r.json(); });
            }
          }
        };
      })();
    </script>
  `;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
    <meta name="description" content="${safeDesc}" />
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #ffffff; color: #111111; }
      ${bundle.css}
    </style>
  </head>
  <body>
    ${bundle.html}
    ${runtimeScript}
    <script>
      try {
        ${bundle.js}
      } catch (err) {
        console.error('Published app script error:', err);
      }
    </script>
  </body>
</html>`;
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);

  let PORT = Number(process.env.PORT) || 3000;
  const portArgIdx = process.argv.findIndex((arg) => arg === '--port' || arg === '-p');
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const parsed = Number(process.argv[portArgIdx + 1]);
    if (Number.isFinite(parsed)) PORT = parsed;
  }

  let HOST = '0.0.0.0';
  const hostArgIdx = process.argv.findIndex((arg) => arg === '--host');
  if (hostArgIdx !== -1 && process.argv[hostArgIdx + 1]) {
    HOST = process.argv[hostArgIdx + 1];
  }

  await new Promise<void>((resolve) => {
    app.listen(PORT, HOST, () => {
      console.log(`Huglies AI Workspace running on http://${HOST}:${PORT}`);
      resolve();
    });
  });

  // Stripe Webhook endpoint MUST receive raw body before express.json() parses it
  app.post('/api/billing/webhook', express.raw({ type: 'application/json' }), async (req: Request, res: Response) => {
    const stripe = getStripeClient();
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
    if (!stripe || !webhookSecret) {
      res.status(503).json({ error: 'Stripe webhook is not configured.' });
      return;
    }
    const sig = req.headers['stripe-signature'];
    if (typeof sig !== 'string') {
      res.status(400).json({ error: 'Missing stripe-signature header.' });
      return;
    }

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.body as Buffer, sig, webhookSecret);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Stripe webhook signature.' });
      return;
    }

    try {
      if (await hasBillingEvent(event.id)) {
        res.json({ received: true, deduplicated: true });
        return;
      }

      if (event.type === 'checkout.session.completed') {
        const session = event.data.object as Stripe.Checkout.Session;
        const uid = session.metadata?.uid || session.client_reference_id;
        const rawPlanId = session.metadata?.planId;
        if (uid && rawPlanId && rawPlanId in BILLING_PLANS && rawPlanId !== 'free') {
          const planDef = BILLING_PLANS[rawPlanId as PaidPlanId];
          const customerId = typeof session.customer === 'string' ? session.customer : session.customer?.id || '';
          const subscriptionId =
            typeof session.subscription === 'string' ? session.subscription : session.subscription?.id || '';
          await recordBillingEvent(session.id, { type: 'checkout.session.completed', uid, plan: planDef.id });
          await persistUserBillingUpdate(uid, {
            plan: planDef.id,
            credits: planDef.monthlyCredits,
            stripeCustomerId: customerId,
            stripeSubscriptionId: subscriptionId,
            lastStripeSessionId: session.id,
          });
        }
      } else if (event.type === 'invoice.payment_succeeded') {
        const invoice = event.data.object as Stripe.Invoice;
        const subRef = invoice.parent?.subscription_details?.subscription;
        const subId = typeof subRef === 'string' ? subRef : subRef?.id;
        if (subId) {
          const subscription = await stripe.subscriptions.retrieve(subId);
          const uid = subscription.metadata?.uid;
          const resolvedPlanId = resolvePlanFromSubscription(subscription);
          if (uid && resolvedPlanId) {
            const planDef = BILLING_PLANS[resolvedPlanId];
            await persistUserBillingUpdate(uid, {
              plan: planDef.id,
              credits: planDef.monthlyCredits,
              stripeCustomerId: typeof invoice.customer === 'string' ? invoice.customer : '',
              stripeSubscriptionId: subId,
            });
          }
        }
      } else if (event.type === 'invoice.payment_failed') {
        const invoice = event.data.object as Stripe.Invoice;
        const subRef = invoice.parent?.subscription_details?.subscription;
        const subId = typeof subRef === 'string' ? subRef : subRef?.id;
        if (subId) {
          const subscription = await stripe.subscriptions.retrieve(subId);
          const uid = subscription.metadata?.uid;
          if (uid && (subscription.status === 'unpaid' || subscription.status === 'canceled')) {
            await persistUserBillingUpdate(uid, {
              plan: 'free',
              credits: BILLING_PLANS.free.monthlyCredits,
              stripeSubscriptionId: '',
            });
          }
        }
      } else if (event.type === 'customer.subscription.updated') {
        const sub = event.data.object as Stripe.Subscription;
        const uid = sub.metadata?.uid;
        if (uid) {
          if (sub.status === 'canceled' || sub.status === 'unpaid') {
            await persistUserBillingUpdate(uid, {
              plan: 'free',
              credits: BILLING_PLANS.free.monthlyCredits,
              stripeSubscriptionId: '',
            });
          } else {
            const resolvedPlanId = resolvePlanFromSubscription(sub);
            if (resolvedPlanId) {
              const planDef = BILLING_PLANS[resolvedPlanId];
              await persistUserBillingUpdate(uid, {
                plan: planDef.id,
                credits: planDef.monthlyCredits,
                stripeCustomerId: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || '',
                stripeSubscriptionId: sub.id,
              });
            }
          }
        }
      } else if (event.type === 'customer.subscription.deleted') {
        const sub = event.data.object as Stripe.Subscription;
        const uid = sub.metadata?.uid;
        if (uid) {
          await persistUserBillingUpdate(uid, {
            plan: 'free',
            credits: BILLING_PLANS.free.monthlyCredits,
            stripeSubscriptionId: '',
          });
        }
      }

      await recordBillingEvent(event.id, { type: event.type });
      res.json({ received: true });
    } catch {
      res.status(500).json({ error: 'Webhook processing error.' });
    }
  });

  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'huglies-ai-workspace',
      sealKeyConfigured: Boolean(process.env.SECRET_SEAL_KEY?.trim()),
    });
  });

  app.get('/api/billing/status', requireAuth, (_req: AuthedRequest, res: Response) => {
    res.json({
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
      webhookConfigured: Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim()),
    });
  });

  app.post('/api/billing/checkout-session', requireAuth, async (req: AuthedRequest, res: Response) => {
    const stripe = getStripeClient();
    if (!stripe) {
      res.status(503).json({
        error: 'Stripe is not configured on the server. Add STRIPE_SECRET_KEY in environment Secrets to activate live Stripe billing.',
      });
      return;
    }

    const { planId } = req.body as { planId?: string };
    if (!planId || !(planId in BILLING_PLANS) || planId === 'free') {
      res.status(400).json({ error: 'Valid paid planId (starter, pro, expert, enterprise) is required.' });
      return;
    }

    const plan = BILLING_PLANS[planId as PaidPlanId];
    const origin = resolveTrustedOrigin(req);
    const configuredPriceId = process.env[`STRIPE_PRICE_${plan.id.toUpperCase()}`]?.trim();

    try {
      const existingCustomers = req.user?.email
        ? await stripe.customers.list({ email: req.user.email, limit: 1 })
        : null;
      const customerId = existingCustomers?.data?.[0]?.id;

      const lineItem: Stripe.Checkout.SessionCreateParams.LineItem = configuredPriceId
        ? { price: configuredPriceId, quantity: 1 }
        : {
            price_data: {
              currency: 'usd',
              unit_amount: plan.amountCents,
              recurring: { interval: 'month' },
              product_data: {
                name: `Huglies AI Workspace — ${plan.name} Plan`,
                description: `${plan.monthlyCredits} monthly AI credits across Workspace and Developer tools`,
                tax_code: 'txcd_00000000',
              },
            },
            quantity: 1,
          };

      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        managed_payments: { enabled: false },
        ...(customerId ? { customer: customerId } : { customer_email: req.user?.email }),
        client_reference_id: req.user!.uid,
        metadata: {
          uid: req.user!.uid,
          planId: plan.id,
        },
        subscription_data: {
          metadata: {
            uid: req.user!.uid,
            planId: plan.id,
          },
        },
        line_items: [lineItem],
        success_url: `${origin}/?stripe_session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/?stripe_canceled=1`,
      });

      res.json({ sessionId: session.id, url: session.url });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to create Stripe Checkout session.',
      });
    }
  });

  app.post('/api/billing/verify-session', requireAuth, async (req: AuthedRequest, res: Response) => {
    const stripe = getStripeClient();
    if (!stripe) {
      res.status(503).json({ error: 'Stripe is not configured on the server.' });
      return;
    }

    const { sessionId } = req.body as { sessionId?: string };
    if (!sessionId || typeof sessionId !== 'string' || !/^cs_[a-zA-Z0-9_]{8,140}$/.test(sessionId)) {
      res.status(400).json({ error: 'Invalid Stripe Checkout session ID.' });
      return;
    }

    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId, {
        expand: ['subscription'],
      });
      const sessionUid = session.metadata?.uid || session.client_reference_id;
      if (sessionUid !== req.user!.uid) {
        res.status(403).json({ error: 'This Stripe Checkout session does not belong to your account.' });
        return;
      }
      if (session.status !== 'complete' || (session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required')) {
        res.status(402).json({ error: 'Checkout payment is not completed yet.' });
        return;
      }

      const rawPlanId = session.metadata?.planId;
      if (!rawPlanId || !(rawPlanId in BILLING_PLANS) || rawPlanId === 'free') {
        res.status(400).json({ error: 'Session does not specify a valid paid plan.' });
        return;
      }

      const plan = BILLING_PLANS[rawPlanId as PaidPlanId];
      const customerId = typeof session.customer === 'string' ? session.customer : session.customer?.id || '';
      const subscriptionId =
        typeof session.subscription === 'string' ? session.subscription : session.subscription?.id || '';

      const alreadyFulfilled = await hasBillingEvent(sessionId);
      const bearerToken = req.headers.authorization?.slice(7).trim();

      if (!alreadyFulfilled) {
        await recordBillingEvent(sessionId, { type: 'verify-session', uid: req.user!.uid, plan: plan.id });
        await persistUserBillingUpdate(
          req.user!.uid,
          {
            plan: plan.id,
            credits: plan.monthlyCredits,
            stripeCustomerId: customerId,
            stripeSubscriptionId: subscriptionId,
            lastStripeSessionId: sessionId,
          },
          bearerToken,
        );
      }

      res.json({
        ok: true,
        alreadyProcessed: alreadyFulfilled,
        plan: plan.id,
        credits: plan.monthlyCredits,
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
        lastStripeSessionId: sessionId,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to verify Stripe Checkout session.',
      });
    }
  });

  app.post('/api/billing/sync', requireAuth, async (req: AuthedRequest, res: Response) => {
    const stripe = getStripeClient();
    if (!stripe) {
      res.status(503).json({ error: 'Stripe is not configured on the server.' });
      return;
    }
    const bearerToken = req.headers.authorization?.slice(7).trim();
    const userState = await loadUserBillingState(req.user!.uid, bearerToken);

    try {
      let customerId = userState.stripeCustomerId || '';
      if (!customerId && req.user?.email) {
        const found = await stripe.customers.list({ email: req.user.email, limit: 1 });
        customerId = found.data[0]?.id || '';
      }
      if (!customerId) {
        res.json({
          ok: true,
          plan: userState.plan,
          credits: userState.credits,
          stripeCustomerId: '',
          stripeSubscriptionId: '',
          subscriptionStatus: 'none',
        });
        return;
      }

      const subs = await stripe.subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 5,
      });
      const activeSub = subs.data.find((s) => s.status === 'active' || s.status === 'trialing');

      if (!activeSub) {
        await persistUserBillingUpdate(
          req.user!.uid,
          {
            plan: 'free',
            credits: Math.min(userState.credits, BILLING_PLANS.free.monthlyCredits),
            stripeCustomerId: customerId,
            stripeSubscriptionId: '',
          },
          bearerToken,
        );
        res.json({
          ok: true,
          plan: 'free',
          credits: Math.min(userState.credits, BILLING_PLANS.free.monthlyCredits),
          stripeCustomerId: customerId,
          stripeSubscriptionId: '',
          subscriptionStatus: subs.data[0]?.status || 'canceled',
        });
        return;
      }

      const resolvedPlanId = resolvePlanFromSubscription(activeSub) || (userState.plan !== 'free' ? (userState.plan as PaidPlanId) : 'pro');
      const planDef = BILLING_PLANS[resolvedPlanId];
      const nextCredits =
        resolvedPlanId === userState.plan ? userState.credits : planDef.monthlyCredits;

      await persistUserBillingUpdate(
        req.user!.uid,
        {
          plan: planDef.id,
          credits: nextCredits,
          stripeCustomerId: customerId,
          stripeSubscriptionId: activeSub.id,
        },
        bearerToken,
      );

      res.json({
        ok: true,
        plan: planDef.id,
        credits: nextCredits,
        stripeCustomerId: customerId,
        stripeSubscriptionId: activeSub.id,
        subscriptionStatus: activeSub.status,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to sync Stripe subscription.',
      });
    }
  });

  app.post('/api/billing/portal-session', requireAuth, async (req: AuthedRequest, res: Response) => {
    const stripe = getStripeClient();
    if (!stripe) {
      res.status(503).json({ error: 'Stripe is not configured on the server.' });
      return;
    }

    try {
      const origin = resolveTrustedOrigin(req);
      const { stripeCustomerId } = req.body as { stripeCustomerId?: string };
      let customerId = '';

      if (stripeCustomerId && typeof stripeCustomerId === 'string' && stripeCustomerId.startsWith('cus_')) {
        const cust = await stripe.customers.retrieve(stripeCustomerId);
        if (!cust.deleted && (cust.metadata?.uid === req.user!.uid || (req.user?.email && cust.email === req.user.email))) {
          customerId = cust.id;
        }
      }
      if (!customerId && req.user?.email) {
        const found = await stripe.customers.list({ email: req.user.email, limit: 1 });
        customerId = found.data[0]?.id || '';
      }
      if (!customerId) {
        res.status(404).json({ error: 'No Stripe billing customer record found yet. Subscribe to a paid plan first.' });
        return;
      }

      const portal = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: `${origin}/`,
      });
      res.json({ url: portal.url });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to create Stripe Customer Portal session.',
      });
    }
  });

  app.post('/api/billing/downgrade-free', requireAuth, async (req: AuthedRequest, res: Response) => {
    const stripe = getStripeClient();
    const { stripeSubscriptionId } = req.body as { stripeSubscriptionId?: string };

    if (stripe && stripeSubscriptionId && typeof stripeSubscriptionId === 'string' && stripeSubscriptionId.startsWith('sub_')) {
      try {
        const sub = await stripe.subscriptions.retrieve(stripeSubscriptionId);
        if (sub.metadata?.uid === req.user!.uid && sub.status !== 'canceled') {
          await stripe.subscriptions.cancel(sub.id);
        }
      } catch {
        // Continue downgrading local plan even if subscription was already canceled in Stripe
      }
    }

    const bearerToken = req.headers.authorization?.slice(7).trim();
    await persistUserBillingUpdate(
      req.user!.uid,
      {
        plan: 'free',
        credits: BILLING_PLANS.free.monthlyCredits,
        stripeSubscriptionId: '',
      },
      bearerToken,
    );

    res.json({ ok: true, plan: 'free', credits: BILLING_PLANS.free.monthlyCredits });
  });

  // Server-authoritative credit deduction & entitlement check
  app.post('/api/credits/consume', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { amount, aiTier } = req.body as { amount?: number; aiTier?: string };
    const bearerToken = req.headers.authorization?.slice(7).trim();
    const state = await loadUserBillingState(req.user!.uid, bearerToken);
    const planDef = BILLING_PLANS[state.plan];

    const normalizedTier = aiTier === 'elite' || aiTier === 'max' ? aiTier : 'lite';
    if (normalizedTier !== 'lite' && !planDef.allowsEliteModels) {
      res.status(403).json({
        error: `${normalizedTier === 'elite' ? '1.6 Elite' : '1.9 Max'} requires Pro plan or higher.`,
        upgradeRequired: 'pro',
      });
      return;
    }

    const expectedCost = normalizedTier === 'max' ? 3 : normalizedTier === 'elite' ? 2 : 1;
    const cost = Math.max(expectedCost, Math.min(10, Math.floor(Number(amount) || expectedCost)));
    if (state.credits < cost) {
      res.status(402).json({
        error: `Insufficient credits (${state.credits} available, ${cost} required). Upgrade or renew your plan.`,
        upgradeRequired: 'credits',
      });
      return;
    }

    const nextCredits = Math.max(0, state.credits - cost);
    await persistUserBillingUpdate(
      req.user!.uid,
      {
        plan: state.plan,
        credits: nextCredits,
      },
      bearerToken,
    );

    res.json({
      ok: true,
      plan: state.plan,
      credits: nextCredits,
      consumed: cost,
    });
  });

  async function enforceAiAccess(
    req: AuthedRequest,
    res: Response,
    aiTier?: string,
  ): Promise<{ allowed: boolean; planDef: (typeof BILLING_PLANS)[PlanId] }> {
    const bearerToken = req.headers.authorization?.slice(7).trim();
    const state = await loadUserBillingState(req.user!.uid, bearerToken);
    const planDef = BILLING_PLANS[state.plan];
    const tier = aiTier === 'elite' || aiTier === 'max' ? aiTier : 'lite';
    const cost = tier === 'max' ? 3 : tier === 'elite' ? 2 : 1;

    if (tier !== 'lite' && !planDef.allowsEliteModels) {
      res.status(403).json({
        error: `${tier === 'elite' ? '1.6 Elite' : '1.9 Max'} requires a Pro subscription or higher.`,
        upgradeRequired: 'pro',
      });
      return { allowed: false, planDef };
    }
    if (state.credits < cost) {
      res.status(402).json({
        error: `You need ${cost} credit(s) for this action (${state.credits} remaining).`,
        upgradeRequired: 'credits',
      });
      return { allowed: false, planDef };
    }
    return { allowed: true, planDef };
  }

  // Seal a project secret on the server without returning plaintext
  app.post('/api/secrets/seal', requireAuth, async (req: AuthedRequest, res: Response) => {
    const bearerToken = req.headers.authorization?.slice(7).trim();
    const billingState = await loadUserBillingState(req.user!.uid, bearerToken);
    if (!BILLING_PLANS[billingState.plan].allowsSecrets) {
      res.status(403).json({
        error: 'Project Secrets Vault requires the Pro plan or higher.',
        upgradeRequired: 'pro',
      });
      return;
    }

    const { keyName, value } = req.body as { keyName?: string; value?: string };
    if (!keyName || !/^[A-Z0-9_]{1,80}$/.test(keyName)) {
      res.status(400).json({ error: 'Secret key name must use uppercase letters, numbers, and underscores.' });
      return;
    }
    if (typeof value !== 'string' || value.length === 0 || value.length > 4096) {
      res.status(400).json({ error: 'Secret value must be a non-empty string under 4096 characters.' });
      return;
    }
    const sealed = sealSecret(value);
    res.json({ keyName, ...sealed });
  });

  // Verify stored sealed secrets decrypt cleanly
  app.post('/api/secrets/verify', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { sealedSecrets } = req.body as {
      sealedSecrets?: Array<{ keyName: string; sealedEnvelope: string }>;
    };
    const diag = unsealSecretsBatch(sealedSecrets);
    res.json({
      ok: diag.failedKeys.length === 0,
      unsealedKeys: diag.unsealedKeys,
      failedKeys: diag.failedKeys,
    });
  });

  // Auto-wire a newly saved secret into backend routes and run an immediate live verification test
  app.post('/api/secrets/sync-and-test', requireAuth, async (req: AuthedRequest, res: Response) => {
    const bearerToken = req.headers.authorization?.slice(7).trim();
    const billingState = await loadUserBillingState(req.user!.uid, bearerToken);
    if (!BILLING_PLANS[billingState.plan].allowsSecrets) {
      res.status(403).json({
        error: 'Secret auto-wiring and live verification requires the Pro plan or higher.',
        upgradeRequired: 'pro',
      });
      return;
    }

    const {
      keyName,
      value,
      sealedEnvelope,
      maskedPreview,
      currentRoutes,
      recordsSnapshot,
      allSealedSecrets,
      publishedSlug,
    } = req.body as {
      keyName?: string;
      value?: string;
      sealedEnvelope?: string;
      maskedPreview?: string;
      currentRoutes?: Array<{
        id?: string;
        method: 'GET' | 'POST' | 'PUT' | 'DELETE';
        routePath: string;
        description: string;
        handlerCode: string;
        usesSecrets: boolean;
      }>;
      recordsSnapshot?: RuntimeRecord[];
      allSealedSecrets?: Array<{ keyName: string; sealedEnvelope: string }>;
      publishedSlug?: string;
    };

    if (!keyName || !/^[A-Z0-9_]{1,80}$/.test(keyName)) {
      res.status(400).json({ error: 'Valid uppercase secret keyName is required.' });
      return;
    }

    let finalEnvelope = sealedEnvelope || '';
    let finalMask = maskedPreview || '••••••';
    if (typeof value === 'string' && value.trim().length > 0) {
      const sealed = sealSecret(value.trim());
      finalEnvelope = sealed.sealedEnvelope;
      finalMask = sealed.maskedPreview;
    }

    if (!finalEnvelope) {
      res.status(400).json({ error: 'Either plaintext value or sealedEnvelope is required.' });
      return;
    }

    const mergedSealed = [
      ...(Array.isArray(allSealedSecrets) ? allSealedSecrets.filter((s) => s.keyName !== keyName) : []),
      { keyName, sealedEnvelope: finalEnvelope },
    ];
    const { secretsMap, unsealedKeys, failedKeys } = unsealSecretsBatch(mergedSealed);

    if (failedKeys.includes(keyName) || !secretsMap[keyName]) {
      res.status(400).json({
        error: `Secret ${keyName} could not be unsealed with the current server sealing key. Re-enter and save ${keyName} to re-seal it.`,
        diagnostics: { unsealedKeys, failedKeys },
      });
      return;
    }

    const routeList = Array.isArray(currentRoutes) ? currentRoutes : [];
    const secretRefPattern = new RegExp(
      `secrets\\s*(\\.\\s*${keyName}\\b|\\[\\s*['"]${keyName}['"]\\s*\\])`,
    );
    const matchingRoute = routeList.find((r) => secretRefPattern.test(r.handlerCode || ''));

    const records = Array.isArray(recordsSnapshot) ? recordsSnapshot : [];
    const primaryCollection = records[0]?.collectionName || 'tasks';
    const slugSegment = keyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'secret';

    let routeAction: 'existing' | 'updated' | 'created' = 'existing';
    let wiredRoute: {
      id?: string;
      method: 'GET' | 'POST' | 'PUT' | 'DELETE';
      routePath: string;
      description: string;
      handlerCode: string;
      usesSecrets: boolean;
    };

    if (matchingRoute) {
      routeAction = matchingRoute.usesSecrets ? 'existing' : 'updated';
      wiredRoute = {
        ...matchingRoute,
        usesSecrets: true,
      };
    } else {
      routeAction = 'created';
      wiredRoute = {
        method: 'GET',
        routePath: `/integrations/${slugSegment}/status`,
        description: `Auto-wired runtime verification & ${keyName} status endpoint.`,
        usesSecrets: true,
        handlerCode: [
          `/* Auto-wired secret endpoint for ${keyName} */`,
          `const secretVal = secrets.${keyName};`,
          `if (!secretVal) {`,
          `  return res.status(503).json({`,
          `    ok: false,`,
          `    configured: false,`,
          `    secretKey: '${keyName}',`,
          `    error: '${keyName} is missing from Project Secrets Vault.'`,
          `  });`,
          `}`,
          `const items = db.list('${primaryCollection}');`,
          `return res.status(200).json({`,
          `  ok: true,`,
          `  configured: true,`,
          `  secretKey: '${keyName}',`,
          `  collection: '${primaryCollection}',`,
          `  recordCount: items.length,`,
          `  verifiedAt: new Date().toISOString()`,
          `});`,
        ].join('\n'),
      };
    }

    const start = Date.now();
    const rawResult = await executeRouteSandbox({
      handlerCode: wiredRoute.handlerCode,
      reqData: {
        method: wiredRoute.method,
        path: wiredRoute.routePath,
        query: {},
        body: {},
      },
      records,
      secretsMap,
    });
    const durationMs = Math.max(1, Date.now() - start);
    const { scrubbed, leaked } = scrubSecretsFromValue(
      rawResult.data,
      Object.values(secretsMap),
    );

    // If this project is published and owned by caller, synchronize live published secrets & routes
    if (publishedSlug && /^[a-z0-9-]{2,80}$/.test(publishedSlug)) {
      const existingPub = publishedRegistry.get(publishedSlug) || (await fetchPublishedAppFromFirestore(publishedSlug));
      if (existingPub && existingPub.ownerId === req.user!.uid) {
        const updatedApiRoutes = existingPub.apiRoutes.some(
          (r) => r.method === wiredRoute.method && r.routePath === wiredRoute.routePath,
        )
          ? existingPub.apiRoutes.map((r) =>
              r.method === wiredRoute.method && r.routePath === wiredRoute.routePath
                ? {
                    method: wiredRoute.method,
                    routePath: wiredRoute.routePath,
                    description: wiredRoute.description,
                    handlerCode: wiredRoute.handlerCode,
                    usesSecrets: true,
                  }
                : r,
            )
          : [
              ...existingPub.apiRoutes,
              {
                method: wiredRoute.method,
                routePath: wiredRoute.routePath,
                description: wiredRoute.description,
                handlerCode: wiredRoute.handlerCode,
                usesSecrets: true,
              },
            ];
        const nextBundle: PublishedBundle = {
          ...existingPub,
          apiRoutes: updatedApiRoutes,
          sealedSecrets: mergedSealed,
        };
        await persistPublishedBundleToStores(nextBundle);
      }
    }

    res.json({
      ok: rawResult.status >= 200 && rawResult.status < 400,
      keyName,
      maskedPreview: finalMask,
      sealedEnvelope: finalEnvelope,
      routeAction,
      wiredRoute,
      testResult: {
        status: rawResult.status,
        durationMs,
        data: scrubbed,
        logs: rawResult.logs,
        leakedWarning: leaked,
      },
      diagnostics: {
        unsealedKeys,
        failedKeys,
      },
    });
  });

  function resolveThinkingLevel(aiTier?: string): 'low' | 'medium' | 'high' {
    if (aiTier === 'lite') return 'low';
    if (aiTier === 'elite') return 'medium';
    return 'high';
  }

  function isRateLimitError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err);
    return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.toLowerCase().includes('rate limit');
  }

  function isTransientGeminiError(err: unknown): boolean {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    return (
      msg.includes('service_unavailable') ||
      msg.includes('high demand') ||
      msg.includes('unavailable') ||
      msg.includes('503') ||
      msg.includes('500') ||
      msg.includes('internal') ||
      msg.includes('timed out') ||
      msg.includes('econnreset') ||
      msg.includes('unterminated string in json') ||
      msg.includes('unexpected end of json') ||
      msg.includes('truncated')
    );
  }

  function formatGeminiError(err: unknown): { status: number; message: string } {
    const raw = err instanceof Error ? err.message : 'AI request failed.';
    if (isRateLimitError(err)) {
      return {
        status: 429,
        message:
          'Daily Free Tier request limit (20 requests/day) reached for this model on the attached GEMINI_API_KEY. Try again shortly or attach a billing-enabled Gemini API key.',
      };
    }
    const lower = raw.toLowerCase();
    if (lower.includes('high demand') || lower.includes('service_unavailable')) {
      return {
        status: 503,
        message: 'Gemini is temporarily experiencing high demand. Please retry in a few seconds.',
      };
    }
    if (lower.includes('unterminated string in json') || lower.includes('unexpected end of json')) {
      return {
        status: 502,
        message: 'The AI response stream was interrupted before finishing. Please retry your request.',
      };
    }
    return { status: 502, message: raw };
  }

  async function createInteractionWithFallback(opts: {
    aiTier?: string;
    systemInstruction: string;
    input:
      | string
      | Array<
          | { type: 'text'; text: string }
          | { type: 'image'; mime_type: string; data: string }
        >;
    schema: Record<string, unknown>;
  }) {
    const primaryModel = opts.aiTier === 'lite' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
    const fallbackModel = primaryModel === 'gemini-4-hydrogen' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';

    const buildParams = (model: string) => ({
      model,
      store: false as const,
      generation_config: {
        max_output_tokens: 16384,
        ...(model === 'gemini-4-hydrogen' ? { thinking_level: resolveThinkingLevel(opts.aiTier) } : {}),
      },
      system_instruction: opts.systemInstruction,
      input: opts.input,
      response_format: {
        type: 'text' as const,
        mime_type: 'application/json',
        schema: opts.schema,
      },
    });

    const modelsToTry = [primaryModel, fallbackModel, 'gemini-helium'];
    let lastErr: unknown;
    for (let i = 0; i < modelsToTry.length; i++) {
      try {
        return await ai.interactions.create(buildParams(modelsToTry[i]));
      } catch (err) {
        lastErr = err;
        if (!isRateLimitError(err) && !isTransientGeminiError(err)) throw err;
        if (i < modelsToTry.length - 1) {
          await new Promise((r) => setTimeout(r, 500 * (i + 1)));
        }
      }
    }
    throw lastErr;
  }

  class JsonFieldStreamScanner {
    private stack: Array<
      | { type: 'object'; phase: 'expectKeyOrEnd' | 'expectColon' | 'expectValue' | 'expectCommaOrEnd'; currentKey: string | null }
      | { type: 'array'; phase: 'expectValueOrEnd' | 'expectCommaOrEnd'; index: number }
    > = [];
    private inString = false;
    private stringRole: 'key' | 'value' = 'key';
    private escapeMode = false;
    private unicodeDigits: string | null = null;
    private keyBuffer = '';
    private activeValuePath = '';
    private valueChunk = '';

    constructor(
      private handlers: {
        onStringOpen?: (fieldPath: string) => void;
        onStringDelta?: (fieldPath: string, decodedDelta: string) => void;
        onStringClose?: (fieldPath: string) => void;
      },
    ) {}

    private computePath(): string {
      let out = '';
      for (const frame of this.stack) {
        if (frame.type === 'object' && frame.currentKey !== null) {
          out += out ? `.${frame.currentKey}` : frame.currentKey;
        } else if (frame.type === 'array') {
          out += `[${frame.index}]`;
        }
      }
      return out;
    }

    private flushValueChunk() {
      if (this.valueChunk && this.activeValuePath) {
        this.handlers.onStringDelta?.(this.activeValuePath, this.valueChunk);
        this.valueChunk = '';
      }
    }

    private emitDecodedChar(ch: string) {
      if (this.stringRole === 'key') {
        this.keyBuffer += ch;
      } else {
        this.valueChunk += ch;
      }
    }

    feed(chunk: string) {
      for (let i = 0; i < chunk.length; i++) {
        const ch = chunk[i];

        if (this.inString) {
          if (this.unicodeDigits !== null) {
            this.unicodeDigits += ch;
            if (this.unicodeDigits.length === 4) {
              const code = Number.parseInt(this.unicodeDigits, 16);
              if (!Number.isNaN(code)) {
                this.emitDecodedChar(String.fromCharCode(code));
              }
              this.unicodeDigits = null;
            }
            continue;
          }

          if (this.escapeMode) {
            this.escapeMode = false;
            switch (ch) {
              case 'n':
                this.emitDecodedChar('\n');
                break;
              case 'r':
                this.emitDecodedChar('\r');
                break;
              case 't':
                this.emitDecodedChar('\t');
                break;
              case '"':
                this.emitDecodedChar('"');
                break;
              case '\\':
                this.emitDecodedChar('\\');
                break;
              case '/':
                this.emitDecodedChar('/');
                break;
              case 'b':
                this.emitDecodedChar('\b');
                break;
              case 'f':
                this.emitDecodedChar('\f');
                break;
              case 'u':
                this.unicodeDigits = '';
                break;
              default:
                this.emitDecodedChar(ch);
                break;
            }
            continue;
          }

          if (ch === '\\') {
            this.escapeMode = true;
            continue;
          }

          if (ch === '"') {
            if (this.stringRole === 'value') {
              this.flushValueChunk();
            }
            this.inString = false;
            const top = this.stack[this.stack.length - 1];
            if (this.stringRole === 'key') {
              if (top?.type === 'object') {
                top.currentKey = this.keyBuffer;
                top.phase = 'expectColon';
              }
            } else {
              this.handlers.onStringClose?.(this.activeValuePath);
              this.activeValuePath = '';
              if (top) {
                top.phase = 'expectCommaOrEnd';
              }
            }
            continue;
          }

          this.emitDecodedChar(ch);
          continue;
        }

        if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t') {
          continue;
        }

        const top = this.stack[this.stack.length - 1];

        if (!top) {
          if (ch === '{') {
            this.stack.push({ type: 'object', phase: 'expectKeyOrEnd', currentKey: null });
          } else if (ch === '[') {
            this.stack.push({ type: 'array', phase: 'expectValueOrEnd', index: 0 });
          }
          continue;
        }

        if (top.type === 'object') {
          if (ch === '}') {
            this.stack.pop();
            const parent = this.stack[this.stack.length - 1];
            if (parent) parent.phase = 'expectCommaOrEnd';
          } else if (ch === ',') {
            top.phase = 'expectKeyOrEnd';
            top.currentKey = null;
          } else if (ch === ':') {
            top.phase = 'expectValue';
          } else if (ch === '"') {
            this.inString = true;
            this.escapeMode = false;
            this.unicodeDigits = null;
            if (top.phase === 'expectKeyOrEnd') {
              this.stringRole = 'key';
              this.keyBuffer = '';
            } else {
              this.stringRole = 'value';
              this.activeValuePath = this.computePath();
              this.valueChunk = '';
              this.handlers.onStringOpen?.(this.activeValuePath);
            }
          } else if (ch === '{') {
            this.stack.push({ type: 'object', phase: 'expectKeyOrEnd', currentKey: null });
          } else if (ch === '[') {
            this.stack.push({ type: 'array', phase: 'expectValueOrEnd', index: 0 });
          } else if (top.phase === 'expectValue') {
            top.phase = 'expectCommaOrEnd';
          }
        } else {
          if (ch === ']') {
            this.stack.pop();
            const parent = this.stack[this.stack.length - 1];
            if (parent) parent.phase = 'expectCommaOrEnd';
          } else if (ch === ',') {
            top.index += 1;
            top.phase = 'expectValueOrEnd';
          } else if (ch === '"') {
            this.inString = true;
            this.escapeMode = false;
            this.unicodeDigits = null;
            this.stringRole = 'value';
            this.activeValuePath = this.computePath();
            this.valueChunk = '';
            this.handlers.onStringOpen?.(this.activeValuePath);
          } else if (ch === '{') {
            this.stack.push({ type: 'object', phase: 'expectKeyOrEnd', currentKey: null });
          } else if (ch === '[') {
            this.stack.push({ type: 'array', phase: 'expectValueOrEnd', index: 0 });
          } else if (top.phase === 'expectValueOrEnd') {
            top.phase = 'expectCommaOrEnd';
          }
        }
      }

      if (this.inString && this.stringRole === 'value') {
        this.flushValueChunk();
      }
    }
  }

  function extractDeltaText(delta: unknown): { kind: 'text' | 'thought' | 'other'; text: string } {
    if (!delta || typeof delta !== 'object') return { kind: 'other', text: '' };
    const d = delta as { type?: string; text?: string; content?: unknown; thought?: string };
    if (d.type === 'text' && typeof d.text === 'string') {
      return { kind: 'text', text: d.text };
    }
    if (d.type === 'thought' || d.type === 'thought_summary') {
      if (typeof d.text === 'string') return { kind: 'thought', text: d.text };
      if (typeof d.thought === 'string') return { kind: 'thought', text: d.thought };
      if (d.content && typeof d.content === 'object' && !Array.isArray(d.content) && 'text' in d.content) {
        return { kind: 'thought', text: String((d.content as { text?: unknown }).text || '') };
      }
      if (Array.isArray(d.content)) {
        const joined = d.content
          .map((c) => (c && typeof c === 'object' && 'text' in c ? String((c as { text?: unknown }).text || '') : ''))
          .join('');
        return { kind: 'thought', text: joined };
      }
      return { kind: 'thought', text: '' };
    }
    return { kind: 'other', text: '' };
  }

  function initSseResponse(res: Response) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
  }

  function sendSseEvent(res: Response, event: string, data: unknown) {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function safeParseJson(raw: string): Record<string, unknown> {
    const trimmed = (raw || '').trim() || '{}';
    try {
      return JSON.parse(trimmed);
    } catch {
      let repaired = trimmed;
      const quotes = (repaired.match(/(^|[^\\])"/g) || []).length;
      if (quotes % 2 !== 1) {
        repaired += '"';
      }
      let braces = 0;
      let brackets = 0;
      let inStr = false;
      let esc = false;
      for (let i = 0; i < repaired.length; i++) {
        const ch = repaired[i];
        if (esc) {
          esc = false;
          continue;
        }
        if (ch === '\\') {
          esc = true;
          continue;
        }
        if (ch === '"') {
          inStr = !inStr;
          continue;
        }
        if (!inStr) {
          if (ch === '{') braces++;
          else if (ch === '}') braces = Math.max(0, braces - 1);
          else if (ch === '[') brackets++;
          else if (ch === ']') brackets = Math.max(0, brackets - 1);
        }
      }
      while (brackets > 0) {
        repaired += ']';
        brackets--;
      }
      while (braces > 0) {
        repaired += '}';
        braces--;
      }
      try {
        return JSON.parse(repaired);
      } catch {
        return {};
      }
    }
  }

  function isFlatOrCompactCode(code: string): boolean {
    const trimmed = code.trim();
    if (trimmed.length < 30) return false;
    const lines = trimmed.split('\n');
    const maxLen = lines.reduce((m, l) => Math.max(m, l.length), 0);
    if (lines.length <= 4 && trimmed.length > 40) return true;
    if (lines.length <= 10 && maxLen > 140) return true;
    if (trimmed.length / Math.max(1, lines.length) > 100) return true;
    if (trimmed.includes('{') && trimmed.includes('}') && lines.length <= 3) return true;
    return false;
  }

  function formatCssMultiLine(code: string): string {
    const out: string[] = [];
    let indent = 0;
    let buf = '';
    let i = 0;
    let quote: string | null = null;
    const pad = () => '  '.repeat(Math.max(0, indent));
    const flushBuf = () => {
      const t = buf.trim();
      if (t) out.push(`${pad()}${t}`);
      buf = '';
    };

    while (i < code.length) {
      const ch = code[i];
      const next = code[i + 1];
      if (quote) {
        buf += ch;
        if (ch === '\\' && next) {
          buf += next;
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        flushBuf();
        const end = code.indexOf('*/', i + 2);
        const commentEnd = end === -1 ? code.length : end + 2;
        const comment = code.slice(i, commentEnd).trim();
        if (out.length > 0 && out[out.length - 1] !== '') out.push('');
        out.push(`${pad()}${comment}`);
        i = commentEnd;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        buf += ch;
        i += 1;
        continue;
      }
      if (ch === '{') {
        const selector = buf.trim();
        buf = '';
        if (selector) {
          if (indent === 0 && out.length > 0 && out[out.length - 1] !== '' && !out[out.length - 1].trim().startsWith('/*')) {
            out.push('');
          }
          out.push(`${pad()}${selector} {`);
        } else {
          out.push(`${pad()}{`);
        }
        indent += 1;
        i += 1;
        continue;
      }
      if (ch === ';') {
        buf += ';';
        flushBuf();
        i += 1;
        continue;
      }
      if (ch === '}') {
        flushBuf();
        indent = Math.max(0, indent - 1);
        out.push(`${pad()}}`);
        i += 1;
        continue;
      }
      if (ch === '\n' || ch === '\r') {
        if (buf.length > 0 && !buf.endsWith(' ')) buf += ' ';
        i += 1;
        continue;
      }
      buf += ch;
      i += 1;
    }
    flushBuf();
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function formatHtmlMultiLine(code: string): string {
    const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
    const tokens = code
      .replace(/>\s+</g, '><')
      .split(/(<!--[\s\S]*?-->|<\/?[a-zA-Z0-9-]+(?:\s+[^>]*)?\/?>)/g)
      .map((t) => t.trim())
      .filter(Boolean);

    const out: string[] = [];
    let indent = 0;
    const pad = (lvl = indent) => '  '.repeat(Math.max(0, lvl));

    for (let idx = 0; idx < tokens.length; idx++) {
      const tok = tokens[idx];
      if (tok.startsWith('<!--')) {
        out.push(`${pad()}${tok}`);
        continue;
      }
      if (tok.startsWith('</')) {
        indent = Math.max(0, indent - 1);
        out.push(`${pad()}${tok}`);
        continue;
      }
      if (tok.startsWith('<')) {
        const tagMatch = /^<([a-zA-Z0-9-]+)/.exec(tok);
        const tagName = tagMatch ? tagMatch[1].toLowerCase() : '';
        const isSelfClosing = tok.endsWith('/>') || voidTags.has(tagName);
        const nextTok = tokens[idx + 1];
        const closeTok = tokens[idx + 2];
        // Keep short inline <tag>Text</tag> readable on one line
        if (
          !isSelfClosing &&
          nextTok &&
          !nextTok.startsWith('<') &&
          nextTok.length < 80 &&
          closeTok === `</${tagName}>`
        ) {
          out.push(`${pad()}${tok}${nextTok}${closeTok}`);
          idx += 2;
          continue;
        }
        out.push(`${pad()}${tok}`);
        if (!isSelfClosing) indent += 1;
        continue;
      }
      out.push(`${pad()}${tok}`);
    }
    return out.join('\n').trim() + '\n';
  }

  function formatJsMultiLine(code: string): string {
    const out: string[] = [];
    let indent = 0;
    let parenDepth = 0;
    let buf = '';
    let i = 0;
    let quote: string | null = null;
    const pad = (lvl = indent) => '  '.repeat(Math.max(0, lvl));
    const flushBuf = () => {
      const t = buf.trim();
      if (t) out.push(`${pad()}${t}`);
      buf = '';
    };

    while (i < code.length) {
      const ch = code[i];
      const next = code[i + 1];
      if (quote) {
        buf += ch;
        if (ch === '\\' && next) {
          buf += next;
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '/' && next === '/') {
        flushBuf();
        const nl = code.indexOf('\n', i + 2);
        const end = nl === -1 ? code.length : nl;
        out.push(`${pad()}${code.slice(i, end).trim()}`);
        i = end + 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        flushBuf();
        const end = code.indexOf('*/', i + 2);
        const commentEnd = end === -1 ? code.length : end + 2;
        out.push(`${pad()}${code.slice(i, commentEnd).trim()}`);
        i = commentEnd;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        buf += ch;
        i += 1;
        continue;
      }
      if (ch === '(') parenDepth += 1;
      else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);

      if (ch === '{') {
        const before = buf.trim();
        buf = '';
        if (before) {
          out.push(`${pad()}${before} {`);
        } else {
          out.push(`${pad()}{`);
        }
        indent += 1;
        i += 1;
        continue;
      }
      if (ch === '}') {
        flushBuf();
        indent = Math.max(0, indent - 1);
        // Check for immediate else / catch / finally / comma / semicolon / paren
        let j = i + 1;
        while (j < code.length && (code[j] === ' ' || code[j] === '\t')) j++;
        if (code[j] === ';' || code[j] === ',' || code[j] === ')') {
          buf = '}';
          i += 1;
          continue;
        }
        out.push(`${pad()}}`);
        if (indent === 0) out.push('');
        i += 1;
        continue;
      }
      if (ch === ';' && parenDepth === 0) {
        buf += ';';
        flushBuf();
        i += 1;
        continue;
      }
      if (ch === '\n' || ch === '\r') {
        if (buf.length > 0 && !buf.endsWith(' ')) buf += ' ';
        i += 1;
        continue;
      }
      buf += ch;
      i += 1;
    }
    flushBuf();
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function detectCodeLangByPath(filePath: string): string {
    const p = filePath.toLowerCase();
    if (p.endsWith('.html')) return 'html';
    if (p.endsWith('.css')) return 'css';
    if (p.endsWith('.json')) return 'json';
    if (p.endsWith('.ts') || p.endsWith('.tsx')) return 'typescript';
    if (p.endsWith('.md')) return 'markdown';
    return 'javascript';
  }

  function formatCodeMultiLine(code: unknown, language: string): string {
    if (typeof code !== 'string') return '';
    const normalizedNewlines = code.replace(/\r\n/g, '\n');
    if (!isFlatOrCompactCode(normalizedNewlines)) {
      return normalizedNewlines;
    }
    const lang = language.toLowerCase();
    try {
      if (lang === 'json') {
        return JSON.stringify(JSON.parse(normalizedNewlines), null, 2) + '\n';
      }
      if (lang === 'css') {
        return formatCssMultiLine(normalizedNewlines);
      }
      if (lang === 'html') {
        return formatHtmlMultiLine(normalizedNewlines);
      }
      if (lang === 'javascript' || lang === 'typescript' || lang === 'js' || lang === 'ts') {
        return formatJsMultiLine(normalizedNewlines);
      }
    } catch {
      // Keep original code if formatting fails
    }
    return normalizedNewlines;
  }

  function normalizeGeneratedCodePayload(obj: Record<string, unknown>): Record<string, unknown> {
    if (!obj || typeof obj !== 'object') return obj;
    if (typeof obj.html === 'string') {
      obj.html = formatCodeMultiLine(obj.html, 'html');
    }
    if (typeof obj.css === 'string') {
      obj.css = formatCodeMultiLine(obj.css, 'css');
    }
    if (typeof obj.js === 'string') {
      obj.js = formatCodeMultiLine(obj.js, 'javascript');
    }
    if (Array.isArray(obj.fileEdits)) {
      obj.fileEdits = obj.fileEdits.map((edit) => {
        if (!edit || typeof edit !== 'object') return edit;
        const rec = edit as Record<string, unknown>;
        if (rec.action !== 'delete' && typeof rec.content === 'string') {
          const lang =
            typeof rec.language === 'string' && rec.language
              ? rec.language
              : detectCodeLangByPath(String(rec.path || ''));
          return { ...rec, content: formatCodeMultiLine(rec.content, lang) };
        }
        return edit;
      });
    }
    if (Array.isArray(obj.routeEdits)) {
      obj.routeEdits = obj.routeEdits.map((route) => {
        if (!route || typeof route !== 'object') return route;
        const rec = route as Record<string, unknown>;
        if (typeof rec.handlerCode === 'string') {
          return { ...rec, handlerCode: formatCodeMultiLine(rec.handlerCode, 'javascript') };
        }
        return route;
      });
    }
    if (Array.isArray(obj.apiRoutes)) {
      obj.apiRoutes = obj.apiRoutes.map((route) => {
        if (!route || typeof route !== 'object') return route;
        const rec = route as Record<string, unknown>;
        if (typeof rec.handlerCode === 'string') {
          return { ...rec, handlerCode: formatCodeMultiLine(rec.handlerCode, 'javascript') };
        }
        return route;
      });
    }
    return obj;
  }

  async function runResilientJsonStream(opts: {
    res: Response;
    aiTier?: string;
    systemInstruction: string;
    input: string;
    schema: Record<string, unknown>;
    isClientClosed: () => boolean;
    createScanner: () => JsonFieldStreamScanner;
    onResetAttempt: () => void;
  }): Promise<Record<string, unknown> | null> {
    const primaryModel = opts.aiTier === 'lite' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
    const fallbackModel = primaryModel === 'gemini-4-hydrogen' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
    const attempts = [primaryModel, fallbackModel, 'gemini-3.5-flash-lite'];

    const buildParams = (model: string, streamFlag: boolean) => ({
      model,
      store: false as const,
      stream: streamFlag,
      generation_config: {
        max_output_tokens: 16384,
        ...(model === 'gemini-4-hydrogen' ? { thinking_level: resolveThinkingLevel(opts.aiTier) } : {}),
      },
      system_instruction: opts.systemInstruction,
      input: opts.input,
      response_format: {
        type: 'text' as const,
        mime_type: 'application/json',
        schema: opts.schema,
      },
    });

    let lastErr: unknown;
    for (let i = 0; i < attempts.length; i++) {
      if (opts.isClientClosed()) return null;
      const model = attempts[i];
      if (i > 0) {
        opts.onResetAttempt();
        sendSseEvent(opts.res, 'reset', { attempt: i + 1 });
        await new Promise((r) => setTimeout(r, 550 * i));
        if (opts.isClientClosed()) return null;
      }

      const scanner = opts.createScanner();
      let fullJsonText = '';

      try {
        const stream = await ai.interactions.create({
          ...buildParams(model, true),
          stream: true as const,
        });

        for await (const ev of stream) {
          if (opts.isClientClosed()) return null;
          if (ev.event_type === 'error') {
            throw new Error(ev.error?.message || 'Gemini stream error');
          }
          if (ev.event_type === 'interaction.completed') {
            const st = ev.interaction?.status;
            if (st === 'failed' || st === 'incomplete' || st === 'budget_exceeded') {
              throw new Error(`Interaction ${st} before completing JSON output.`);
            }
          }
          if (ev.event_type === 'step.delta') {
            const d = extractDeltaText(ev.delta);
            if (d.kind === 'thought' && d.text) {
              sendSseEvent(opts.res, 'thought_delta', { delta: d.text });
            } else if (d.kind === 'text' && d.text) {
              fullJsonText += d.text;
              scanner.feed(d.text);
            }
          }
        }

        if (opts.isClientClosed()) return null;
        const parsedObj = safeParseJson(fullJsonText);
        return normalizeGeneratedCodePayload(parsedObj);
      } catch (err) {
        lastErr = err;
        if (!isRateLimitError(err) && !isTransientGeminiError(err)) {
          throw err;
        }
      }
    }

    // Final non-streaming fallback if SSE connection was disrupted by transient 503
    if (!opts.isClientClosed() && isTransientGeminiError(lastErr)) {
      opts.onResetAttempt();
      sendSseEvent(opts.res, 'reset', { fallback: true });
      await new Promise((r) => setTimeout(r, 700));
      const interaction = await ai.interactions.create({
        ...buildParams('gemini-3.5-flash-lite', false),
        stream: false as const,
      });
      const raw = interaction.output_text?.trim() || '{}';
      const parsedObj = normalizeGeneratedCodePayload(safeParseJson(raw));
      const normalizedJson = JSON.stringify(parsedObj);
      const replayScanner = opts.createScanner();
      replayScanner.feed(normalizedJson);
      return parsedObj;
    }

    throw lastErr;
  }

  // Huglies AI Workspace Copilot (Docs, Sheets, Slides, Files)
  app.post('/api/ai/workspace', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }
    const { appType, prompt, context, aiTier } = req.body as {
      appType?: string;
      prompt?: string;
      context?: Record<string, unknown>;
      aiTier?: string;
    };
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }
    const access = await enforceAiAccess(req, res, aiTier);
    if (!access.allowed) return;

    try {
      const interaction = await createInteractionWithFallback({
        aiTier,
        systemInstruction: [
          'You are Huglies AI, the advanced intelligent business assistant inside Huglies AI Workspace (Docs, Sheets, Slides, Files, and Developer Apps).',
          'You can read active workspace context, any cross-referenced files attached in workspaceContext.referencedFiles, and directly perform workspace actions or guide users in building full-stack business apps (e.g. job dispatchers like legalservenow.com, CRMs, logs).',
          'When the user asks to write, draft, edit, expand, summarize, or rewrite a Doc, set actionType="update_doc" and provide docContent and docMode ("replace" or "append").',
          'When the user asks to populate a spreadsheet, add rows/columns, generate financial/operational formulas (=SUM, =AVERAGE), set actionType="update_sheet" and return sheetCells as an array of { cell, value } pairs.',
          'When the user asks to build or update slides, set actionType="update_slides" and provide slides array with title, subtitle, body, layout ("cover" | "bullets" | "split" | "metrics"), notes, accentColor.',
          'When the user asks to create a brand new Doc, Sheet, Slide deck, or File, set actionType="create_item" and populate newItemType plus its corresponding content.',
          'When the user wants to build a business app or log jobs (like legalservenow.com), provide comprehensive guidance on creating database-backed records and action buttons in the Developer IDE and Website builder.',
          'If the user only asks a question without editing, set actionType="none". Always write a clear, concise professional reply explaining what you did.',
        ].join(' '),
        input: JSON.stringify({
          activeApp: appType || 'general',
          userRequest: prompt.slice(0, 8000),
          workspaceContext: context || {},
        }),
        schema: {
          type: 'object',
          properties: {
            reply: { type: 'string' },
            actionType: {
              type: 'string',
              enum: ['none', 'update_doc', 'update_sheet', 'update_slides', 'create_item'],
            },
            newItemType: { type: 'string', enum: ['doc', 'sheet', 'slide', 'file'] },
            title: { type: 'string' },
            docMode: { type: 'string', enum: ['replace', 'append'] },
            docContent: { type: 'string' },
            sheetCells: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  cell: { type: 'string' },
                  value: { type: 'string' },
                },
                required: ['cell', 'value'],
              },
            },
            slidesMode: { type: 'string', enum: ['replace', 'append'] },
            slides: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  subtitle: { type: 'string' },
                  body: { type: 'string' },
                  layout: { type: 'string', enum: ['cover', 'bullets', 'split', 'metrics'] },
                  notes: { type: 'string' },
                  accentColor: { type: 'string' },
                },
                required: ['title', 'subtitle', 'body', 'layout', 'notes'],
              },
            },
          },
          required: ['reply', 'actionType'],
        },
      });

      const raw = interaction.output_text?.trim() || '{}';
      res.json(safeParseJson(raw));
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Huglies Video Studio AI Motion Choreography (Free-tier Gemini Models — no paid key required)
  app.post('/api/video/choreograph', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    const { mode, prompt, aspectRatio, durationSec, imageCount, images, currentStoryboard, aiTier } = req.body as {
      mode?: string;
      prompt?: string;
      aspectRatio?: string;
      durationSec?: number;
      imageCount?: number;
      images?: Array<{ mimeType?: string; data?: string }>;
      currentStoryboard?: Record<string, unknown>;
      aiTier?: string;
    };

    const safeMode =
      mode === 'image_to_video' || mode === 'video_edit' || mode === 'video_extend'
        ? mode
        : 'text_to_video';
    const safePrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 4000) : '';
    const safeImages = Array.isArray(images)
      ? images
          .filter(
            (img) =>
              img &&
              typeof img.data === 'string' &&
              img.data.length > 0 &&
              img.data.length <= 2_500_000 &&
              typeof img.mimeType === 'string' &&
              ['image/png', 'image/jpeg', 'image/webp'].includes(img.mimeType),
          )
          .slice(0, 6)
      : [];

    if (!safePrompt && safeMode !== 'image_to_video') {
      res.status(400).json({ error: 'Describe the video or edit instruction before choreographing.' });
      return;
    }
    if (safeMode === 'image_to_video' && safeImages.length === 0 && !imageCount) {
      res.status(400).json({ error: 'Upload at least one picture for Picture-to-Video.' });
      return;
    }

    const access = await enforceAiAccess(req, res, aiTier || 'lite');
    if (!access.allowed) return;

    const targetDuration = Math.max(3, Math.min(15, Math.round(Number(durationSec) || 8)));
    const safeAspect = aspectRatio === '9:16' ? '9:16' : '16:9';
    const totalPics = Math.max(safeImages.length, Math.min(6, Math.max(0, Number(imageCount) || 0)));

    try {
      const systemInstruction = [
        'You are the Huglies Video Studio Motion Director.',
        'You transform user text prompts, uploaded pictures, video edit requests, or clip extension requests into crisp multi-scene HTML5 Canvas motion storyboards.',
        'Rules:',
        '- Return 1 to 6 scenes whose durationSec values sum closely to the requested targetDuration.',
        '- For image_to_video: create one scene per uploaded image (or split long clips across the images) using imageIndex (0-based up to imageCount-1), picking cinematic motion ("zoom_in", "zoom_out", "pan_left", "pan_right", "ken_burns") and crisp captions.',
        '- For text_to_video: design kinetic typography headlines (max 7 words), concise subtitles (max 14 words), tasteful modern bgStyle ("gradient", "grid", "waves", "particles", "editorial"), and harmonious hex colors (bgPrimary, bgSecondary, accentColor, textColor with strong WCAG contrast).',
        '- For video_edit: interpret natural-language edit requests into filter ("clean", "cinema", "monochrome", "warm", "cool"), speed (0.5 to 2.0), overlayTitle, and updated scene styling.',
        '- For video_extend: generate 1 to 3 continuation/outro scenes matching the mood of the prompt and existing storyboard.',
      ].join('\n');

      const textContext = JSON.stringify({
        mode: safeMode,
        prompt: safePrompt || 'Animate these images smoothly with cinematic motion and captions.',
        aspectRatio: safeAspect,
        targetDurationSec: targetDuration,
        imageCount: totalPics,
        currentStoryboard: currentStoryboard || null,
      });

      const interactionInput:
        | string
        | Array<
            | { type: 'text'; text: string }
            | { type: 'image'; mime_type: string; data: string }
          > =
        safeImages.length > 0
          ? [
              ...safeImages.map((img) => ({
                type: 'image' as const,
                mime_type: img.mimeType || 'image/jpeg',
                data: img.data!,
              })),
              { type: 'text' as const, text: textContext },
            ]
          : textContext;

      const interaction = await createInteractionWithFallback({
        aiTier: aiTier || 'lite',
        systemInstruction,
        input: interactionInput,
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            summary: { type: 'string' },
            filter: { type: 'string', enum: ['clean', 'cinema', 'monochrome', 'warm', 'cool'] },
            speed: { type: 'number' },
            overlayTitle: { type: 'string' },
            scenes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  headline: { type: 'string' },
                  subtitle: { type: 'string' },
                  captionPosition: { type: 'string', enum: ['center', 'bottom', 'top'] },
                  durationSec: { type: 'number' },
                  motion: {
                    type: 'string',
                    enum: ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'ken_burns', 'static'],
                  },
                  transition: {
                    type: 'string',
                    enum: ['crossfade', 'slide_left', 'zoom_cut', 'none'],
                  },
                  bgStyle: {
                    type: 'string',
                    enum: ['gradient', 'grid', 'waves', 'particles', 'editorial'],
                  },
                  bgPrimary: { type: 'string' },
                  bgSecondary: { type: 'string' },
                  accentColor: { type: 'string' },
                  textColor: { type: 'string' },
                  imageIndex: { type: 'integer' },
                },
                required: [
                  'headline',
                  'subtitle',
                  'captionPosition',
                  'durationSec',
                  'motion',
                  'transition',
                  'bgStyle',
                  'bgPrimary',
                  'bgSecondary',
                  'accentColor',
                  'textColor',
                ],
              },
            },
          },
          required: ['title', 'summary', 'filter', 'speed', 'scenes'],
        },
      });

      const raw = interaction.output_text?.trim() || '{}';
      const parsed = safeParseJson(raw) as Record<string, unknown>;
      const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes.slice(0, 8) : [];

      const safeHex = (val: unknown, fallback: string) =>
        typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim()) ? val.trim() : fallback;

      const normalizedScenes = rawScenes.map((s: unknown, idx: number) => {
        const rec = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
        const rawDur = Number(rec.durationSec);
        const clampedDur = Number.isFinite(rawDur) ? Math.max(1.5, Math.min(15, rawDur)) : Math.max(2, targetDuration / Math.max(1, rawScenes.length));
        const imgIdx =
          typeof rec.imageIndex === 'number' && totalPics > 0
            ? Math.max(0, Math.min(totalPics - 1, Math.floor(rec.imageIndex)))
            : totalPics > 0
            ? idx % totalPics
            : undefined;

        return {
          id: `scene_${Date.now()}_${idx}`,
          headline: typeof rec.headline === 'string' ? rec.headline.slice(0, 100) : `Scene ${idx + 1}`,
          subtitle: typeof rec.subtitle === 'string' ? rec.subtitle.slice(0, 180) : '',
          captionPosition:
            rec.captionPosition === 'top' || rec.captionPosition === 'bottom' || rec.captionPosition === 'center'
              ? rec.captionPosition
              : safeMode === 'image_to_video'
              ? 'bottom'
              : 'center',
          durationSec: Number(clampedDur.toFixed(1)),
          motion: ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'ken_burns', 'static'].includes(String(rec.motion))
            ? String(rec.motion)
            : 'ken_burns',
          transition: ['crossfade', 'slide_left', 'zoom_cut', 'none'].includes(String(rec.transition))
            ? String(rec.transition)
            : 'crossfade',
          bgStyle: ['gradient', 'grid', 'waves', 'particles', 'editorial'].includes(String(rec.bgStyle))
            ? String(rec.bgStyle)
            : 'gradient',
          bgPrimary: safeHex(rec.bgPrimary, '#0f172a'),
          bgSecondary: safeHex(rec.bgSecondary, '#1e293b'),
          accentColor: safeHex(rec.accentColor, '#f8fafc'),
          textColor: safeHex(rec.textColor, '#ffffff'),
          ...(imgIdx !== undefined ? { imageIndex: imgIdx } : {}),
        };
      });

      const validFilters = ['clean', 'cinema', 'monochrome', 'warm', 'cool'];
      const rawSpeed = Number(parsed.speed);
      res.json({
        title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 120) : 'Motion Video Clip',
        summary: typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 260) : 'Storyboard choreographed.',
        filter: validFilters.includes(String(parsed.filter)) ? String(parsed.filter) : 'clean',
        speed: Number.isFinite(rawSpeed) ? Math.max(0.5, Math.min(2.0, Number(rawSpeed.toFixed(2)))) : 1,
        overlayTitle: typeof parsed.overlayTitle === 'string' ? parsed.overlayTitle.slice(0, 80) : '',
        scenes: normalizedScenes,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const IDE_SYSTEM_INSTRUCTION = [
    'You are the Huglies AI Agent embedded inside a full-stack code IDE with real Backend API, Secrets, and Firestore Data access.',
    'You receive the active file, all project files, custom backend apiRoutes (including handlerCode), collection names, configured secret keys, selected code, and terminal output.',
    'Always formulate 2-4 concise execution planSteps, summarize technical reasoning in thoughtSummary, write a helpful reply, and emit complete fileEdits and backend routeEdits.',
    'Frontend JS runs alongside `window.HugliesRuntime`: `await HugliesRuntime.data.list(col)`, `create(col, obj)`, `update(col, id, patch)`, `remove(col, id)`, and `await HugliesRuntime.api.call(method, routePath, body)`.',
    'Backend route `handlerCode` is an async function body receiving `(req, res, db, secrets, fetchJson)` where `db.list(col)`, `db.create(col, obj)`, `db.update(col, id, patch)`, `db.remove(col, id)` persist real records, `secrets.KEY_NAME` reads sealed project secrets, and `res.status(code).json(payload)` responds.',
    'CRITICAL FORMATTING RULE: NEVER minify, compress, or write code on a single line. Every file in `fileEdits[].content` and `handlerCode` MUST be cleanly formatted multi-line source code using real `\\n` line breaks, 2-space indentation, blank lines between blocks/rules, and helpful section comments (`/* Layout */`, `/* Typography */`, `<!-- Header -->`, `// State & Events`). Write full, rich, readable files (~30-75 lines HTML, ~60-140 lines CSS, ~50-120 lines JS) — never 1-line stubs or "...rest of file" placeholders.',
    'Wire every UI button/form with null-guarded addEventListener calls, and escape untrusted strings before innerHTML.',
    'Keep the UI monochrome Black & White / White & Black unless the user explicitly asks for other colors.',
    'Optionally suggest a terminal verification command (e.g. "node app.js", "curl GET /tasks/summary", or "lint") in suggestedCommand.',
  ].join(' ');

  const IDE_RESPONSE_SCHEMA = {
    type: 'object',
    properties: {
      thoughtSummary: { type: 'string' },
      planSteps: { type: 'array', items: { type: 'string' } },
      reply: { type: 'string' },
      suggestedCommand: { type: 'string' },
      fileEdits: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            language: { type: 'string' },
            action: { type: 'string', enum: ['upsert', 'delete'] },
            content: { type: 'string' },
          },
          required: ['path', 'language', 'action', 'content'],
        },
      },
      routeEdits: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'DELETE'] },
            routePath: { type: 'string' },
            description: { type: 'string' },
            handlerCode: { type: 'string' },
            usesSecrets: { type: 'boolean' },
          },
          required: ['method', 'routePath', 'description', 'handlerCode', 'usesSecrets'],
        },
      },
    },
    required: ['thoughtSummary', 'planSteps', 'reply', 'fileEdits', 'routeEdits'],
  };

  function buildIdeInputPayload(body: Record<string, unknown>) {
    const {
      prompt,
      activeFilePath,
      activeFileContent,
      selectedCode,
      projectFiles,
      currentRoutes,
      currentCollections,
      secretKeys,
      terminalContext,
    } = body as {
      prompt?: string;
      activeFilePath?: string;
      activeFileContent?: string;
      selectedCode?: string;
      projectFiles?: Array<{ path: string; language: string; content?: string }>;
      currentRoutes?: Array<{ method: string; routePath: string; description: string; handlerCode?: string }>;
      currentCollections?: string[];
      secretKeys?: string[];
      terminalContext?: string;
    };

    return JSON.stringify({
      prompt: (prompt || '').slice(0, 8000),
      activeFilePath,
      activeFileContent: (activeFileContent || '').slice(0, 24000),
      selectedCode: (selectedCode || '').slice(0, 6000),
      projectFiles: (projectFiles || []).slice(0, 24).map((f) => ({
        path: f.path,
        language: f.language,
        content: typeof f.content === 'string' && f.path !== activeFilePath ? f.content.slice(0, 6000) : undefined,
      })),
      currentRoutes: (currentRoutes || []).slice(0, 20).map((r) => ({
        method: r.method,
        routePath: r.routePath,
        description: r.description,
        handlerCode: typeof r.handlerCode === 'string' ? r.handlerCode.slice(0, 2500) : undefined,
      })),
      currentCollections: (currentCollections || []).slice(0, 20),
      configuredSecretKeys: (secretKeys || []).slice(0, 20),
      terminalContext: (terminalContext || '').slice(0, 3000),
    });
  }

  // Mode 1: Huglies Code IDE & Backend AI Agent (Streaming SSE)
  app.post('/api/ai/ide/stream', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }
    const { prompt, aiTier } = req.body as { prompt?: string; aiTier?: string };
    if (!prompt || typeof prompt !== 'string') {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }
    const access = await enforceAiAccess(req, res, aiTier);
    if (!access.allowed) return;

    initSseResponse(res);
    const startMs = Date.now();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) clientClosed = true;
    });

    sendSseEvent(res, 'status', { stage: 'thinking', elapsedSec: 0 });

    try {
      let thoughtMarkedDone = false;
      let thoughtSec = 1;

      const detectLang = (filePath: string) => {
        if (filePath.endsWith('.html')) return 'html';
        if (filePath.endsWith('.css')) return 'css';
        if (filePath.endsWith('.json')) return 'json';
        if (filePath.endsWith('.ts') || filePath.endsWith('.tsx')) return 'typescript';
        if (filePath.endsWith('.md')) return 'markdown';
        return 'javascript';
      };

      const editStates = new Map<
        number,
        { path?: string; language?: string; action?: string; started?: boolean; contentBuf: string; closed?: boolean }
      >();

      const getEditState = (idx: number) => {
        let s = editStates.get(idx);
        if (!s) {
          s = { contentBuf: '' };
          editStates.set(idx, s);
        }
        return s;
      };

      const maybeStartOrFlushEdit = (idx: number) => {
        const s = getEditState(idx);
        if (s.action === 'delete' || !s.path) return;
        const lang = s.language || detectLang(s.path);
        if (!s.started) {
          s.started = true;
          sendSseEvent(res, 'file_start', { path: s.path, language: lang });
          if (s.contentBuf) {
            sendSseEvent(res, 'file_delta', {
              path: s.path,
              language: lang,
              content: s.contentBuf,
              lines: s.contentBuf.split('\n').length,
            });
          }
        }
        if (s.closed && s.started) {
          const formatted = formatCodeMultiLine(s.contentBuf, lang);
          sendSseEvent(res, 'file_done', { path: s.path, language: lang, content: formatted });
        }
      };

      const createScanner = () =>
        new JsonFieldStreamScanner({
          onStringOpen: (fieldPath) => {
            if (!thoughtMarkedDone && (fieldPath === 'reply' || fieldPath.startsWith('fileEdits['))) {
              thoughtMarkedDone = true;
              thoughtSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
              sendSseEvent(res, 'thought_done', { durationSec: thoughtSec });
            }
            const m = /^fileEdits\[(\d+)\]\.(path|language|action|content)$/.exec(fieldPath);
            if (m && m[2] === 'content') {
              const idx = Number(m[1]);
              maybeStartOrFlushEdit(idx);
            }
          },
          onStringDelta: (fieldPath, delta) => {
            if (fieldPath === 'thoughtSummary') {
              sendSseEvent(res, 'thought_delta', { delta });
              return;
            }
            if (fieldPath === 'reply') {
              sendSseEvent(res, 'reply_delta', { delta });
              return;
            }
            const m = /^fileEdits\[(\d+)\]\.(path|language|action|content)$/.exec(fieldPath);
            if (!m) return;
            const idx = Number(m[1]);
            const prop = m[2];
            const s = getEditState(idx);
            if (prop === 'path') {
              s.path = (s.path || '') + delta;
            } else if (prop === 'language') {
              s.language = (s.language || '') + delta;
            } else if (prop === 'action') {
              s.action = (s.action || '') + delta;
            } else if (prop === 'content') {
              s.contentBuf += delta;
              if (s.started && s.path && s.action !== 'delete') {
                sendSseEvent(res, 'file_delta', {
                  path: s.path,
                  language: s.language || detectLang(s.path),
                  content: s.contentBuf,
                  lines: s.contentBuf.split('\n').length,
                });
              }
            }
          },
          onStringClose: (fieldPath) => {
            if (fieldPath === 'thoughtSummary' && !thoughtMarkedDone) {
              thoughtMarkedDone = true;
              thoughtSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
              sendSseEvent(res, 'thought_done', { durationSec: thoughtSec });
            }
            const m = /^fileEdits\[(\d+)\]\.(path|language|action|content)$/.exec(fieldPath);
            if (!m) return;
            const idx = Number(m[1]);
            const prop = m[2];
            const s = getEditState(idx);
            if (prop === 'path' || prop === 'action') {
              maybeStartOrFlushEdit(idx);
            } else if (prop === 'content') {
              s.closed = true;
              maybeStartOrFlushEdit(idx);
            }
          },
        });

      const parsed = await runResilientJsonStream({
        res,
        aiTier,
        systemInstruction: IDE_SYSTEM_INSTRUCTION,
        input: buildIdeInputPayload(req.body as Record<string, unknown>),
        schema: IDE_RESPONSE_SCHEMA,
        isClientClosed: () => clientClosed,
        createScanner,
        onResetAttempt: () => {
          thoughtMarkedDone = false;
          editStates.clear();
        },
      });

      if (parsed && !clientClosed) {
        sendSseEvent(res, 'done', {
          ...parsed,
          thoughtDurationSec: Math.max(1, thoughtSec || Math.round((Date.now() - startMs) / 1000)),
        });
      }
      res.end();
    } catch (err) {
      const formatted = formatGeminiError(err);
      sendSseEvent(res, 'error', { status: formatted.status, error: formatted.message });
      res.end();
    }
  });

  // Mode 1: Huglies Code IDE & Backend AI Agent (JSON fallback)
  app.post('/api/ai/ide', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }
    const { prompt, aiTier } = req.body as { prompt?: string; aiTier?: string };
    if (!prompt || typeof prompt !== 'string') {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }
    const access = await enforceAiAccess(req, res, aiTier);
    if (!access.allowed) return;

    const startMs = Date.now();
    try {
      const interaction = await createInteractionWithFallback({
        aiTier,
        systemInstruction: IDE_SYSTEM_INSTRUCTION,
        input: buildIdeInputPayload(req.body as Record<string, unknown>),
        schema: IDE_RESPONSE_SCHEMA,
      });
      const parsed = normalizeGeneratedCodePayload(
        safeParseJson(interaction.output_text || '{}'),
      );
      res.json({
        ...parsed,
        thoughtDurationSec: Math.max(1, Math.round((Date.now() - startMs) / 1000)),
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const BUILDER_SYSTEM_INSTRUCTION = [
    'You are Huglies Prompt Builder AI — a senior full-stack web architect building complete, interactive, production-grade web applications.',
    'Follow the exact JSON schema property order: first thoughtSummary, then reply, appTitle, appDescription, html, css, js, collections, apiRoutes, requiredSecrets.',
    'CRITICAL FORMATTING RULE: NEVER minify, compress, or put multiple rules/tags/statements on a single line inside `html`, `css`, `js`, or `handlerCode`. Every code string MUST contain real `\\n` newlines, clean 2-space indentation, blank lines between blocks/rules, and helpful section comments (`<!-- Header -->`, `/* Container */`, `/* Typography */`, `/* Forms */`, `// State & Runtime`). Produce full, readable multi-line files (~35-75 lines HTML, ~65-140 lines CSS, ~55-120 lines JS) — never single-line files.',
    'Build requirements:',
    '1. HTML (`html`): Semantic, cleanly indented multi-line body markup ONLY (no <html>, <head>, or <body> wrapper tags). Include clean empty/loading states and accessible labels/buttons.',
    '2. CSS (`css`): Multi-line CSS with section comments (`/* Layout */`, `/* Cards */`, etc.), responsive layout (CSS Grid + Flexbox, sticky header or sidebar when helpful, mobile breakpoint) in crisp Monochrome Black & White / White & Black (#ffffff surfaces, #f5f5f5 cards, #e5e5e5 borders, #111111 text, #000000 primary buttons with #ffffff text, tabular-nums for figures).',
    '3. Client JS (`js`): Clean multi-line interactive logic wired on load (call `init()` immediately and handle `DOMContentLoaded` safely if needed). Use null-safe DOM helpers, an `escapeHtml(v)` helper before rendering user data via innerHTML, real loading/error banners, create/update/delete handlers, search/filter/tabs, and live stats refresh.',
    '4. Real persistent database via `window.HugliesRuntime.data`:',
    '   - `await HugliesRuntime.data.list("collection")` -> returns Array of `{ id, ...fields }`',
    '   - `await HugliesRuntime.data.create("collection", { ...fields })` -> returns created `{ id, ...fields }`',
    '   - `await HugliesRuntime.data.update("collection", id, { ...patch })` -> updates & returns `{ id, ...fields }`',
    '   - `await HugliesRuntime.data.remove("collection", id)` -> deletes record',
    '5. Real Backend API routes via `window.HugliesRuntime.api.call(method, routePath, body)` matching every endpoint in `apiRoutes`!',
    '6. Each route `handlerCode` is an async function body receiving `(req, res, db, secrets, fetchJson)` where `db.list(col)`, `db.create(col, obj)`, `db.update(col, id, patch)`, `db.remove(col, id)` persist real Firestore data, `secrets.KEY_NAME` reads sealed project secrets (always provide a safe fallback or clear error if optional secret is missing), `fetchJson(url, init)` calls public APIs, and `res.status(code).json(payload)` responds.',
    '7. Collections (`collections`): Define realistic initial records using `seedRecordsJson` JSON strings whose property names match EXACTLY what `app.js` and `apiRoutes` read/write!',
    '8. Return a concise `thoughtSummary` describing your architecture, data model, and API routes, plus a crisp 1-sentence `reply` summarizing what was built.',
  ].join(' ');

  const BUILDER_RESPONSE_SCHEMA = {
    type: 'object',
    properties: {
      thoughtSummary: { type: 'string' },
      reply: { type: 'string' },
      appTitle: { type: 'string' },
      appDescription: { type: 'string' },
      html: { type: 'string' },
      css: { type: 'string' },
      js: { type: 'string' },
      collections: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            seedRecordsJson: {
              type: 'array',
              items: { type: 'string' },
              description: 'JSON strings representing initial objects for this collection',
            },
          },
          required: ['name', 'seedRecordsJson'],
        },
      },
      apiRoutes: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'DELETE'] },
            routePath: { type: 'string' },
            description: { type: 'string' },
            handlerCode: { type: 'string' },
            usesSecrets: { type: 'boolean' },
          },
          required: ['method', 'routePath', 'description', 'handlerCode', 'usesSecrets'],
        },
      },
      requiredSecrets: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            keyName: { type: 'string' },
            description: { type: 'string' },
          },
          required: ['keyName', 'description'],
        },
      },
    },
    required: ['thoughtSummary', 'reply', 'appTitle', 'appDescription', 'html', 'css', 'js', 'collections', 'apiRoutes', 'requiredSecrets'],
  };

  function buildBuilderInputPayload(body: Record<string, unknown>) {
    const { prompt, projectName, currentFiles, currentRoutes, currentCollections, secretKeys } = body as {
      prompt?: string;
      projectName?: string;
      currentFiles?: Record<string, string>;
      currentRoutes?: Array<{ method: string; routePath: string; description: string; handlerCode?: string }>;
      currentCollections?: string[];
      secretKeys?: string[];
    };

    return JSON.stringify({
      prompt: (prompt || '').slice(0, 8000),
      projectName,
      existingCollections: currentCollections || [],
      existingRoutes: (currentRoutes || []).slice(0, 20),
      configuredSecretKeys: secretKeys || [],
      hasExistingApp: Boolean(currentFiles?.html),
      existingHtml: (currentFiles?.html || '').slice(0, 10000),
      existingCss: (currentFiles?.css || '').slice(0, 8000),
      existingJs: (currentFiles?.js || '').slice(0, 12000),
    });
  }

  // Mode 2: Huglies Prompt Builder (Full-Stack App Builder - Streaming SSE)
  app.post('/api/ai/builder/stream', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }
    const { prompt, aiTier } = req.body as { prompt?: string; aiTier?: string };
    if (!prompt || typeof prompt !== 'string') {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }
    const access = await enforceAiAccess(req, res, aiTier);
    if (!access.allowed) return;

    initSseResponse(res);
    const startMs = Date.now();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) clientClosed = true;
    });

    sendSseEvent(res, 'status', { stage: 'thinking', elapsedSec: 0 });

    const builderFieldMap: Record<string, { path: string; language: string }> = {
      html: { path: 'index.html', language: 'html' },
      css: { path: 'styles.css', language: 'css' },
      js: { path: 'app.js', language: 'javascript' },
    };

    try {
      let thoughtMarkedDone = false;
      let thoughtSec = 1;
      const fileContentBuf: Record<string, string> = {};

      const createScanner = () =>
        new JsonFieldStreamScanner({
          onStringOpen: (fieldPath) => {
            if (!thoughtMarkedDone && (fieldPath === 'reply' || fieldPath === 'html' || fieldPath === 'appTitle')) {
              thoughtMarkedDone = true;
              thoughtSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
              sendSseEvent(res, 'thought_done', { durationSec: thoughtSec });
            }
            const mapped = builderFieldMap[fieldPath];
            if (mapped) {
              fileContentBuf[mapped.path] = '';
              sendSseEvent(res, 'file_start', { path: mapped.path, language: mapped.language });
            }
          },
          onStringDelta: (fieldPath, delta) => {
            if (fieldPath === 'thoughtSummary') {
              sendSseEvent(res, 'thought_delta', { delta });
              return;
            }
            if (fieldPath === 'reply') {
              sendSseEvent(res, 'reply_delta', { delta });
              return;
            }
            const mapped = builderFieldMap[fieldPath];
            if (mapped) {
              fileContentBuf[mapped.path] = (fileContentBuf[mapped.path] || '') + delta;
              const content = fileContentBuf[mapped.path];
              sendSseEvent(res, 'file_delta', {
                path: mapped.path,
                language: mapped.language,
                content,
                lines: content ? content.split('\n').length : 1,
              });
            }
          },
          onStringClose: (fieldPath) => {
            if (fieldPath === 'thoughtSummary' && !thoughtMarkedDone) {
              thoughtMarkedDone = true;
              thoughtSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
              sendSseEvent(res, 'thought_done', { durationSec: thoughtSec });
            }
            const mapped = builderFieldMap[fieldPath];
            if (mapped) {
              const formatted = formatCodeMultiLine(fileContentBuf[mapped.path] || '', mapped.language);
              sendSseEvent(res, 'file_done', {
                path: mapped.path,
                language: mapped.language,
                content: formatted,
              });
            }
          },
        });

      const parsed = await runResilientJsonStream({
        res,
        aiTier,
        systemInstruction: BUILDER_SYSTEM_INSTRUCTION,
        input: buildBuilderInputPayload(req.body as Record<string, unknown>),
        schema: BUILDER_RESPONSE_SCHEMA,
        isClientClosed: () => clientClosed,
        createScanner,
        onResetAttempt: () => {
          thoughtMarkedDone = false;
          for (const k of Object.keys(fileContentBuf)) {
            delete fileContentBuf[k];
          }
        },
      });

      if (parsed && !clientClosed) {
        sendSseEvent(res, 'done', {
          ...parsed,
          thoughtDurationSec: Math.max(1, thoughtSec || Math.round((Date.now() - startMs) / 1000)),
        });
      }
      res.end();
    } catch (err) {
      const formatted = formatGeminiError(err);
      sendSseEvent(res, 'error', { status: formatted.status, error: formatted.message });
      res.end();
    }
  });

  // Mode 2: Huglies Prompt Builder (Full-Stack App Builder - JSON fallback)
  app.post('/api/ai/builder', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }
    const { prompt, aiTier } = req.body as { prompt?: string; aiTier?: string };
    if (!prompt || typeof prompt !== 'string') {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }
    const access = await enforceAiAccess(req, res, aiTier);
    if (!access.allowed) return;

    const startMs = Date.now();
    try {
      const interaction = await createInteractionWithFallback({
        aiTier,
        systemInstruction: BUILDER_SYSTEM_INSTRUCTION,
        input: buildBuilderInputPayload(req.body as Record<string, unknown>),
        schema: BUILDER_RESPONSE_SCHEMA,
      });

      const parsed = normalizeGeneratedCodePayload(
        safeParseJson(interaction.output_text || '{}'),
      );
      res.json({
        ...parsed,
        thoughtDurationSec: Math.max(1, Math.round((Date.now() - startMs) / 1000)),
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const DEV_ASSIST_RESPONSE_SCHEMA = {
    type: 'object',
    properties: {
      thoughtSummary: { type: 'string' },
      reply: { type: 'string' },
      planSteps: { type: 'array', items: { type: 'string' } },
      targetFiles: { type: 'array', items: { type: 'string' } },
      suggestedCommand: { type: 'string' },
      implementationPrompt: { type: 'string' },
    },
    required: ['thoughtSummary', 'reply', 'planSteps', 'targetFiles', 'suggestedCommand', 'implementationPrompt'],
  };

  // Developer Agent Read-Only Modes: Plan, Ask, Chat (Streaming SSE)
  app.post('/api/ai/dev/assist/stream', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    const {
      prompt,
      mode = 'ask',
      aiTier,
      projectName,
      activeFilePath,
      activeFileContent,
      selectedCode,
      projectFiles,
      currentRoutes,
      currentCollections,
      secretKeys,
      history,
    } = req.body as {
      prompt?: string;
      mode?: 'plan' | 'ask' | 'chat';
      aiTier?: string;
      projectName?: string;
      activeFilePath?: string;
      activeFileContent?: string;
      selectedCode?: string;
      projectFiles?: Array<{ path: string; language: string; content?: string }>;
      currentRoutes?: Array<{ method: string; routePath: string; description: string; handlerCode?: string }>;
      currentCollections?: string[];
      secretKeys?: string[];
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    };

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }
    const access = await enforceAiAccess(req, res, aiTier);
    if (!access.allowed) return;

    const normalizedMode = mode === 'plan' || mode === 'chat' ? mode : 'ask';

    const systemInstruction =
      normalizedMode === 'plan'
        ? [
            'You are Huglies AI Architect operating in READ-ONLY PLAN MODE.',
            'Do NOT emit file contents or pretend files were edited. Analyze the user goal alongside the project files, collections, backend routes, and configured secrets.',
            'Return:',
            '- thoughtSummary: concise architectural reasoning.',
            '- reply: crisp 2-3 sentence summary of the proposed architecture, data schema, and API flow.',
            '- planSteps: 4-6 clear, concrete, numbered-style implementation steps covering UI markup, styling, client JS interactions, Firestore collections, backend routes, and edge cases.',
            '- targetFiles: exact file paths that should be created or updated when executing the plan.',
            '- suggestedCommand: optional terminal verification command once built (or empty string).',
            '- implementationPrompt: a complete, self-contained prompt that Build Mode can execute immediately to implement this approved plan.',
          ].join(' ')
        : normalizedMode === 'ask'
        ? [
            'You are Huglies AI Analyst operating in READ-ONLY ASK MODE.',
            'Answer the user question accurately by reading the active file, project files, selected code snippet, backend apiRoutes, collections, and configured secret keys.',
            'NEVER modify or emit full rewritten code files.',
            'Return:',
            '- thoughtSummary: quick analysis trace.',
            '- reply: clear, specific technical explanation referencing exact file paths, function names, CSS classes, routes, or bugs found.',
            '- planSteps: key findings or recommended checks (2-4 items, or empty array if direct question).',
            '- targetFiles: array of project file paths referenced in your answer.',
            '- suggestedCommand: optional terminal command to inspect or verify (e.g. "lint", "node app.js", or "").',
            '- implementationPrompt: optional short build prompt if user asked how to fix something (or empty string).',
          ].join(' ')
        : [
            'You are Huglies AI Companion operating in CHAT MODE.',
            'Have a natural, concise, helpful engineering conversation (brainstorming features, explaining concepts, comparing patterns, debugging ideas) without modifying project files.',
            'Use conversation history and light project awareness when relevant.',
            'Return thoughtSummary, a clear direct reply, empty arrays for planSteps/targetFiles unless short bullet steps genuinely help, and empty strings for suggestedCommand and implementationPrompt.',
          ].join(' ');

    const payloadInput =
      normalizedMode === 'chat'
        ? JSON.stringify({
            prompt: prompt.slice(0, 8000),
            projectName,
            recentConversation: (history || []).slice(-10).map((m) => ({
              role: m.role,
              text: m.text.slice(0, 1500),
            })),
            projectSummary: {
              files: (projectFiles || []).slice(0, 16).map((f) => f.path),
              collections: (currentCollections || []).slice(0, 12),
              routes: (currentRoutes || []).slice(0, 12).map((r) => `${r.method} ${r.routePath}`),
            },
          })
        : JSON.stringify({
            mode: normalizedMode,
            prompt: prompt.slice(0, 8000),
            projectName,
            activeFilePath: activeFilePath || '',
            activeFileContent: (activeFileContent || '').slice(0, 18000),
            selectedCode: (selectedCode || '').slice(0, 6000),
            projectFiles: (projectFiles || []).slice(0, 20).map((f) => ({
              path: f.path,
              language: f.language,
              content: typeof f.content === 'string' && f.path !== activeFilePath ? f.content.slice(0, 5000) : undefined,
            })),
            currentRoutes: (currentRoutes || []).slice(0, 20).map((r) => ({
              method: r.method,
              routePath: r.routePath,
              description: r.description,
              handlerCode: typeof r.handlerCode === 'string' ? r.handlerCode.slice(0, 2000) : undefined,
            })),
            currentCollections: (currentCollections || []).slice(0, 20),
            configuredSecretKeys: (secretKeys || []).slice(0, 20),
            recentConversation: (history || []).slice(-6).map((m) => ({
              role: m.role,
              text: m.text.slice(0, 1000),
            })),
          });

    initSseResponse(res);
    const startMs = Date.now();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) clientClosed = true;
    });

    sendSseEvent(res, 'status', { stage: 'thinking', elapsedSec: 0 });

    try {
      let thoughtMarkedDone = false;
      let thoughtSec = 1;

      const createScanner = () =>
        new JsonFieldStreamScanner({
          onStringOpen: (fieldPath) => {
            if (!thoughtMarkedDone && fieldPath === 'reply') {
              thoughtMarkedDone = true;
              thoughtSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
              sendSseEvent(res, 'thought_done', { durationSec: thoughtSec });
            }
          },
          onStringDelta: (fieldPath, delta) => {
            if (fieldPath === 'thoughtSummary') {
              sendSseEvent(res, 'thought_delta', { delta });
            } else if (fieldPath === 'reply') {
              sendSseEvent(res, 'reply_delta', { delta });
            }
          },
          onStringClose: (fieldPath) => {
            if (fieldPath === 'thoughtSummary' && !thoughtMarkedDone) {
              thoughtMarkedDone = true;
              thoughtSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
              sendSseEvent(res, 'thought_done', { durationSec: thoughtSec });
            }
          },
        });

      const parsed = await runResilientJsonStream({
        res,
        aiTier,
        systemInstruction,
        input: payloadInput,
        schema: DEV_ASSIST_RESPONSE_SCHEMA,
        isClientClosed: () => clientClosed,
        createScanner,
        onResetAttempt: () => {
          thoughtMarkedDone = false;
        },
      });

      if (parsed && !clientClosed) {
        sendSseEvent(res, 'done', {
          ...parsed,
          thoughtDurationSec: Math.max(1, thoughtSec || Math.round((Date.now() - startMs) / 1000)),
        });
      }
      res.end();
    } catch (err) {
      const formatted = formatGeminiError(err);
      sendSseEvent(res, 'error', { status: formatted.status, error: formatted.message });
      res.end();
    }
  });

  // Execute a project Backend API route in sandbox (used by Mode 2 Preview & Mode 1 API Console)
  app.post('/api/runtime/execute', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { handlerCode, method, routePath, query, body, sealedSecrets, recordsSnapshot } = req.body as {
      handlerCode?: string;
      method?: string;
      routePath?: string;
      query?: Record<string, unknown>;
      body?: unknown;
      sealedSecrets?: Array<{ keyName: string; sealedEnvelope: string }>;
      recordsSnapshot?: RuntimeRecord[];
    };

    if (typeof handlerCode !== 'string') {
      res.status(400).json({ error: 'handlerCode is required.' });
      return;
    }

    const { secretsMap, unsealedKeys, failedKeys } = unsealSecretsBatch(sealedSecrets);
    const result = await executeRouteSandbox({
      handlerCode,
      reqData: {
        method: method || 'GET',
        path: routePath || '/',
        query: query || {},
        body: body ?? {},
      },
      records: Array.isArray(recordsSnapshot) ? recordsSnapshot : [],
      secretsMap,
    });
    const { scrubbed, leaked } = scrubSecretsFromValue(result.data, Object.values(secretsMap));

    res.json({
      ...result,
      data: scrubbed,
      leakedWarning: leaked,
      secretDiagnostics: { unsealedKeys, failedKeys },
    });
  });

  // Register/update a published app bundle persistently
  app.post('/api/publish', requireAuth, async (req: AuthedRequest, res: Response) => {
    const bearerToken = req.headers.authorization?.slice(7).trim();
    const billingState = await loadUserBillingState(req.user!.uid, bearerToken);
    if (!BILLING_PLANS[billingState.plan].allowsPublish) {
      res.status(403).json({
        error: 'Live Publishing requires the Pro plan or higher.',
        upgradeRequired: 'pro',
      });
      return;
    }

    const { slug, projectId, title, description, html, css, js, apiRoutes, sealedSecrets, records } =
      req.body as Partial<PublishedBundle>;

    if (!slug || !/^[a-z0-9-]{2,80}$/.test(slug)) {
      res.status(400).json({ error: 'Invalid publish slug.' });
      return;
    }
    if (!projectId || !title) {
      res.status(400).json({ error: 'projectId and title are required.' });
      return;
    }

    // Prevent another user from overwriting a different owner's published slug
    const existing = publishedRegistry.get(slug) || (await fetchPublishedAppFromFirestore(slug));
    if (existing && existing.ownerId && existing.ownerId !== req.user!.uid) {
      res.status(403).json({ error: 'That published URL slug is owned by another workspace.' });
      return;
    }

    const bundle: PublishedBundle = {
      slug,
      projectId,
      ownerId: req.user!.uid,
      title,
      description: description || '',
      html: html || '',
      css: css || '',
      js: js || '',
      apiRoutes: Array.isArray(apiRoutes) ? apiRoutes : [],
      sealedSecrets: Array.isArray(sealedSecrets) ? sealedSecrets : [],
      records: Array.isArray(records) ? records : [],
      publishedAt: new Date().toISOString(),
    };

    await persistPublishedBundleToStores(bundle);
    res.json({ ok: true, slug, url: `/published/${slug}`, publishedAt: bundle.publishedAt });
  });

  // Per-IP lightweight rate limit for public published app endpoints
  const publicRateMap = new Map<string, { count: number; resetAt: number }>();
  function rateLimitPublished(req: Request, res: Response, next: NextFunction) {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const bucket = publicRateMap.get(ip);
    if (!bucket || now > bucket.resetAt) {
      publicRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > 120) {
      res.status(429).json({ error: 'Rate limit exceeded. Please try again in a minute.' });
      return;
    }
    next();
  }

  // Serve live published app at /published/:slug
  app.get('/published/:slug', rateLimitPublished, async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '');
    if (!/^[a-z0-9-]{2,80}$/.test(slug)) {
      res.status(404).send('App not found.');
      return;
    }
    const bundle = publishedRegistry.get(slug) || (await fetchPublishedAppFromFirestore(slug));
    if (!bundle) {
      res.status(404).send('Published app not found.');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: https:; frame-ancestors 'self';",
    );
    res.send(buildPublishedHtml(bundle));
  });

  // Live published app data collection endpoints
  app.get('/api/published/:slug/data/:collection', rateLimitPublished, async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '');
    const collection = String(req.params.collection || '');
    const bundle = publishedRegistry.get(slug) || (await fetchPublishedAppFromFirestore(slug));
    if (!bundle) {
      res.status(404).json({ error: 'Published app not found.' });
      return;
    }
    const items = bundle.records
      .filter((r) => r.collectionName === collection)
      .map((r) => ({ id: r.id, ...r.data }));
    res.json(items);
  });

  app.post('/api/published/:slug/data/:collection', rateLimitPublished, async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '');
    const collection = String(req.params.collection || '');
    const bundle = publishedRegistry.get(slug) || (await fetchPublishedAppFromFirestore(slug));
    if (!bundle) {
      res.status(404).json({ error: 'Published app not found.' });
      return;
    }
    const id = `rec_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const data = req.body && typeof req.body === 'object' ? { ...req.body } : { value: req.body };
    const record: RuntimeRecord = { id, collectionName: collection, data, createdAt: now, updatedAt: now };
    bundle.records.push(record);
    await persistPublishedRecordMutation(bundle, 'create', record);
    res.status(201).json({ id, ...data });
  });

  app.patch('/api/published/:slug/data/:collection/:id', rateLimitPublished, async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '');
    const collection = String(req.params.collection || '');
    const id = String(req.params.id || '');
    const bundle = publishedRegistry.get(slug) || (await fetchPublishedAppFromFirestore(slug));
    if (!bundle) {
      res.status(404).json({ error: 'Published app not found.' });
      return;
    }
    const target = bundle.records.find((r) => r.collectionName === collection && r.id === id);
    if (!target) {
      res.status(404).json({ error: 'Record not found.' });
      return;
    }
    const patch = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    target.data = { ...target.data, ...patch };
    target.updatedAt = new Date().toISOString();
    await persistPublishedRecordMutation(bundle, 'update', target);
    res.json({ id: target.id, ...target.data });
  });

  app.delete('/api/published/:slug/data/:collection/:id', rateLimitPublished, async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '');
    const collection = String(req.params.collection || '');
    const id = String(req.params.id || '');
    const bundle = publishedRegistry.get(slug) || (await fetchPublishedAppFromFirestore(slug));
    if (!bundle) {
      res.status(404).json({ error: 'Published app not found.' });
      return;
    }
    const idx = bundle.records.findIndex((r) => r.collectionName === collection && r.id === id);
    if (idx !== -1) {
      const [removed] = bundle.records.splice(idx, 1);
      await persistPublishedRecordMutation(bundle, 'delete', removed);
    }
    res.json({ ok: true });
  });

  // Live published app custom Backend API execution
  app.all('/api/published/:slug/api/*', rateLimitPublished, async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '');
    const subPath = '/' + String((req.params as Record<string, string>)[0] || '').replace(/^\/+/, '');
    const bundle = publishedRegistry.get(slug) || (await fetchPublishedAppFromFirestore(slug));
    if (!bundle) {
      res.status(404).json({ error: 'Published app not found.' });
      return;
    }

    const route = bundle.apiRoutes.find(
      (r) =>
        r.method.toUpperCase() === req.method.toUpperCase() &&
        (r.routePath === subPath || '/' + r.routePath.replace(/^\/+/, '') === subPath),
    );
    if (!route) {
      res.status(404).json({ error: `No API route matches ${req.method} ${subPath}` });
      return;
    }

    const { secretsMap } = unsealSecretsBatch(bundle.sealedSecrets);

    const result = await executeRouteSandbox({
      handlerCode: route.handlerCode,
      reqData: {
        method: req.method,
        path: subPath,
        query: req.query as Record<string, unknown>,
        body: req.body,
      },
      records: bundle.records,
      secretsMap,
    });

    // Apply mutations back to published bundle records and persist
    for (const mut of result.mutations) {
      if (mut.op === 'create' && mut.data) {
        const now = new Date().toISOString();
        const created: RuntimeRecord = {
          id: mut.id,
          collectionName: mut.collectionName,
          data: mut.data,
          createdAt: now,
          updatedAt: now,
        };
        bundle.records.push(created);
        await persistPublishedRecordMutation(bundle, 'create', created);
      } else if (mut.op === 'update' && mut.data) {
        const target = bundle.records.find((r) => r.collectionName === mut.collectionName && r.id === mut.id);
        if (target) {
          target.data = mut.data;
          target.updatedAt = new Date().toISOString();
          await persistPublishedRecordMutation(bundle, 'update', target);
        }
      } else if (mut.op === 'delete') {
        const idx = bundle.records.findIndex((r) => r.collectionName === mut.collectionName && r.id === mut.id);
        if (idx !== -1) {
          const [removed] = bundle.records.splice(idx, 1);
          await persistPublishedRecordMutation(bundle, 'delete', removed);
        }
      }
    }

    const { scrubbed } = scrubSecretsFromValue(result.data, Object.values(secretsMap));
    res.status(result.status).json(scrubbed);
  });

  // Vite dev middleware or production static assets
  const isProduction = process.env.NODE_ENV === 'production' || fs.existsSync(path.resolve(__dirname, 'dist'));
  if (!isProduction) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (err) {
      console.warn('Vite dev server failed to load, falling back to static dist:', err);
      const distPath = path.resolve(__dirname, 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distPath, 'index.html'));
      });
    }
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

}

createServer().catch((err) => {
  console.error('Failed to start Huglies AI Workspace server:', err);
  process.exit(1);
});
