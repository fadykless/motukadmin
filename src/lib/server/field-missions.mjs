import {createHash} from "node:crypto";

const MISSIONS = "motukaFieldMissionsV1";
const EVENTS = "motukaMissionEventsV1";
const VISITS = "waCommerceVisitsV1";
const key = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const uid = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const version = value => Number.isSafeInteger(value) && value > 0 && value < Number.MAX_SAFE_INTEGER;
const hash = parts => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const agentKey = value => hash(["motuka-field-agent-v1", value]);

export class MissionError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function habilitated(user, roles) {
  return roles.includes(user?.role) && !["blocked", "disabled"].includes(user.status);
}

export function missionStore(db, {now = Date.now, canAssignAccount, pilot: previewPilot} = {}) {
  return async ({id, action, expectedVersion, expectedAssignmentVersion, agentUid}, actor) => {
    if (!key(id) || !version(expectedVersion) || !["assign", "accept"].includes(action)
      || (action === "assign" && !uid(agentUid)) || (action === "accept" && !version(expectedAssignmentVersion)))
      throw new MissionError(400, "INVALID_MISSION_COMMAND");
    const assigning = action === "assign";
    const roles = assigning ? ["admin", "manager"] : ["field_agent"];
    if (!uid(actor?.uid) || !roles.includes(actor.role)) throw new MissionError(403, "MISSION_ACCESS_DENIED");
    if (assigning && !await canAssignAccount(agentUid)) throw new MissionError(403, "AGENT_ACCESS_DENIED");

    return db.runTransaction(async tx => {
      const at = now();
      const read = async (collection, id) => (await tx.get(db.collection(collection).doc(id))).data();
      const mission = await read(MISSIONS, id);
      if (mission?.schema !== "motuka.field-mission.v1" || mission.missionId !== id || !key(mission.caseId)
        || !key(mission.requestId) || !version(mission.version) || !version(mission.visitRevision)
        || hash(["field-visit-mission-v1", mission.caseId, mission.visitRevision]) !== id)
        throw new MissionError(404, "MISSION_NOT_FOUND");
      const actorRecord = await read("users", actor.uid);
      if (!habilitated(actorRecord, roles)) throw new MissionError(403, "MISSION_ACCESS_DENIED");
      const nextAgent = agentKey(assigning ? agentUid : actor.uid);
      if (assigning && !habilitated(await read("users", agentUid), ["field_agent"]))
        throw new MissionError(403, "AGENT_ACCESS_DENIED");
      if (!assigning && mission.assignedAgentKey !== nextAgent) throw new MissionError(403, "MISSION_AGENT_MISMATCH");
      const visit = await read(VISITS, mission.caseId);
      if (visit?.schema !== "motuka.whatsapp.visit.v1" || visit.caseId !== mission.caseId || visit.missionId !== id
        || visit.requestId !== mission.requestId || visit.revision !== mission.visitRevision
        || !["awaiting_agent", "confirmed"].includes(visit.status)
        || visit.agreements?.buyer !== true || visit.agreements?.seller !== true
        || !Number.isSafeInteger(visit.slot?.startsAtMs) || visit.slot.startsAtMs <= at)
        throw new MissionError(409, "MISSION_VISIT_STALE");

      const pilot=mission.pilotKey!==undefined||visit.pilotKey!==undefined;
      if(previewPilot&&(mission.pilotKey!==previewPilot.pilotKey||visit.pilotKey!==previewPilot.pilotKey
        ||mission.pilotEndsAtMs!==previewPilot.pilotEndsAtMs||visit.pilotEndsAtMs!==previewPilot.pilotEndsAtMs))
        throw new MissionError(403, "MISSION_OUTSIDE_ACTIVE_PILOT");
      if(pilot&&(!key(mission.pilotKey)||mission.pilotKey!==visit.pilotKey
        ||!Number.isSafeInteger(mission.pilotEndsAtMs)||mission.pilotEndsAtMs!==visit.pilotEndsAtMs
        ||mission.pilotEndsAtMs<=at))
        throw new MissionError(409, "MISSION_PILOT_STALE");

      const replay = !assigning && mission.status === "agent_accepted" && mission.version === expectedVersion + 1
        && mission.assignmentVersion === expectedAssignmentVersion;
      if (replay) {
        const eventId = hash(["mission-event-v1", id, mission.version, "accepted"]);
        const event = await read(EVENTS, eventId);
        if (event?.eventId !== eventId || event.missionId !== id || event.missionVersion !== mission.version || event.type !== "accepted")
          throw new MissionError(409, "MISSION_EVENT_INCONSISTENT");
        return {missionId: id, status: mission.status, version: mission.version, assignmentVersion: mission.assignmentVersion, eventId};
      }
      if (visit.status !== "awaiting_agent" || mission.version !== expectedVersion
        || !Number.isSafeInteger(mission.assignmentVersion) || mission.assignmentVersion < 0
        || mission.assignmentVersion >= Number.MAX_SAFE_INTEGER - 1
        || (assigning ? !["awaiting_assignment", "assigned"].includes(mission.status)
          : mission.status !== "assigned" || mission.assignmentVersion !== expectedAssignmentVersion))
        throw new MissionError(409, "MISSION_VERSION_CONFLICT");

      const next = {...mission, version: mission.version + 1, updatedAtMs: at, assignedAgentKey: nextAgent,
        status: assigning ? "assigned" : "agent_accepted", assignmentVersion: mission.assignmentVersion + Number(assigning),
        ...(assigning ? {} : {acceptedAtMs: at})};
      const type = assigning ? (mission.status === "assigned" ? "reassigned" : null) : "accepted";
      const eventId = type ? hash(["mission-event-v1", id, next.version, type]) : null;
      tx.set(db.collection(MISSIONS).doc(id), next);
      if (eventId) {
        const resource = {type: "field_mission", id};
        tx.create(db.collection(EVENTS).doc(eventId), {schema: "motuka.mission-event.v1", eventId, missionId: id,
          caseId: mission.caseId, visitRevision: mission.visitRevision, missionVersion: next.version, type, occurredAtMs: at});
        if (!pilot) {
          tx.create(db.collection("motukaAdminNotificationIntentsV1").doc(eventId), {schema: "motuka.admin-notification-intent.v1",
            notificationId: eventId, eventId, missionId: id, type, audience: "operations", resource,
            state: "pending_admin_integration", createdAtMs: at});
          tx.create(db.collection("motukaOpsAlertOutboxV1").doc(eventId), {schema: "motuka.ops-alert-intent.v1",
            intentId: eventId, eventId, missionId: id, missionVersion: next.version, type, audience: "operations", resource,
            channel: "whatsapp", state: "pending_recipient", createdAtMs: at});
        }
        if (type === "accepted") {
          const queue=pilot?"motukaVisitPilotsV1/"+mission.pilotKey+"/acceptances":"motukaVisitAcceptanceOutboxV1";
          tx.create(db.collection(queue).doc(eventId), {eventId, missionId: id, state: "pending", createdAtMs: at,
            ...(pilot?{pilotKey:mission.pilotKey,pilotEndsAtMs:mission.pilotEndsAtMs}:{})});
        }
      }
      return {missionId: id, status: next.status, version: next.version, assignmentVersion: next.assignmentVersion, eventId};
    });
  };
}
