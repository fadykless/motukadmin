import {createHash} from 'node:crypto';
import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
import {FIELD_AGENTS,eligibleFieldAgent} from './field-agent-policy.mjs';
import {prepareAgentReservation} from './field-agent-reservation.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function createFieldMissionAssignment({db,authorizeScope,env=process.env,clock=Date.now}){
 return async function assign({actor,missionId,agentKey,expectedVersion,expectedAssignmentVersion}){
 assertQueueEnvironment(env);
 if(!validKey(missionId)||!validKey(agentKey)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||!Number.isSafeInteger(expectedAssignmentVersion)||expectedAssignmentVersion<0)throw new QueueError(400,'INVALID_ASSIGNMENT');
 if(!actor||typeof authorizeScope!=='function'||typeof actor.uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(actor.uid))throw new QueueError(403,'MISSION_ACCESS_DENIED');
 return db.runTransaction(async tx=>{
 const now=clock(),get=async(c,id)=>(await tx.get(db.collection(c).doc(id))).data();
 const ref=db.collection('motukaFieldMissionsV1').doc(missionId),m=(await tx.get(ref)).data();
 if(!m||m.schema!=='motuka.field-mission.v1'||m.missionId!==missionId||!validKey(m.caseId)||!validKey(m.requestId)||!Number.isSafeInteger(m.visitRevision)||m.visitRevision<1||hash(['field-visit-mission-v1',m.caseId,m.visitRevision])!==missionId)throw new QueueError(404,'MISSION_NOT_FOUND');
 if(await authorizeScope({actor,mission:m,tx})!==true)throw new QueueError(403,'MISSION_ACCESS_DENIED');
 const grant=await get('motukaFieldMissionAccessV1',actor.uid);
 if(grant?.assign!==true)throw new QueueError(403,'MISSION_ASSIGN_DENIED');
 const first=m.status==='awaiting_assignment'&&m.assignedAgentKey===null;
 const retry=m.status==='refused'&&validKey(m.assignedAgentKey)&&m.assignedAgentKey!==agentKey&&Number.isSafeInteger(m.refusedAtMs);
 if((!first&&!retry)||m.version!==expectedVersion||m.assignmentVersion!==expectedAssignmentVersion||!Number.isSafeInteger(m.version+1)||!Number.isSafeInteger(m.assignmentVersion+1))throw new QueueError(409,'MISSION_CHANGED');
 const v=await get('waCommerceVisitsV1',m.caseId);
 if(v?.schema!=='motuka.whatsapp.visit.v1'||v.caseId!==m.caseId||v.requestId!==m.requestId||v.revision!==m.visitRevision||v.missionId!==missionId||v.status!=='awaiting_agent'||v.proposedBy!=='seller'||v.agreements?.buyer!==true||v.agreements?.seller!==true||v.slot?.placeShareConsent!==true)throw new QueueError(409,'MISSION_VISIT_INVALID');
 if(retry){const prior=await get('motukaMissionEventsV1',hash(['mission-event-v1',missionId,m.version,'refused']));if(prior?.type!=='refused'||prior.missionId!==missionId||prior.missionVersion!==m.version)throw new QueueError(409,'REFUSAL_NOT_VERIFIED');}
 const agent=await get(FIELD_AGENTS,agentKey);
 if(typeof agent?.uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(agent.uid))throw new QueueError(409,'AGENT_UNAVAILABLE');
 const user=await get('users',agent.uid);
 if(!eligibleFieldAgent({agent,agentKey,user,city:v.slot.city,startsAtMs:v.slot.startsAtMs,now})||agent.availableUntilMs<v.slot.startsAtMs+3600000)throw new QueueError(409,'AGENT_UNAVAILABLE');
 const assignmentVersion=m.assignmentVersion+1,version=m.version+1;
 const reservation=await prepareAgentReservation({db,tx,agentKey,missionId,assignmentVersion,startsAtMs:v.slot.startsAtMs,now,env});
 const auditRef=db.collection('motukaFieldAssignmentAuditV1').doc(hash(['field-assignment-v1',missionId,assignmentVersion]));
 if((await tx.get(auditRef)).exists)throw new QueueError(409,'ASSIGNMENT_AUDIT_CONFLICT');
 const notificationId=hash(['field-agent-assigned-v1',missionId,assignmentVersion,agentKey]);
 const notificationRef=db.collection('motukaFieldAgentNotificationIntentsV1').doc(notificationId);
 if((await tx.get(notificationRef)).exists)throw new QueueError(409,'AGENT_NOTIFICATION_CONFLICT');
 reservation.persist();
 tx.create(notificationRef,{schema:'motuka.field-agent-notification-intent.v1',notificationId,missionId,missionVersion:version,assignmentVersion,recipientAgentKey:agentKey,type:'mission_assigned',state:'pending_agent_integration',createdAtMs:now,fixtureOnly:true});
 tx.update(ref,{status:'assigned',assignedAgentKey:agentKey,assignmentVersion,version,updatedAtMs:now,refusedAtMs:null});
 tx.create(auditRef,{schema:'motuka.field-assignment-audit.v1',missionId,agentKey,assignmentVersion,missionVersion:version,actorUid:actor.uid,occurredAtMs:now,fixtureOnly:true});
 return {missionId,status:'assigned',version,assignmentVersion};
 });
 };
}
