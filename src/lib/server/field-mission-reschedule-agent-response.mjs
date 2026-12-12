import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
import {FIELD_AGENTS,fieldAgentKey,eligibleFieldAgent} from './field-agent-policy.mjs';
import {AGENT_SCHEDULES,prepareAgentRelease} from './field-agent-reservation.mjs';
export function createFieldMissionRescheduleAgentResponse({db,authenticate,env=process.env,clock=Date.now}){
 return async function respond({request,missionId,proposalId,decision}){
 assertQueueEnvironment(env);
 if(typeof authenticate!=='function')throw new QueueError(503,'MISSION_API_DISABLED');
 const actor=await authenticate(request);
 if(!actor?.uid)throw new QueueError(401,'UNAUTHENTICATED');
 const agentKey=fieldAgentKey(actor.uid);
 if(!validKey(missionId)||!validKey(proposalId)||!['accept','refuse'].includes(decision))throw new QueueError(400,'INVALID_AGENT_RESPONSE');
 return db.runTransaction(async tx=>{
 const now=clock(),get=async(c,id)=>(await tx.get(db.collection(c).doc(id))).data();
 const lockRef=db.collection('motukaFieldRescheduleLocksV1').doc(missionId),noticeRef=db.collection('motukaFieldRescheduleAgentIntentsV1').doc(proposalId);
 const l=(await tx.get(lockRef)).data(),n=(await tx.get(noticeRef)).data(),m=await get('motukaFieldMissionsV1',missionId);
 if(!l||!n||[l,n].some(x=>x.fixtureOnly!==true||x.proposalId!==proposalId||x.missionId!==missionId||x.agentKey!==agentKey||x.reservationId!==proposalId||x.revision!==m?.visitRevision||x.originalVersion!==m?.version||x.originalAssignmentVersion!==m?.assignmentVersion||x.originalAgentKey!==m?.assignedAgentKey||x.assignmentVersion!==m?.assignmentVersion+1||!Number.isSafeInteger(x.expiresAtMs)||x.expiresAtMs<=now)||l.state!=='awaiting_agent'||n.state!=='pending_agent_integration'||m?.status!=='agent_accepted'||!validKey(m.caseId)||!validKey(m.requestId))throw new QueueError(409,'RESCHEDULE_CHANGED');
 const p=await get('waVisitRescheduleOperationsV1',proposalId),q=await get('waVisitRescheduleProposalsV1',proposalId),v=await get('waCommerceVisitsV1',m.caseId);
 if(!p||!q||[p,q].some(x=>x.fixtureOnly!==true||x.proposalId!==proposalId||x.missionId!==missionId||x.caseId!==m.caseId||x.requestId!==m.requestId||x.revision!==m.visitRevision||x.state!=='awaiting_agent')||p.agentKey!==agentKey||!Number.isSafeInteger(p.expiresAtMs)||p.expiresAtMs<=now||v?.status!=='confirmed'||v.missionId!==missionId||v.revision!==m.visitRevision||v.requestId!==m.requestId||!Number.isSafeInteger(v.slot?.startsAtMs)||v.slot.startsAtMs<=now||!p.slot||!q.slot||['startsAtMs','localDateTime','timeZone','city','place','placeShareConsent'].some(k=>p.slot[k]!==q.slot[k])||p.slot.placeShareConsent!==true)throw new QueueError(409,'RESCHEDULE_CHANGED');
 const agent=await get(FIELD_AGENTS,agentKey),user=await get('users',actor.uid);
 if(agent?.uid!==actor.uid||agent.fixtureOnly!==true||agent.enabled!==true||agent.agentKey!==agentKey||!user||['disabled','blocked'].includes(user.status))throw new QueueError(403,'AGENT_ACCESS_DENIED');
 const schedule=await get(AGENT_SCHEDULES,agentKey);
 if(schedule?.schema!=='motuka.field-agent-schedule.v1'||schedule.agentKey!==agentKey||!Array.isArray(schedule.slots)||schedule.slots.filter(s=>s.missionId===proposalId).length!==1||!schedule.slots.some(s=>s.missionId===proposalId&&s.assignmentVersion===l.assignmentVersion&&s.startsAtMs===p.slot.startsAtMs&&s.endsAtMs===p.slot.startsAtMs+3600000))throw new QueueError(409,'RESERVATION_MISSING');
 if(decision==='accept'&&(!eligibleFieldAgent({agent,agentKey,user,city:p.slot.city,startsAtMs:p.slot.startsAtMs,now})||agent.availableUntilMs<p.slot.startsAtMs+3600000))throw new QueueError(409,'AGENT_UNAVAILABLE');
 const release=decision==='refuse'?await prepareAgentRelease({db,tx,agentKey,missionId:proposalId,assignmentVersion:l.assignmentVersion,now,env}):null;
 const audit=db.collection('motukaFieldRescheduleAgentDecisionsV1').doc(proposalId);
 if((await tx.get(audit)).exists)throw new QueueError(409,'RESCHEDULE_CHANGED');
 const state=decision==='accept'?'agent_accepted_pending_commit':'agent_refused';
 release?.persist();
 if(decision==='refuse')tx.delete(lockRef);else tx.update(lockRef,{state,decidedAtMs:now});
 tx.update(noticeRef,{state,decidedAtMs:now});
 for(const c of ['waVisitRescheduleOperationsV1','waVisitRescheduleProposalsV1'])tx.update(db.collection(c).doc(proposalId),{state,agentDecidedAtMs:now});
 tx.create(audit,{schema:'motuka.field-reschedule-agent-decision.v1',fixtureOnly:true,proposalId,missionId,agentKey,assignmentVersion:l.assignmentVersion,decision,occurredAtMs:now});
 return {missionId,proposalId,state,appointmentUnchanged:true};
 });
 };
}
