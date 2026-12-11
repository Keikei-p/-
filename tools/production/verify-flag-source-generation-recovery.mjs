import { fingerprint, requireCondition as check, sha256 } from '../hosting/nico-release-003.mjs';

const bucket = 'gcf-v2-sources-904932511564-asia-northeast1';
const functionRoot = 'projects/sales-management-cc116/locations/asia-northeast1/functions/';
const buildPattern = /^projects\/(?:sales-management-cc116|904932511564)\/locations\/asia-northeast1\/builds\/[a-f0-9-]{36}$/;
const generationPattern = /^[1-9]\d*$/;
const digestPattern = /^[a-f0-9]{64}$/;
const maxArchiveBytes = 20 * 1024 * 1024;

const sameSource = (a, b) => a?.bucket === b.bucket && a?.object === b.object && a?.generation === b.generation;

// Read-only verifier for a reviewed, interrupted flag update. The caller must
// still verify the operation, journal claim, Rules, inventory and live traffic.
// Matching ZIPs alone do not establish the provenance of a rebuilt image.
export async function verifyFlagSourceGenerationRecovery({request, step, pending, released, proof, archiveSha256}) {
  const name = step?.name?.slice(functionRoot.length);
  check(typeof step?.name === 'string' && step.name.startsWith(functionRoot) && /^[A-Za-z][A-Za-z0-9]+$/.test(name) &&
    step.kind === 'flags' && !step.forward.source && pending?.name === name && released?.name === step.name &&
    pending.direction === 'apply' && released.state === 'ACTIVE' && digestPattern.test(archiveSha256),
    'FLAG_SOURCE_RECOVERY_SCOPE_MISMATCH');

  const before = pending.priorSource;
  const after = released.buildConfig?.sourceProvenance?.resolvedStorageSource;
  const declared = released.buildConfig?.source?.storageSource;
  check(before?.bucket === bucket && before.object === `${name}/function-source.zip` &&
    generationPattern.test(before.generation) && after?.bucket === before.bucket && after.object === before.object &&
    generationPattern.test(after.generation) && BigInt(after.generation) > BigInt(before.generation) && sameSource(declared, after),
    'FLAG_SOURCE_RECOVERY_GENERATION_MISMATCH');

  const protectedConfig = structuredClone(released);
  delete protectedConfig.updateTime;
  delete protectedConfig.serviceConfig.revision;
  delete protectedConfig.buildConfig.build;
  const liveFlags = protectedConfig.serviceConfig.environmentVariables;
  const flags = Object.entries(step.forward.flags);
  check(flags.length > 0 && flags.every(([key,value]) => (liveFlags?.[key] ?? null) === value),
    'FLAG_SOURCE_RECOVERY_FLAGS_MISMATCH');
  for (const [key] of flags) delete liveFlags[key];
  protectedConfig.buildConfig.source.storageSource.generation = before.generation;
  protectedConfig.buildConfig.sourceProvenance.resolvedStorageSource.generation = before.generation;
  check(fingerprint(protectedConfig) === pending.configSha256, 'FLAG_SOURCE_RECOVERY_PROTECTED_CONFIG_CHANGED');

  check(proof?.revision === released.serviceConfig.revision && proof.revision !== pending.prior?.revision &&
    proof.build === released.buildConfig.build && proof.build !== pending.prior?.build && buildPattern.test(proof.build) &&
    proof.trafficPercent === 100 && typeof proof.image === 'string' && /@sha256:[a-f0-9]{64}$/.test(proof.image),
    'FLAG_SOURCE_RECOVERY_RUNTIME_MISMATCH');
  const build = await request('GET', 'https://cloudbuild.googleapis.com/v1/' + proof.build);
  const repository = reference => reference.split('@')[0].replace(/:[^/:]+$/, '');
  check(build?.name === proof.build && build.status === 'SUCCESS' && sameSource(build.sourceProvenance?.resolvedStorageSource, after) &&
    build.results?.images?.some(image => typeof image.name === 'string' && `${repository(image.name)}@${image.digest}` === proof.image),
    'FLAG_SOURCE_RECOVERY_BUILD_PROVENANCE_MISSING');

  const storage = await request('GET', `https://storage.googleapis.com/storage/v1/b/${bucket}`);
  check(storage?.projectNumber === '904932511564' && storage.iamConfiguration?.publicAccessPrevention === 'enforced' &&
    storage.iamConfiguration?.uniformBucketLevelAccess?.enabled === true, 'FLAG_SOURCE_RECOVERY_BUCKET_UNVERIFIED');
  for (const pin of [before, after]) {
    const url = `https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(pin.object)}?generation=${pin.generation}`;
    const meta = await request('GET', url);
    const size = Number(meta?.size);
    check(meta?.bucket === bucket && meta.name === pin.object && meta.generation === pin.generation &&
      Number.isSafeInteger(size) && size > 0 && size < maxArchiveBytes, 'FLAG_SOURCE_RECOVERY_ARCHIVE_METADATA_MISMATCH');
    const zip = await request('GET', url + '&alt=media', undefined, true);
    check(Buffer.isBuffer(zip) && zip.length === size && sha256(zip) === archiveSha256, 'FLAG_SOURCE_RECOVERY_ARCHIVE_MISMATCH');
  }
  return {previousGeneration:before.generation, currentGeneration:after.generation, archiveSha256, build:proof.build, image:proof.image};
}
