// Tạo mã đăng nhập Firebase và khoá dịch vụ giả để test các hàm trong api/ mà không cần mạng.
import { toBase64Url } from '../../api/_lib/firebaseEnv.ts';

const RSA_PARAMS = {
  name: 'RSASSA-PKCS1-v1_5',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256',
} as const;

export async function makeSignedFirebaseToken(params: {
  projectId: string;
  uid: string;
  nowSec: number;
  claims?: Record<string, unknown>;
}): Promise<{ token: string; jwk: JsonWebKey }> {
  const keyPair = await crypto.subtle.generateKey(RSA_PARAMS, true, ['sign', 'verify']);
  const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const jwkWithKid = { ...pubJwk, kid: 'test-kid-1', use: 'sig', alg: 'RS256' };

  const headerB64 = toBase64Url(JSON.stringify({ alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' }));
  const payloadB64 = toBase64Url(
    JSON.stringify({
      aud: params.projectId,
      iss: `https://securetoken.google.com/${params.projectId}`,
      sub: params.uid,
      iat: params.nowSec - 10,
      exp: params.nowSec + 3600,
      auth_time: params.nowSec - 10,
      ...params.claims,
    }),
  );
  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigBuf = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, signingInput);
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return { token: `${headerB64}.${payloadB64}.${sigB64}`, jwk: jwkWithKid };
}

/** Khoá dịch vụ giả (dạng JSON như tệp tải từ Firebase Console). */
export async function makeServiceAccountJson(projectId: string): Promise<string> {
  const keyPair = await crypto.subtle.generateKey(RSA_PARAMS, true, ['sign', 'verify']);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
  let binary = '';
  for (let i = 0; i < pkcs8.length; i++) binary += String.fromCharCode(pkcs8[i]);
  const body = btoa(binary).replace(/(.{64})/g, '$1\n');
  return JSON.stringify({
    type: 'service_account',
    project_id: projectId,
    client_email: `admin-gateway@${projectId}.iam.gserviceaccount.com`,
    private_key: `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`,
  });
}
