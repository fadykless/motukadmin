import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
import {prepareRescheduleReservation} from './field-mission-reschedule-reservation.mjs';
export function createFieldMissionRescheduleAssignment({db,authorizeScope,env=process.env,clock=Date.now}){
 return async function assign({actor,missionId,proposalId,agentKey,expectedVersion,expectedAssignmentVersion}){
 assertQueueEnvironment(env);
 if(![missionId,proposalId,agentKey].every(validKey)||!Number.isSafeInteger(expectedVersion)||!Number.isSafeInteger(expectedAssignmentVersion))throw new QueueError(400,'INVALID_RESCHEDULE');
 if(typeof authorizeScope!=='function'||typeof actor?.uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(actor.uid))throw new QueueError(403,'MISSION_ACCESS_DENIED');
 return db.runTransaction(async tx=>{
 const now=clock(),get=async(c,id)=>(await tx.get(db.collection(c).doc(id))).data();
 const m=await get('motukaFieldMissionsV1',missionId);
 if(m?.schema!=='motuka.field-mission.v1'||m.missionId!==missionId||!validKey(m.caseId)||!validKey(m.requestId))throw new QueueError(404,'MISSION_NOT_FOUND');
 if(await authorizeScope({actor,mission:m,tx})!==true||(await get('motukaFieldMissionAccessV1',actor.uid))?.assign!==true)throw new QueueError(403,'MISSION_ASSIGN_DENIED');
 if(m.status!=='agent_accepted'||m.version!==expectedVersion||m.assignmentVersion!==expectedAssignmentVersion)throw new QueueError(409,'MISSION_CHANGED');
 const v=await get('waCommerceVisitsV1',m.caseId),p=await get('waVisitRescheduleOperationsV1',proposalId),q=await get('waVisitRescheduleProposalsV1',proposalId);
 if(v?.status!=='confirmed'||v.missionId!==missionId||v.requestId!==m.requestId||v.revision!==m.visitRevision||!Number.isSafeInteger(v.slot?.startsAtMs)||v.slot.startsAtMs<=now)throw new QueueError(409,'MISSION_VISIT_INVALID');
 if(p?.schema!=='motuka.whatsapp.visit-reschedule-operations.v1'||q?.schema!=='motuka.whatsapp.visit-reschedule-proposal.v1'||[p,q].some(x=>x.fixtureOnly!==true||x.proposalId!==proposalId||x.missionId!==missionId||x.caseId!==m.caseId||x.requestId!==m.requestId||x.revision!==m.visitRevision)||p.state!=='pending_review'||q.state!=='awaiting_operations'||!validKey(p.buyerDecisionKey)||p.buyerDecisionKey!==q.buyerDecisionKey||!validKey(p.sellerVenueConfirmationKey)||p.sellerVenueConfirmationKey!==q.sellerVenueConfirmationKey||!p.slot||!q.slot||['startsAtMs','localDateTime','timeZone','city','place','placeShareConsent'].some(k=>p.slot[k]!==q.slot[k])||p.slot.placeShareConsent!==true)throw new QueueError(409,'RESCHEDULE_CHANGED');
 const lock=db.collection('motukaFieldRescheduleLocksV1').doc(missionId),notice=db.collection('motukaFieldRescheduleAgentIntentsV1').doc(proposalId);
 if((await tx.get(lock)).exists||(await tx.get(notice)).exists)throw new QueueError(409,'RESCHEDULE_ALREADY_PENDING');
 const reservation=await prepareRescheduleReservation({db,tx,mission:m,proposal:p,agentKey,now,env});
 const expiresAtMs=Math.min(p.expiresAtMs,v.slot.startsAtMs,reservation.startsAtMs,now+1800000);
 if(!Number.isSafeInteger(expiresAtMs)||expiresAtMs<=now)throw new QueueError(409,'RESCHEDULE_CHANGED');
 reservation.persist();
 const data={fixtureOnly:true,proposalId,missionId,revision:m.visitRevision,agentKey,originalAgentKey:m.assignedAgentKey,originalVersion:m.version,originalAssignmentVersion:m.assignmentVersion,reservationId:reservation.reservationId,assignmentVersion:reservation.assignmentVersion,expiresAtMs,createdAtMs:now};
 tx.create(lock,{...data,state:'awaiting_agent',actorUid:actor.uid});
 tx.create(notice,{...data,schema:'motuka.field-reschedule-agent-intent.v1',state:'pending_agent_integration'});
 tx.update(db.collection('waVisitRescheduleOperationsV1').doc(proposalId),{state:'awaiting_agent',agentKey,assignmentRequestedAtMs:now});
 tx.update(db.collection('waVisitRescheduleProposalsV1').doc(proposalId),{state:'awaiting_agent'});
 return {proposalId,missionId,state:'awaiting_agent',appointmentUnchanged:true};
 });
 };
}
