import {fingerprint} from '../hosting/nico-release-003.mjs';

const fixedMain='628dc40bd39433cc6462292e1da65826191f06d3';
const root='projects/sales-management-cc116/locations/asia-northeast1/functions/';
const bucket='gcf-v2-sources-904932511564-asia-northeast1';
const hash=/^[a-f0-9]{64}$/,commit=/^[a-f0-9]{40}$/;
const stages=Object.freeze({
 [root+'getOwnerPartnerTabPublication']:{stage:2,sourceStage:0},
 [root+'setOwnerPartnerTabPublication']:{stage:3,sourceStage:0},
 [root+'getPartnerPublishedOptionalTab']:{stage:4,sourceStage:4},
 [root+'getVerifiedJointCountRanking']:{stage:5,sourceStage:5},
 [root+'listHubPartnerCounts']:{stage:6,sourceStage:6},
 [root+'getPartnerWorkspace']:{stage:7,sourceStage:7},
 [root+'submitPartnerWorkspaceCounts']:{stage:10,sourceStage:8},
 [root+'correctHubPartnerCounts']:{stage:11,sourceStage:9},
});
const validSource=s=>s!==null&&typeof s==='object'&&!Array.isArray(s)&&
 Object.keys(s).sort().join(',')==='bucket,generation,object'&&s.bucket===bucket&&
 typeof s.object==='string'&&s.object.length>0&&s.object.length<=1024&&!/[\u0000-\u001f]/.test(s.object)&&
 typeof s.generation==='string'&&/^[1-9]\d*$/.test(s.generation);
const sameSource=(a,b)=>validSource(a)&&validSource(b)&&a.bucket===b.bucket&&a.object===b.object&&a.generation===b.generation;

// A GCF-managed copy may change the object name, but only to the exact
// per-function source path for a fixed combined stage. This checks location
// only; the observer must separately compare generation-pinned archive bytes,
// official operation/build/revision/image, configuration, and authority.
export function matchesManagedCopyLocation({target,sourceStage,expectedSource,liveSource}){
 const scope=stages[target];
 return !!scope&&scope.sourceStage===sourceStage&&sourceStage>=4&&sourceStage<=9&&
  validSource(expectedSource)&&validSource(liveSource)&&
  expectedSource.bucket===liveSource.bucket&&
  expectedSource.object!==liveSource.object&&
  liveSource.object===target.slice(root.length)+'/function-source.zip'&&
  BigInt(liveSource.generation)>BigInt(expectedSource.generation);
}

// This guard proves only that a live source still denotes the planned archive.
// It grants no checkpoint or deployment authority. authorization must come from
// the retained, approved common-recovery audit, not from the entry being tested.
// The complete approved dossier is required: copying its hash onto a forged
// lineage object must not authenticate different source fields.
export function matchesRr006PlannedSource({expectedSource,expectedSha256,target,stage,sourceStage,liveSource,lineage,authorization}){
 if(!validSource(expectedSource)||!validSource(liveSource)||!hash.test(expectedSha256??''))return false;
 if(sameSource(expectedSource,liveSource))return true;
 const scope=stages[target],a=authorization,e=lineage,d=a?.dossier;
 const validStage=scope&&(stage===scope.stage||stage===sourceStage&&sourceStage===scope.sourceStage);
 if(!validStage||sourceStage!==scope.sourceStage||e?.stage!==stage||e.target!==target||
  !validSource(e.priorSource)||!sameSource(e.plannedSource,expectedSource)||!sameSource(e.currentSource,liveSource)||
  expectedSource.bucket!==e.currentSource.bucket||
  (expectedSource.object!==e.currentSource.object&&!matchesManagedCopyLocation({target,sourceStage,expectedSource,liveSource}))||
  BigInt(e.currentSource.generation)<=BigInt(expectedSource.generation)||e.archiveSha256!==expectedSha256||
  !hash.test(e.dossierSha256??'')||e.dossierSha256!==a?.dossierSha256||
  !commit.test(e.codeRevision??'')||e.codeRevision!==a?.codeRevision||
  !hash.test(e.designReviewSha256??'')||e.designReviewSha256!==a?.designReviewSha256||
  !['structured','unsigned-reviewed','unsigned-owner-accepted'].includes(e.provenanceMode))return false;
 if(d?.schema!=='nico-rr006-stage-dossier-v1'||d.fixedMain!==fixedMain||d.stage!==stage||d.target!==target||
  !hash.test(a.planHash??'')||!hash.test(a.binding??'')||d.planHash!==a.planHash||d.binding!==a.binding||
  fingerprint(d)!==e.dossierSha256||!sameSource(d.archives?.before?.source,e.priorSource)||
  !sameSource(d.archives?.after?.source,e.currentSource)||d.archives.after.sha256!==expectedSha256||
  !Number.isSafeInteger(d.archives.after.bytes)||d.archives.after.bytes<=0)return false;
 // Combined source changes intentionally replace the prior archive. Flags
 // must preserve its bytes, even when the prior generation already has a
 // separately adopted lineage from the earlier combined source stage.
 const combined=stage>=4&&stage<=9;
 if(!combined&&(d.archives.before.sha256!==expectedSha256||d.archives.before.bytes!==d.archives.after.bytes))return false;
 // A later flags-only recovery may retain the adopted managed path, but
 // cannot introduce a new object or regress the managed generation.
 if(expectedSource.object!==liveSource.object&&
  (combined?(e.priorSource.object===liveSource.object&&BigInt(liveSource.generation)<=BigInt(e.priorSource.generation)):
   e.priorSource.object!==liveSource.object||BigInt(liveSource.generation)<BigInt(e.priorSource.generation)))return false;
 if(['unsigned-reviewed','unsigned-owner-accepted'].includes(e.provenanceMode))return d.provenancePolicy==='unsigned-reviewed'&&
  (e.provenanceMode==='unsigned-owner-accepted'?a.provenanceMode===e.provenanceMode:a.provenanceMode===undefined||a.provenanceMode===e.provenanceMode)&&
  hash.test(e.stageReviewSha256??'')&&e.stageReviewSha256===a.stageReviewSha256;
 // Structured lineage may retain a separately issued stage review, but cannot
 // borrow a different review digest. Absence is permitted only on both sides.
 return e.stageReviewSha256===undefined&&a.stageReviewSha256===undefined||
  hash.test(e.stageReviewSha256??'')&&e.stageReviewSha256===a.stageReviewSha256;
}
