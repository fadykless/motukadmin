import {createHash} from 'node:crypto';
import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
import {planRescheduleCommit} from './field-mission-reschedule-commit-plan.mjs';
import {FIELD_AGENTS,eligibleFieldAgent} from './field-agent-policy.mjs';
import {AGENT_SCHEDULES} from './field-agent-reservation.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function createFieldMissionRescheduleCommit({db,authorizeScope,env=process.env,clock=Date.now}){
 return async function commit({actor,missionId,proposalId}){
 assertQueueEnvironment(env);
 if(db.projectId!=='demo-motuka-c2'||!validKey(missionId)||!validKey(proposalId)||!actor?.uid||typeof authorizeScope!=='function')throw new QueueError(403,'MISSION_ACCESS_DENIED');
 return db.runTransaction(async tx=>{
 const now=clock(),ref=(c,id)=>db.collection(c).doc(id),get=async(c,id)=>(await tx.get(ref(c,id))).data();
 const m=await get('motukaFieldMissionsV1',missionId);
 if(!m||!validKey(m.caseId)||await authorizeScope({actor,mission:m,tx})!==true||(await get('motukaFieldMissionAccessV1',actor.uid))?.assign!==true)throw new QueueError(403,'MISSION_ASSIGN_DENIED');
 const v=await get('waCommerceVisitsV1',m.caseId),p=await get('waVisitRescheduleOperationsV1',proposalId),q=await get('waVisitRescheduleProposalsV1',proposalId),l=await get('motukaFieldRescheduleLocksV1',missionId),d=await get('motukaFieldRescheduleAgentDecisionsV1',proposalId);
 if(!l||!p||!q||p.proposalId!==proposalId||q.fixtureOnly!==true||q.state!==p.state||q.missionId!==missionId||q.revision!==p.revision||q.buyerDecisionKey!==p.buyerDecisionKey||q.sellerVenueConfirmationKey!==p.sellerVenueConfirmationKey||!p.slot||!q.slot||['startsAtMs','localDateTime','timeZone','city','place','placeShareConsent'].some(k=>p.slot[k]!==q.slot[k])||!validKey(l.agentKey)||!validKey(m.assignedAgentKey))throw new QueueError(409,'RESCHEDULE_CHANGED');
 const agent=await get(FIELD_AGENTS,l.agentKey);
 if(!agent?.uid)throw new QueueError(409,'AGENT_UNAVAILABLE');
 const user=await get('users',agent.uid);
 if(!eligibleFieldAgent({agent,agentKey:l.agentKey,user,city:p.slot.city,startsAtMs:p.slot.startsAtMs,now})||agent.availableUntilMs<p.slot.startsAtMs+3600000)throw new QueueError(409,'AGENT_UNAVAILABLE');
 const o=await get(AGENT_SCHEDULES,m.assignedAgentKey),t=l.agentKey===m.assignedAgentKey?o:await get(AGENT_SCHEDULES,l.agentKey);
 const plan=planRescheduleCommit({mission:m,visit:v,proposal:p,lock:l,decision:d,originalSchedule:o,targetSchedule:t,now});
 // New confirmation flow requires a dedicated reschedule-aware evidence adapter.
 // Do not publish ordinary confirmation intents that the current sync cannot validate.
 const writes=[];
 const add=async(c,id,data)=>{const r=ref(c,id);if((await tx.get(r)).exists)throw new QueueError(409,'RESCHEDULE_CONFLICT');writes.push({r,data});};
 await add('motukaFieldMissionsV1',plan.missionId,plan.nextMission);
 await add('motukaFieldRescheduleCommitIntentsV1',proposalId,{schema:'motuka.field-reschedule-commit-intent.v1',fixtureOnly:true,proposalId,caseId:m.caseId,requestId:m.requestId,previousMissionId:missionId,missionId:plan.missionId,previousRevision:m.visitRevision,revision:plan.revision,state:'pending_reschedule_integration',createdAtMs:now});
 for(const [id,revision,version,type] of [[missionId,m.visitRevision,m.version+1,'cancelled'],[plan.missionId,plan.revision,1,'accepted']]){
 const eventId=hash(['mission-event-v1',id,version,type]);
 await add('motukaMissionEventsV1',eventId,{schema:'motuka.mission-event.v1',eventId,missionId:id,caseId:m.caseId,visitRevision:revision,missionVersion:version,type,occurredAtMs:now});
 }
 for(const {r,data} of writes)tx.create(r,data);
 for(const s of plan.schedules)tx.set(ref(AGENT_SCHEDULES,s.agentKey),s);
 tx.update(ref('motukaFieldMissionsV1',missionId),plan.previousMissionPatch);
 tx.update(ref('waCommerceVisitsV1',m.caseId),{revision:plan.revision,missionId:plan.missionId,slot:plan.slot,status:'confirmed',rescheduleProposalId:proposalId,updatedAtMs:now});
 for(const c of ['waVisitRescheduleOperationsV1','waVisitRescheduleProposalsV1'])tx.update(ref(c,proposalId),{state:'committed',newMissionId:plan.missionId,committedAtMs:now});
 tx.delete(ref('motukaFieldRescheduleLocksV1',missionId));
 return {state:'committed',missionId:plan.missionId,revision:plan.revision,notificationsPending:true};
 });
 };
}
