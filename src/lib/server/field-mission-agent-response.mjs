import {createHash} from 'node:crypto';
import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
import {FIELD_AGENTS,fieldAgentKey,eligibleFieldAgent} from './field-agent-policy.mjs';
import {AGENT_SCHEDULES,prepareAgentRelease} from './field-agent-reservation.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
// Actor must originate from verified server authentication, never request JSON.
export function createFieldMissionAgentResponse({db,authenticate,env=process.env,clock=Date.now}){
 return async function respond({request,missionId,expectedVersion,expectedAssignmentVersion,decision}){
 assertQueueEnvironment(env);
 if(typeof authenticate!=='function')throw new QueueError(503,'MISSION_API_DISABLED');
 const actor=await authenticate(request);
 if(!actor?.uid)throw new QueueError(401,'UNAUTHENTICATED');
 const agentKey=fieldAgentKey(actor.uid);
 if(!validKey(missionId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||!Number.isSafeInteger(expectedAssignmentVersion)||expectedAssignmentVersion<1||!['accept','refuse'].includes(decision))throw new QueueError(400,'INVALID_AGENT_RESPONSE');
 return db.runTransaction(async tx=>{
 const now=clock(),get=async(c,id)=>(await tx.get(db.collection(c).doc(id))).data();
 const ref=db.collection('motukaFieldMissionsV1').doc(missionId),m=(await tx.get(ref)).data();
 if(!m||m.schema!=='motuka.field-mission.v1'||m.missionId!==missionId||m.assignedAgentKey!==agentKey||!validKey(m.caseId)||!validKey(m.requestId)||!Number.isSafeInteger(m.visitRevision)||hash(['field-visit-mission-v1',m.caseId,m.visitRevision])!==missionId)throw new QueueError(404,'MISSION_NOT_FOUND');
 if(m.status!=='assigned'||m.version!==expectedVersion||m.assignmentVersion!==expectedAssignmentVersion||!Number.isSafeInteger(m.version+1))throw new QueueError(409,'MISSION_CHANGED');
 const agent=await get(FIELD_AGENTS,agentKey),user=await get('users',actor.uid);
 if(agent?.uid!==actor.uid||agent.schema!=='motuka.field-agent.v1'||agent.fixtureOnly!==true||agent.enabled!==true||agent.agentKey!==agentKey||!user||['disabled','blocked'].includes(user.status))throw new QueueError(403,'AGENT_ACCESS_DENIED');
 const v=await get('waCommerceVisitsV1',m.caseId);
 if(v?.schema!=='motuka.whatsapp.visit.v1'||v.caseId!==m.caseId||v.requestId!==m.requestId||v.revision!==m.visitRevision||v.missionId!==missionId||v.status!=='awaiting_agent'||v.proposedBy!=='seller'||v.agreements?.buyer!==true||v.agreements?.seller!==true||v.slot?.placeShareConsent!==true)throw new QueueError(409,'MISSION_VISIT_INVALID');
 let release;
 if(decision==='accept'){
 if(!eligibleFieldAgent({agent,agentKey,user,city:v.slot.city,startsAtMs:v.slot.startsAtMs,now})||agent.availableUntilMs<v.slot.startsAtMs+3600000)throw new QueueError(409,'AGENT_UNAVAILABLE');
 const schedule=await get(AGENT_SCHEDULES,agentKey);
 if(schedule?.schema!=='motuka.field-agent-schedule.v1'||schedule.agentKey!==agentKey||!Array.isArray(schedule.slots)||schedule.slots.filter(s=>s.missionId===missionId).length!==1||!schedule.slots.some(s=>s.missionId===missionId&&s.assignmentVersion===m.assignmentVersion&&s.startsAtMs===v.slot.startsAtMs&&s.endsAtMs===v.slot.startsAtMs+3600000))throw new QueueError(409,'RESERVATION_MISSING');
 }else release=await prepareAgentRelease({db,tx,agentKey,missionId,assignmentVersion:m.assignmentVersion,now,env});
 const version=m.version+1,type=decision==='accept'?'accepted':'refused',status=decision==='accept'?'agent_accepted':'refused';
 const eventId=hash(['mission-event-v1',missionId,version,type]);
 const eventRef=db.collection('motukaMissionEventsV1').doc(eventId),adminRef=db.collection('motukaAdminNotificationIntentsV1').doc(eventId),opsRef=db.collection('motukaOpsAlertOutboxV1').doc(eventId);
 for(const r of [eventRef,adminRef,opsRef])if((await tx.get(r)).exists)throw new QueueError(409,'MISSION_EVENT_CONFLICT');
 const confirmations=[];
 if(decision==='accept'){
 for(const recipientRole of ['buyer','seller']){
 const intentId=hash(['visit-confirmation-v1',missionId,m.visitRevision,m.assignmentVersion,recipientRole]);
 const intentRef=db.collection('motukaVisitConfirmationIntentsV1').doc(intentId);
 if((await tx.get(intentRef)).exists)throw new QueueError(409,'VISIT_CONFIRMATION_CONFLICT');
 confirmations.push({intentRef,intent:{schema:'motuka.visit-confirmation-intent.v1',intentId,eventId,missionId,caseId:m.caseId,requestId:m.requestId,visitRevision:m.visitRevision,missionVersion:version,assignmentVersion:m.assignmentVersion,recipientRole,template:'motuka_confirmation_visite',state:'pending_marketplace_validation',createdAtMs:now,fixtureOnly:true}});
 }
 }
 release?.persist();
 for(const {intentRef,intent} of confirmations)tx.create(intentRef,intent);
 tx.update(ref,{status,version,updatedAtMs:now,...(decision==='accept'?{acceptedAtMs:now}:{refusedAtMs:now})});
 tx.create(eventRef,{schema:'motuka.mission-event.v1',eventId,missionId,caseId:m.caseId,visitRevision:m.visitRevision,missionVersion:version,type,occurredAtMs:now});
 tx.create(adminRef,{schema:'motuka.admin-notification-intent.v1',notificationId:eventId,eventId,missionId,type,audience:'operations',resource:'field_mission',state:'pending_admin_integration',createdAtMs:now});
 tx.create(opsRef,{schema:'motuka.ops-alert-intent.v1',intentId:eventId,eventId,missionId,missionVersion:version,type,audience:'operations',resource:'field_mission',channel:'whatsapp',state:'pending_recipient',createdAtMs:now});
 return {missionId,status,version,assignmentVersion:m.assignmentVersion};
 });
 };
}
