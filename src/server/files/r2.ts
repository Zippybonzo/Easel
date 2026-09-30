import { AwsClient } from "aws4fetch";
import { env } from "../cf";

let client: AwsClient | null = null;

function awsClient(): AwsClient | null {
  const e = env();
  if (!e.R2_ACCESS_KEY_ID || !e.R2_SECRET_ACCESS_KEY || !e.R2_ACCOUNT_ID) return null;
  if (!client)
    client = new AwsClient({
      accessKeyId: e.R2_ACCESS_KEY_ID,
      secretAccessKey: e.R2_SECRET_ACCESS_KEY,
      service: "s3",
      region: "auto",
    });
  return client;
}

const bucketUrl = (key: string) => {
  const e = env();
  return `https://${e.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${e.R2_BUCKET ?? "easel-files"}/${key}`;
};

export async function presignPut(
  key: string,
  contentType: string,
  expiresSeconds = 900,
): Promise<{ url: string; headers: Record<string, string> } | null> {
  const aws = awsClient();
  if (!aws) return null;
  const signed = await aws.sign(
    new Request(`${bucketUrl(key)}?X-Amz-Expires=${expiresSeconds}`, {
      method: "PUT",
      headers: { "content-type": contentType },
    }),
    { aws: { signQuery: true } },
  );
  return { url: signed.url, headers: { "content-type": contentType } };
}

export async function presignGet(key: string, expiresSeconds = 900): Promise<string | null> {
  const aws = awsClient();
  if (!aws) return null;
  const signed = await aws.sign(
    new Request(`${bucketUrl(key)}?X-Amz-Expires=${expiresSeconds}`, { method: "GET" }),
    { aws: { signQuery: true } },
  );
  return signed.url;
}

export async function putObject(
  key: string,
  body: ArrayBuffer | ReadableStream | string,
  contentType: string,
): Promise<void> {
  await env().FILES.put(key, body as any, { httpMetadata: { contentType } });
}

export async function getObject(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null> {
  return env().FILES.get(key, options) as Promise<R2ObjectBody | null>;
}

export async function headObject(key: string): Promise<R2Object | null> {
  return env().FILES.head(key);
}

export async function deleteObject(key: string): Promise<void> {
  await env().FILES.delete(key);
}

export async function createMultipart(key: string, contentType: string) {
  return env().FILES.createMultipartUpload(key, { httpMetadata: { contentType } });
}
