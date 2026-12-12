import {createHash} from 'node:crypto';
import {QueueError,validKey} from './whatsapp-queue-policy.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const fail=()=>{throw new QueueError(409,'RESCHEDULE_CHANGED');};
// Pure plan only. The authenticated transaction must re-read all evidence,
// validate agent eligibility and persist mission events and confirmation intents.
export function planRescheduleCommit({mission:m,visit:v,proposal:p,lock:l,decision:d,originalSchedule:o,targetSchedule:t,now}){
 if(!Number.isSafeInteger(now)||!validKey(m?.caseId)||!validKey(m.requestId)||!validKey(m.missionId)||!validKey(m.assignedAgentKey)||!Number.isSafeInteger(m.visitRevision)||m.visitRevision<1||!Number.isSafeInteger(m.visitRevision+1)||!Number.isSafeInteger(m.version+1)||!Number.isSafeInteger(m.assignmentVersion)||m.assignmentVersion<1||m.missionId!==hash(['field-visit-mission-v1',m.caseId,m.visitRevision])||m.status!=='agent_accepted'||v?.status!=='confirmed'||v.caseId!==m.caseId||v.requestId!==m.requestId||v.missionId!==m.missionId||v.revision!==m.visitRevision||!Number.isSafeInteger(v.slot?.startsAtMs)||v.slot.startsAtMs<=now)fail();
 if(!validKey(p?.proposalId)||!validKey(l?.agentKey)||[p,l,d].some(x=>x?.fixtureOnly!==true||x.proposalId!==p.proposalId||x.missionId!==m.missionId)||p.state!=='agent_accepted_pending_commit'||l.state!==p.state||p.caseId!==m.caseId||p.requestId!==m.requestId||p.revision!==m.visitRevision||l.revision!==m.visitRevision||l.originalVersion!==m.version||l.originalAssignmentVersion!==m.assignmentVersion||l.originalAgentKey!==m.assignedAgentKey||l.reservationId!==p.proposalId||l.assignmentVersion!==m.assignmentVersion+1||d.decision!=='accept'||d.agentKey!==l.agentKey||d.assignmentVersion!==l.assignmentVersion||!Number.isSafeInteger(d.occurredAtMs)||d.occurredAtMs>now||[p,l].some(x=>!Number.isSafeInteger(x.expiresAtMs)||x.expiresAtMs<=now)||!validKey(p.buyerDecisionKey)||!validKey(p.sellerVenueConfirmationKey)||p.slot?.placeShareConsent!==true||!Number.isSafeInteger(p.slot.startsAtMs)||p.slot.startsAtMs<=now||!Number.isSafeInteger(p.slot.startsAtMs+3600000))fail();
 const same=m.assignedAgentKey===l.agentKey;
 const valid=(s,k)=>s?.schema==='motuka.field-agent-schedule.v1'&&s.agentKey===k&&Array.isArray(s.slots)&&s.slots.length<=500&&s.slots.every(x=>validKey(x?.missionId)&&Number.isSafeInteger(x.assignmentVersion)&&Number.isSafeInteger(x.startsAtMs)&&Number.isSafeInteger(x.endsAtMs)&&x.endsAtMs>x.startsAtMs);
 if(!valid(o,m.assignedAgentKey)||!valid(t,l.agentKey)||(same&&JSON.stringify(o)!==JSON.stringify(t)))fail();
 const initial=o.slots.filter(x=>x.missionId===m.missionId),hold=t.slots.filter(x=>x.missionId===p.proposalId);
 if(initial.length!==1||initial[0].assignmentVersion!==m.assignmentVersion||initial[0].startsAtMs!==v.slot.startsAtMs||hold.length!==1||hold[0].assignmentVersion!==l.assignmentVersion||hold[0].startsAtMs!==p.slot.startsAtMs||hold[0].endsAtMs!==p.slot.startsAtMs+3600000)fail();
 const revision=m.visitRevision+1,missionId=hash(['field-visit-mission-v1',m.caseId,revision]);
 if([...o.slots,...t.slots].some(x=>x.missionId===missionId))fail();
 const remaining=t.slots.filter(x=>x.missionId!==p.proposalId&&(!same||x.missionId!==m.missionId));
 if(remaining.some(x=>x.startsAtMs<hold[0].endsAtMs&&hold[0].startsAtMs<x.endsAtMs))fail();
 const nextSlot={...hold[0],missionId,assignmentVersion:1};
 const schedules=same?[{...t,slots:[...remaining,nextSlot],updatedAtMs:now}]:[{...o,slots:o.slots.filter(x=>x.missionId!==m.missionId),updatedAtMs:now},{...t,slots:[...remaining,nextSlot],updatedAtMs:now}];
 return {proposalId:p.proposalId,previousMissionId:m.missionId,previousRevision:m.visitRevision,revision,missionId,schedules,previousMissionPatch:{status:'cancelled',version:m.version+1,replacedByMissionId:missionId,cancellationReason:'rescheduled',updatedAtMs:now},nextMission:{schema:'motuka.field-mission.v1',missionId,caseId:m.caseId,requestId:m.requestId,visitRevision:revision,version:1,assignmentVersion:1,assignedAgentKey:l.agentKey,status:'agent_accepted',acceptedAtMs:d.occurredAtMs,createdAtMs:now,updatedAtMs:now,replacesMissionId:m.missionId},slot:p.slot};
}
