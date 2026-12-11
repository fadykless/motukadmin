import {createHash} from 'node:crypto';
import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
const states=['awaiting_assignment','assigned','agent_accepted','refused','cancelled','sold'];
const idFor=(caseId,revision)=>createHash('sha256').update(JSON.stringify(['field-visit-mission-v1',caseId,revision])).digest('hex');
// No public endpoint. Caller must supply a server-authenticated scope policy.
export function createFieldMissionReader({db,authorizeScope,env=process.env}){
 return {async read({missionId,actor}){
 assertQueueEnvironment(env);
 if(!validKey(missionId))throw new QueueError(400,'INVALID_MISSION_ID');
 if(!actor||typeof authorizeScope!=='function')throw new QueueError(403,'MISSION_ACCESS_DENIED');
 return db.runTransaction(async tx=>{
 const get=async(c,id)=>(await tx.get(db.collection(c).doc(id))).data();
 const m=await get('motukaFieldMissionsV1',missionId);
 if(!m||m.schema!=='motuka.field-mission.v1'||m.missionId!==missionId||!validKey(m.caseId)||!validKey(m.requestId)||!Number.isSafeInteger(m.visitRevision)||m.visitRevision<1||idFor(m.caseId,m.visitRevision)!==missionId||!states.includes(m.status)||!Number.isSafeInteger(m.version)||m.version<1||!Number.isSafeInteger(m.assignmentVersion)||m.assignmentVersion<0)throw new QueueError(404,'MISSION_NOT_FOUND');
 if(await authorizeScope({actor,mission:m,tx})!==true)throw new QueueError(403,'MISSION_ACCESS_DENIED');
 const v=await get('waCommerceVisitsV1',m.caseId);
 const dto={missionId,status:m.status,version:m.version,assignmentVersion:m.assignmentVersion,assigned:m.assignedAgentKey!=null,appointment:null};
 if(v?.schema!=='motuka.whatsapp.visit.v1'||v.caseId!==m.caseId||v.requestId!==m.requestId||v.revision!==m.visitRevision||v.missionId!==missionId){
 if(m.status==='cancelled')return dto;
 throw new QueueError(409,'MISSION_VISIT_MISMATCH');
 }
 const s=v.slot;
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(v.productId||'')||v.agreements?.buyer!==true||v.agreements?.seller!==true||s?.placeShareConsent!==true||!Number.isSafeInteger(s.startsAtMs)||typeof s.place!=='string'||s.place.trim().length<12||s.place.length>200||/[\x00-\x1f\x7f]/.test(s.place)||typeof s.city!=='string'||s.city.length>80||typeof s.timeZone!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s.localDateTime||''))throw new QueueError(409,'MISSION_VISIT_INVALID');
 return {...dto,appointment:{productId:v.productId,url:'https://motukapp.com/marketplace/'+v.productId,startsAtMs:s.startsAtMs,timeZone:s.timeZone,localDateTime:s.localDateTime,city:s.city,place:s.place}};
 });
 }};
}
