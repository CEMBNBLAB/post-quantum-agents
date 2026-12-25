import { randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, count, desc, eq, gt, lt, sum } from "drizzle-orm";
import {
  db, hubAccountsTable, hubChallengesTable, hubProjectsTable, hubReleasesTable, hubUploadsTable,
} from "@workspace/db";
import {
  CreateHubProjectBody, CreateHubUploadBody, GetHubProjectParams, HubLoginBody, PublishHubReleaseBody,
} from "@workspace/api-zod";
import { addressOf, fileHash, fromBase64, MAX_FILE_BYTES, verifyLogin, verifyRelease } from "@workspace/hub-protocol";
import { objectStorageClient, ObjectStorageService } from "../lib/objectStorage";
import { allowedHosts, currentAccount, endSession, isAdmin, requireSameOrigin, startSession } from "../lib/hubSession";

const router: IRouter = Router();
const storage = new ObjectStorageService();

const MAX_PROJECTS_PER_ACCOUNT = 20;
const MAX_BYTES_PER_ACCOUNT = 100 * 1024 * 1024;
const MAX_BYTES_TOTAL = 2 * 1024 * 1024 * 1024;
const MAX_UPLOADS_PER_HOUR = 30;

const fail = (res: Response, status: number, error: string) => void res.status(status).json({ error });
const isDuplicate = (e: unknown) =>
  (e as { code?: string }).code === "23505" || (e as { cause?: { code?: string } }).cause?.code === "23505";
const publicAccount = (a: { address: string; username: string }) => ({ address: a.address, username: a.username });

router.use("/hub", requireSameOrigin);

router.get("/hub/me", async (req, res): Promise<void> => {
  const account = await currentAccount(req);
  res.json({ account: account && publicAccount(account), isAdmin: !!account && isAdmin(account.address) });
});

router.post("/hub/challenge", async (_req, res): Promise<void> => {
  await db.delete(hubChallengesTable).where(lt(hubChallengesTable.expiresAt, new Date()));
  const challenge = { id: randomUUID(), nonce: randomBytes(32).toString("hex") };
  await db.insert(hubChallengesTable).values({ ...challenge, expiresAt: new Date(Date.now() + 5 * 60_000) });
  res.json(challenge);
});

router.post("/hub/login", async (req, res): Promise<void> => {
  const body = HubLoginBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const [challenge] = await db.select().from(hubChallengesTable)
    .where(and(eq(hubChallengesTable.id, body.data.challengeId), gt(hubChallengesTable.expiresAt, new Date())));
  if (!challenge) return fail(res, 400, "challenge_expired");

  let publicKey: Uint8Array;
  let signature: Uint8Array;
  try {
    publicKey = fromBase64(body.data.publicKey);
    signature = fromBase64(body.data.signature);
  } catch {
    return fail(res, 400, "invalid_input");
  }
  if (publicKey.length !== 1952 || !allowedHosts().some((host) => verifyLogin(publicKey, signature, host, challenge.nonce))) {
    return fail(res, 401, "bad_signature");
  }

  const address = addressOf(publicKey);
  let [account] = await db.select().from(hubAccountsTable).where(eq(hubAccountsTable.address, address));
  if (!account && !body.data.username) return fail(res, 422, "username_required");

  // A challenge can be used once.
  const used = await db.delete(hubChallengesTable).where(eq(hubChallengesTable.id, challenge.id)).returning();
  if (!used.length) return fail(res, 400, "challenge_expired");

  if (!account) {
    try {
      [account] = await db.insert(hubAccountsTable)
        .values({ address, publicKey: body.data.publicKey, username: body.data.username! }).returning();
    } catch (error) {
      if (isDuplicate(error)) return fail(res, 409, "username_taken");
      throw error;
    }
  }
  await startSession(res, address);
  res.json({ account: publicAccount(account!), isAdmin: isAdmin(address) });
});

router.post("/hub/logout", async (req, res): Promise<void> => {
  await endSession(req, res);
  res.json({ account: null, isAdmin: false });
});

async function projects(id?: number) {
  const rows = await db
    .select({ project: hubProjectsTable, ownerUsername: hubAccountsTable.username, ownerPublicKey: hubAccountsTable.publicKey })
    .from(hubProjectsTable)
    .innerJoin(hubAccountsTable, eq(hubAccountsTable.address, hubProjectsTable.ownerAddress))
    .where(id === undefined ? undefined : eq(hubProjectsTable.id, id))
    .orderBy(desc(hubProjectsTable.createdAt))
    .limit(200);
  return Promise.all(rows.map(async ({ project, ownerUsername, ownerPublicKey }) => {
    const releases = await db.select().from(hubReleasesTable)
      .where(eq(hubReleasesTable.projectId, project.id)).orderBy(desc(hubReleasesTable.id));
    return { project: { ...project, ownerUsername, latestVersion: releases[0]?.version ?? "" }, ownerPublicKey, releases };
  }));
}

const publicRelease = ({ objectPath: _path, projectId: _id, ...release }: typeof hubReleasesTable.$inferSelect) => release;

function idParam(req: Request) {
  const parsed = GetHubProjectParams.safeParse(req.params);
  return parsed.success && Number.isInteger(parsed.data.id) && parsed.data.id > 0 && parsed.data.id < 2 ** 31 ? parsed.data.id : null;
}

router.get("/hub/projects", async (_req, res): Promise<void> => {
  res.json((await projects()).map((p) => p.project));
});

router.post("/hub/projects", async (req, res): Promise<void> => {
  const account = await currentAccount(req);
  if (!account) return fail(res, 401, "not_signed_in");
  const body = CreateHubProjectBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const { repoUrl } = body.data;
  // Only web links: a javascript: URL here would run in a visitor's browser.
  if (repoUrl && !/^https:\/\/[^\s]+$/.test(repoUrl)) return fail(res, 400, "invalid_repo_url");
  const [{ n }] = await db.select({ n: count() }).from(hubProjectsTable).where(eq(hubProjectsTable.ownerAddress, account.address));
  if (n >= MAX_PROJECTS_PER_ACCOUNT) return fail(res, 403, "quota_exceeded");
  try {
    const [row] = await db.insert(hubProjectsTable).values({ ...body.data, ownerAddress: account.address }).returning();
    res.status(201).json({ ...row, ownerUsername: account.username, latestVersion: "" });
  } catch (error) {
    if (isDuplicate(error)) return fail(res, 409, "slug_taken");
    throw error;
  }
});

router.get("/hub/projects/:id", async (req, res): Promise<void> => {
  const id = idParam(req);
  const [found] = id ? await projects(id) : [];
  if (!found) return fail(res, 404, "not_found");
  res.json({ ...found, releases: found.releases.map(publicRelease) });
});

async function removeObject(objectPath: string, log: Request["log"]) {
  try {
    const file = await storage.getObjectEntityFile(objectPath);
    await objectStorageClient.bucket(file.bucketName).file(file.name).delete();
  } catch (err) {
    log.warn({ err }, "Could not delete stored object");
  }
}

router.delete("/hub/projects/:id", async (req, res): Promise<void> => {
  const account = await currentAccount(req);
  if (!account) return fail(res, 401, "not_signed_in");
  const id = idParam(req);
  const [found] = id ? await projects(id) : [];
  if (!found) return fail(res, 404, "not_found");
  if (found.project.ownerAddress !== account.address && !isAdmin(account.address)) return fail(res, 403, "forbidden");
  await db.delete(hubProjectsTable).where(eq(hubProjectsTable.id, found.project.id));
  await Promise.all(found.releases.map((r) => removeObject(r.objectPath, req.log)));
  res.sendStatus(204);
});

async function withinQuota(address: string, size: number) {
  const [[mine], [all]] = await Promise.all([
    db.select({ n: sum(hubReleasesTable.size) }).from(hubReleasesTable)
      .innerJoin(hubProjectsTable, eq(hubProjectsTable.id, hubReleasesTable.projectId))
      .where(eq(hubProjectsTable.ownerAddress, address)),
    db.select({ n: sum(hubReleasesTable.size) }).from(hubReleasesTable),
  ]);
  return Number(mine?.n ?? 0) + size <= MAX_BYTES_PER_ACCOUNT && Number(all?.n ?? 0) + size <= MAX_BYTES_TOTAL;
}

router.post("/hub/uploads", async (req, res): Promise<void> => {
  const account = await currentAccount(req);
  if (!account) return fail(res, 401, "not_signed_in");
  const body = CreateHubUploadBody.safeParse(req.body);
  if (!body.success) return fail(res, 400, "invalid_input");
  const [{ n }] = await db.select({ n: count() }).from(hubUploadsTable)
    .where(and(eq(hubUploadsTable.address, account.address), gt(hubUploadsTable.createdAt, new Date(Date.now() - 3_600_000))));
  if (n >= MAX_UPLOADS_PER_HOUR || !(await withinQuota(account.address, body.data.size))) return fail(res, 403, "quota_exceeded");
  const uploadUrl = await storage.getObjectEntityUploadURL();
  const uploadPath = storage.normalizeObjectEntityPath(uploadUrl.split("?")[0]!);
  await db.insert(hubUploadsTable).values({ path: uploadPath, address: account.address });
  res.json({ uploadUrl, uploadPath });
});

router.post("/hub/projects/:id/releases", async (req, res): Promise<void> => {
  const account = await currentAccount(req);
  if (!account) return fail(res, 401, "not_signed_in");
  const id = idParam(req);
  const body = PublishHubReleaseBody.safeParse(req.body);
  if (!id || !body.success) return fail(res, 400, "invalid_input");
  const [project] = await db.select().from(hubProjectsTable).where(eq(hubProjectsTable.id, id));
  if (!project) return fail(res, 404, "not_found");
  if (project.ownerAddress !== account.address) return fail(res, 403, "forbidden");

  const { version, fileName, uploadPath, sha256, size, signature } = body.data;
  const [upload] = await db.select().from(hubUploadsTable)
    .where(and(eq(hubUploadsTable.path, uploadPath), eq(hubUploadsTable.address, account.address)));
  if (!upload) return fail(res, 400, "upload_not_found");

  const staged = await storage.getObjectEntityFile(uploadPath);
  const stagedFile = objectStorageClient.bucket(staged.bucketName).file(staged.name);
  const reject = async (status: number, error: string) => {
    await removeObject(uploadPath, req.log);
    fail(res, status, error);
  };
  const actualSize = (await staged.getMetadata()).size ?? Infinity;
  if (actualSize > MAX_FILE_BYTES || actualSize !== size) return reject(400, "hash_mismatch");
  const [bytes] = await stagedFile.download();
  if (bytes.length !== size || fileHash(bytes) !== sha256) return reject(400, "hash_mismatch");
  let valid = false;
  try {
    valid = verifyRelease(fromBase64(account.publicKey), fromBase64(signature), {
      address: account.address, slug: project.slug, version, fileName, size, sha256,
    });
  } catch {
    valid = false;
  }
  if (!valid) return reject(400, "bad_signature");
  if (!(await withinQuota(account.address, size))) return reject(403, "quota_exceeded");

  // Keep a copy under a name the uploader never had a write link for.
  const name = `releases/${randomUUID()}`;
  const objectPath = `/objects/${name}`;
  const keptName = staged.name.replace(/uploads\/[^/]+$/, name);
  await objectStorageClient.bucket(staged.bucketName).file(keptName).save(bytes, { contentType: "application/octet-stream", resumable: false });
  await removeObject(uploadPath, req.log);
  try {
    const [release] = await db.insert(hubReleasesTable)
      .values({ projectId: project.id, version, fileName, size, sha256, signature, objectPath }).returning();
    res.status(201).json(publicRelease(release!));
  } catch (error) {
    await removeObject(objectPath, req.log);
    if (isDuplicate(error)) return fail(res, 409, "version_exists");
    throw error;
  }
});

router.get("/hub/releases/:id/download", async (req, res): Promise<void> => {
  const id = idParam(req);
  const [release] = id ? await db.select().from(hubReleasesTable).where(eq(hubReleasesTable.id, id)) : [];
  if (!release) return fail(res, 404, "not_found");
  const file = await storage.getObjectEntityFile(release.objectPath);
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Length", release.size);
  res.attachment(release.fileName);
  res.type("application/octet-stream");
  await pipeline(file.createReadStream() as Readable, res);
});

export default router;
