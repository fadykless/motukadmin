import {createHash} from 'node:crypto';
import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
const states=['awaiting_assignment','assigned','agent_accepted','refused','cancelled','sold'];
const idFor=(caseId,revision)=>createHash('sha256').update(JSON.stringify(['field-visit-mission-v1',caseId,revision])).digest('hex');
// No public endpoint. Caller must supply a server-authenticated scope policy.
export function createFieldMissionReader({db,authorizeScope,env=process.env}){
 const reader={async read({missionId,actor}){
 assertQueueEnvironment(env);
 if(!validKey(missionId))throw new QueueError(400,'INVALID_MISSION_ID');
 if(!actor||typeof authorizeScope!=='function')throw new QueueError(403,'MISSION_ACCESS_DENIED');
 return db.runTransaction(async tx=>{
 const get=async(c,id)=>(await tx.get(db.collection(c).doc(id))).data();
 const m=await get('motukaFieldMissionsV1',missionId);
 if(!m||m.schema!=='motuka.field-mission.v1'||m.missionId!==missionId||!validKey(m.caseId)||!validKey(m.requestId)||!Number.isSafeInteger(m.visitRevision)||m.visitRevision<1||idFor(m.caseId,m.visitRevision)!==missionId||!states.includes(m.status)||!Number.isSafeInteger(m.version)||m.version<1||!Number.isSafeInteger(m.assignmentVersion)||m.assignmentVersion<0)throw new QueueError(404,'MISSION_NOT_FOUND');
 if(await authorizeScope({actor,mission:m,tx})!==true)throw new QueueError(403,'MISSION_ACCESS_DENIED');
 const v=await get('waCommerceVisitsV1',m.caseId);
 const dto={missionId,status:m.status,version:m.version,assignmentVersion:m.assignmentVersion,assigned:m.assignedAgentKey!=null,appointment:null,presence:{buyer:'pending',seller:'pending'}};
 if(v?.schema!=='motuka.whatsapp.visit.v1'||v.caseId!==m.caseId||v.requestId!==m.requestId||v.revision!==m.visitRevision||v.missionId!==missionId){
 if(m.status==='cancelled')return dto;
 throw new QueueError(409,'MISSION_VISIT_MISMATCH');
 }
 const s=v.slot;
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(v.productId||'')||v.agreements?.buyer!==true||v.agreements?.seller!==true||s?.placeShareConsent!==true||!Number.isSafeInteger(s.startsAtMs)||typeof s.place!=='string'||s.place.trim().length<12||s.place.length>200||/[\x00-\x1f\x7f]/.test(s.place)||typeof s.city!=='string'||s.city.length>80||typeof s.timeZone!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s.localDateTime||''))throw new QueueError(409,'MISSION_VISIT_INVALID');
 if(m.status==='agent_accepted'&&v.status==='confirmed'){
 const records=await tx.get(db.collection('waVisitPresenceV1').where('missionId','==',missionId).limit(5));
 for(const role of ['buyer','seller']){
 const matches=records.docs.map(d=>d.data()).filter(p=>p.schema==='motuka.whatsapp.visit-presence.v1'&&p.fixtureOnly===true&&p.caseId===m.caseId&&p.requestId===m.requestId&&p.missionId===missionId&&p.revision===m.visitRevision&&p.recipient===role&&p.state==='expected_present'&&Number.isSafeInteger(p.recordedAtMs)&&p.recordedAtMs<=s.startsAtMs);
 if(records.size<5&&matches.length===1)dto.presence[role]='expected_present';
 }
 }
 if(m.status==='agent_accepted'&&v.status==='confirmed'){
 const now=Date.now();
 const proposals=await tx.get(db.collection('waVisitRescheduleOperationsV1').where('missionId','==',missionId).limit(21));
 dto.rescheduleRequests=[];
 if(proposals.size<=20)for(const doc of proposals.docs){
 const p=doc.data(),t=p.slot;
 if(p.schema!=='motuka.whatsapp.visit-reschedule-operations.v1'||p.fixtureOnly!==true||p.proposalId!==doc.id||!validKey(doc.id)||p.caseId!==m.caseId||p.requestId!==m.requestId||p.missionId!==missionId||p.revision!==m.visitRevision||p.state!=='pending_review'||!validKey(p.buyerDecisionKey)||!validKey(p.sellerVenueConfirmationKey)||!Number.isSafeInteger(p.expiresAtMs)||p.expiresAtMs<=now||!Number.isSafeInteger(t?.startsAtMs)||t.startsAtMs<=now||t.placeShareConsent!==true||typeof t.place!=='string'||t.place.trim().length<12||t.place.length>200||typeof t.city!=='string'||t.city.length>80||typeof t.timeZone!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(t.localDateTime||''))continue;
 dto.rescheduleRequests.push({proposalId:doc.id,status:p.state,startsAtMs:t.startsAtMs,localDateTime:t.localDateTime,timeZone:t.timeZone,city:t.city,place:t.place,expiresAtMs:p.expiresAtMs});
 }
 dto.rescheduleReviewOverflow=proposals.size>20;
 }
 return {...dto,appointment:{productId:v.productId,url:'https://motukapp.com/marketplace/'+v.productId,startsAtMs:s.startsAtMs,timeZone:s.timeZone,localDateTime:s.localDateTime,city:s.city,place:s.place}};
 });
 },async list({actor,status=null,after=null,limit=20}={}){
 assertQueueEnvironment(env);
 if(!actor||typeof authorizeScope!=='function')throw new QueueError(403,'MISSION_ACCESS_DENIED');
 if((status!==null&&!states.includes(status))||(after!==null&&!validKey(after))||!Number.isInteger(limit)||limit<1||limit>50)throw new QueueError(400,'INVALID_MISSION_QUERY');
 // Scan a bounded page; every returned record is independently reauthorized.
 let query=db.collection('motukaFieldMissionsV1');
 if(status!==null)query=query.where('status','==',status);
 query=query.orderBy('__name__');
 if(after!==null)query=query.startAfter(after);
 const snapshot=await query.limit(limit+1).get();
 const items=[];const page=snapshot.docs.slice(0,limit);
 for(const doc of page){
 if(!validKey(doc.id))continue;
 try{const item=await reader.read({missionId:doc.id,actor});if(status===null||item.status===status)items.push(item);}
 catch(error){if(![403,404,409].includes(error.status))throw error;}
 }
 // Internal scan cursor only: do not expose raw cursors to untrusted clients.
 return {items,nextScanCursor:snapshot.docs.length>limit?page[page.length-1].id:null};
 }};
 return reader;
}
