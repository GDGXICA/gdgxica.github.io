import * as admin from "firebase-admin";
import { logger } from "firebase-functions";
import { decodeImageDataUrl } from "./imageStorage";

export interface CredentialImagePaths {
  photoPath: string | null;
  credentialImagePath: string | null;
}

export function photoObjectPath(slug: string, credentialId: string): string {
  return `credentials/${slug}/${credentialId}/photo.jpg`;
}

export function credentialObjectPath(
  slug: string,
  credentialId: string
): string {
  return `credentials/${slug}/${credentialId}/credential.jpg`;
}

export function decodeJpegDataUrl(
  dataUrl: string | null,
  maxBytes: number
): Buffer | null {
  if (!dataUrl) return null;
  return decodeImageDataUrl(dataUrl, maxBytes, ["jpg"])?.buffer ?? null;
}

export async function saveCredentialImages(
  slug: string,
  credentialId: string,
  images: { photo?: Buffer | null; credential?: Buffer | null }
): Promise<CredentialImagePaths> {
  const bucket = admin.storage().bucket();
  const result: CredentialImagePaths = {
    photoPath: null,
    credentialImagePath: null,
  };

  const uploads: Array<{
    key: "photo" | "credential";
    path: string;
    body: Buffer;
  }> = [];
  if (images.photo) {
    uploads.push({
      key: "photo",
      path: photoObjectPath(slug, credentialId),
      body: images.photo,
    });
  }
  if (images.credential) {
    uploads.push({
      key: "credential",
      path: credentialObjectPath(slug, credentialId),
      body: images.credential,
    });
  }

  await Promise.all(
    uploads.map(async (upload) => {
      try {
        await bucket.file(upload.path).save(upload.body, {
          contentType: "image/jpeg",
          metadata: { cacheControl: "private, max-age=0" },
        });
        if (upload.key === "photo") result.photoPath = upload.path;
        else result.credentialImagePath = upload.path;
      } catch (err) {
        logger.error("Credential image upload failed", {
          slug,
          credentialId,
          key: upload.key,
          err,
        });
      }
    })
  );

  return result;
}

export async function deleteCredentialImages(
  slug: string,
  credentialId: string
): Promise<void> {
  const bucket = admin.storage().bucket();
  await Promise.all(
    [
      photoObjectPath(slug, credentialId),
      credentialObjectPath(slug, credentialId),
    ].map(async (path) => {
      try {
        await bucket.file(path).delete({ ignoreNotFound: true });
      } catch (err) {
        logger.error("Credential image delete failed", { slug, path, err });
      }
    })
  );
}

export interface StoredCredentialImages {
  credentialId: string;
  paths: string[];
}

const CREDENTIAL_IMAGE_PATH =
  /^credentials\/([^/]+)\/([^/]+)\/(?:photo|credential)\.jpg$/;

export async function listCredentialImages(): Promise<
  Map<string, StoredCredentialImages[]>
> {
  const [files] = await admin
    .storage()
    .bucket()
    .getFiles({ prefix: "credentials/" });
  const bySlug = new Map<string, Map<string, string[]>>();
  for (const { name } of files) {
    const match = CREDENTIAL_IMAGE_PATH.exec(name);
    if (!match) continue;
    const [, slug, credentialId] = match;
    const credentials = bySlug.get(slug) ?? new Map<string, string[]>();
    credentials.set(credentialId, [
      ...(credentials.get(credentialId) ?? []),
      name,
    ]);
    bySlug.set(slug, credentials);
  }
  return new Map(
    [...bySlug].map(([slug, credentials]) => [
      slug,
      [...credentials].map(([credentialId, paths]) => ({
        credentialId,
        paths,
      })),
    ])
  );
}

export async function deleteStoredImages(paths: string[]): Promise<void> {
  const bucket = admin.storage().bucket();
  await Promise.all(
    paths.map((path) => bucket.file(path).delete({ ignoreNotFound: true }))
  );
}

export async function readCredentialImage(
  path: string
): Promise<Buffer | null> {
  try {
    const [buffer] = await admin.storage().bucket().file(path).download();
    return buffer;
  } catch (err) {
    logger.warn("Credential image download failed", { path, err });
    return null;
  }
}
