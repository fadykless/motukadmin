import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createFieldMissionPatch} from "../src/lib/server/field-mission-handlers.mjs";
import {missionStore} from "../src/lib/server/field-missions.mjs";

const now = Date.parse("2026-12-14T12:00:00Z");
const caseId = "a".repeat(64), requestId = "b".repeat(64);
const missionId = createHash("sha256").update(JSON.stringify(["field-visit-mission-v1", caseId, 1])).digest("hex");
const manager = {uid: "manager", role: "manager"};
const agent = {uid: "agent", role: "field_agent"};
const other = {uid: "other", role: "field_agent"};
const assign = {id: missionId, action: "assign", expectedVersion: 1, agentUid: agent.uid};
const accept = {id: missionId, action: "accept", expectedVersion: 2, expectedAssignmentVersion: 1};
const env = {NODE_ENV: "test", WHATSAPP_ADMIN_MISSIONS_TEST_ENABLED: "true", NEXT_PUBLIC_C2_EMULATOR_MODE: "true",
  GCLOUD_PROJECT: "demo-motuka-c2", GOOGLE_CLOUD_PROJECT: "demo-motuka-c2",
  FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099", FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080"};

function fixture() {
  const records = new Map([
    ["users/manager", manager], ["users/agent", agent], ["users/other", other],
    ["motukaFieldMissionsV1/"+missionId, {schema: "motuka.field-mission.v1", missionId, caseId, requestId,
      visitRevision: 1, version: 1, status: "awaiting_assignment", assignmentVersion: 0, assignedAgentKey: null}],
    ["waCommerceVisitsV1/"+caseId, {schema: "motuka.whatsapp.visit.v1", caseId, requestId, missionId,
      revision: 1, status: "awaiting_agent", agreements: {buyer: true, seller: true}, updatedAtMs: now - 1000,
      slot: {startsAtMs: now + 3600000, localDateTime: "2026-12-14T14:00", timeZone: "Africa/Kinshasa",
        city: "Kinshasa", place: "Place publique, entrée principale", placeShareConsent: true}}]
  ]);
  let queue = Promise.resolve(), failed = false;
  const db = {collection: collection => ({doc: id => ({path: collection+"/"+id})}), runTransaction: callback => {
    const result = queue.then(async () => {
      const writes = [];
      const value = await callback({
        get: async ref => {
          assert.equal(writes.length, 0);
          return {data: () => structuredClone(records.get(ref.path))};
        },
        set: (ref, data) => writes.push([ref.path, data]),
        create: (ref, data) => {
          assert.equal(records.has(ref.path), false);
          writes.push([ref.path, data]);
        }
      });
      if (failed) throw Error("WRITE_FAILURE");
      for (const [path, data] of writes) records.set(path, structuredClone(data));
      return value;
    });
    queue = result.catch(() => {});
    return result;
  }};
  const run = missionStore(db, {now: () => now, canAssignAccount: async () => true});
  return {records, db, run, fail: value => {failed = value;}};
}

test("manager assigns, only the assigned agent accepts, and retries emit one event and handoff", async () => {
  const f = fixture();
  await assert.rejects(f.run(assign, agent), /MISSION_ACCESS_DENIED/);
  assert.equal((await f.run(assign, manager)).status, "assigned");
  await assert.rejects(f.run(accept, other), /MISSION_AGENT_MISMATCH/);
  const [first, replay] = await Promise.all([f.run(accept, agent), f.run(accept, agent)]);
  assert.deepEqual(first, replay);
  assert.equal(first.status, "agent_accepted");
  const event = f.records.get("motukaMissionEventsV1/"+first.eventId);
  assert.equal(event.type, "accepted");
  assert.equal(event.visitRevision, 1);
  assert.equal(event.missionVersion, 3);
  assert.deepEqual(Object.keys(event).sort(), ["schema","eventId","missionId","caseId","visitRevision","missionVersion","type","occurredAtMs"].sort());
  assert.equal(f.records.get("motukaVisitAcceptanceOutboxV1/"+first.eventId).state, "pending");
  assert.equal(f.records.get("motukaOpsAlertOutboxV1/"+first.eventId).state, "pending_recipient");
  assert.equal(f.records.get("waCommerceVisitsV1/"+caseId).status, "awaiting_agent");
});

test("changed agent, stale assignment version, cancelled visit and blocked role cannot accept", async () => {
  const f = fixture();
  await f.run(assign, manager);
  const updated = await f.run({...assign, expectedVersion: 2, agentUid: other.uid}, manager);
  assert.equal(updated.assignmentVersion, 2);
  await assert.rejects(f.run(accept, agent), /MISSION_AGENT_MISMATCH/);
  await assert.rejects(f.run({...accept, expectedVersion: 3}, other), /MISSION_VERSION_CONFLICT/);
  f.records.get("users/other").status = "blocked";
  await assert.rejects(f.run({...accept, expectedVersion: 3, expectedAssignmentVersion: 2}, other), /MISSION_ACCESS_DENIED/);
  delete f.records.get("users/other").status;
  f.records.get("waCommerceVisitsV1/"+caseId).status = "cancelled";
  await assert.rejects(f.run({...accept, expectedVersion: 3, expectedAssignmentVersion: 2}, other), /MISSION_VISIT_STALE/);
});

test("a failed acceptance leaves all event and notification collections empty", async () => {
  const f = fixture();
  await f.run(assign, manager);
  f.fail(true);
  await assert.rejects(f.run(accept, agent), /WRITE_FAILURE/);
  assert.equal(f.records.get("motukaFieldMissionsV1/"+missionId).status, "assigned");
  assert.equal([...f.records.keys()].filter(path => /EventsV1|OutboxV1|IntentsV1/.test(path)).length, 0);
  f.fail(false);
  assert.equal((await f.run(accept, agent)).status, "agent_accepted");
});

test("handler is closed before Auth outside emulators and refuses client-supplied acceptance identity", async () => {
  let opened = 0;
  const f = fixture();
  const patch = settings => createFieldMissionPatch({env: () => settings, now: () => now, open: async () => {
    opened++;
    return {db: f.db, actor: manager, canAssignAccount: async () => true};
  }});
  const request = value => new Request("http://localhost/mission", {method: "PATCH", body: JSON.stringify(value)});
  const params = {params: Promise.resolve({id: missionId})};
  assert.equal((await patch({...env, NODE_ENV: "production"})(request({action: "accept"}), params)).status, 503);
  assert.equal((await patch(env)(request({action: "accept", expectedVersion: 2, expectedAssignmentVersion: 1, agentUid: agent.uid}), params)).status, 400);
  assert.equal(opened, 0);
  assert.equal((await patch(env)(request({action: "assign", expectedVersion: 1, agentUid: agent.uid}), params)).status, 200);
  assert.equal(opened, 1);
});

if (process.env.MOTUKA_COMMERCE_VISIT_STORE) {
  test("the actual Commerce visit store consumes the event and creates both confirmation intents once", async () => {
    const {confirmVisitFromMission} = await import(process.env.MOTUKA_COMMERCE_VISIT_STORE);
    const f = fixture();
    await f.run(assign, manager);
    const accepted = await f.run(accept, agent);
    const visit = await confirmVisitFromMission({db: f.db, eventId: accepted.eventId, now});
    assert.equal(visit.status, "confirmed");
    await confirmVisitFromMission({db: f.db, eventId: accepted.eventId, now});
    const outgoing = [...f.records].filter(([name]) => name.startsWith("waVisitOutboxV1/")).map(([, data]) => data);
    assert.deepEqual(outgoing.map(intent => [intent.kind, intent.recipient]), [["confirmed", "buyer"], ["confirmed", "seller"]]);
  });
}

test("an active pilot publishes only its own handoff and an expired window refuses assignment", async () => {
  const f = fixture();
  const visit = f.records.get("waCommerceVisitsV1/"+caseId);
  const mission = f.records.get("motukaFieldMissionsV1/"+missionId);
  const pilotKey = "d".repeat(64);
  Object.assign(visit, {pilotKey, pilotEndsAtMs: now});
  Object.assign(mission, {pilotKey, pilotEndsAtMs: now});
  await assert.rejects(f.run(assign, manager), /MISSION_PILOT_STALE/);
  mission.pilotEndsAtMs = now + 60000;
  await assert.rejects(f.run(assign, manager), /MISSION_PILOT_STALE/);
  visit.pilotEndsAtMs = mission.pilotEndsAtMs;
  await f.run(assign, manager);
  const accepted = await f.run(accept, agent);
  const path = "motukaVisitPilotsV1/"+pilotKey+"/acceptances/"+accepted.eventId;
  assert.equal(f.records.get(path).pilotKey, pilotKey);
  assert.equal(f.records.get(path).state, "pending");
  assert.equal(f.records.has("motukaVisitAcceptanceOutboxV1/"+accepted.eventId), false);
  assert.equal(f.records.has("motukaOpsAlertOutboxV1/"+accepted.eventId), false);
  assert.deepEqual(await f.run(accept, agent), accepted);
});

test("Preview uses only the configured Firebase project and active mission pilot", async () => {
  const f = fixture();
  const pilotKey="e".repeat(64),projectId="motuka-w4-pilot-test",end=now+60000;
  const settings={NODE_ENV:"production",VERCEL_ENV:"preview",WHATSAPP_ADMIN_MISSIONS_PILOT_ENABLED:"true",
    WHATSAPP_ADMIN_MISSIONS_PILOT_PROJECT_ID:projectId,WHATSAPP_ADMIN_MISSIONS_PILOT_KEY:pilotKey,
    WHATSAPP_ADMIN_MISSIONS_PILOT_START_MS:String(now-1000),WHATSAPP_ADMIN_MISSIONS_PILOT_END_MS:String(end),
    WHATSAPP_ADMIN_MISSIONS_PILOT_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:projectId}),
    NEXT_PUBLIC_FIREBASE_PROJECT_ID:"motuka-app-main"};
  let opens=0;
  let dbProject="wrong-project";
  const patch=overrides=>createFieldMissionPatch({env:()=>({...settings,...overrides}),now:()=>now,
    open:async (_request,action,pilot)=>{
      opens++;
      assert.equal(pilot.pilotKey,pilotKey);
      assert.equal(pilot.projectId,projectId);
      return {db:{...f.db,projectId:dbProject},actor:action==="assign"?manager:agent,canAssignAccount:async()=>true};
    }});
  const params={params:{id:missionId}};
  const send=(run,{id,...body})=>run(new Request("https://test.invalid/mission",{method:"PATCH",body:JSON.stringify(body)}),params);
  for (const overrides of [
    {VERCEL_ENV:"production"},
    {WHATSAPP_ADMIN_MISSIONS_PILOT_END_MS:String(now)},
    {NEXT_PUBLIC_FIREBASE_PROJECT_ID:projectId},
    {FIREBASE_AUTH_EMULATOR_HOST:"127.0.0.1:9099"},
    {WHATSAPP_ADMIN_MISSIONS_PILOT_SERVICE_ACCOUNT_JSON:'{"project_id":"another-project"}'}
  ]) assert.equal((await send(patch(overrides),assign)).status,503);
  assert.equal(opens,0);
  assert.equal((await send(patch(),assign)).status,503);
  dbProject=projectId;
  assert.equal((await send(patch(),assign)).status,403);
  const visit=f.records.get("waCommerceVisitsV1/"+caseId);
  const mission=f.records.get("motukaFieldMissionsV1/"+missionId);
  Object.assign(visit,{pilotKey,pilotEndsAtMs:end});
  Object.assign(mission,{pilotKey,pilotEndsAtMs:end});
  assert.equal((await send(patch(),assign)).status,200);
  const acceptResponse=await send(patch(),accept);
  assert.equal(acceptResponse.status,200);
  const accepted=await acceptResponse.json();
  assert.equal(f.records.get("motukaVisitPilotsV1/"+pilotKey+"/acceptances/"+accepted.eventId).state,"pending");
});

test("Preview on motukapp can use only the selected named database and dedicated credentials",async()=>{
  const f=fixture(),pilotKey="e".repeat(64),end=now+60000;
  const base={NODE_ENV:"production",VERCEL_ENV:"preview",WHATSAPP_ADMIN_MISSIONS_PILOT_ENABLED:"true",
    WHATSAPP_ADMIN_MISSIONS_PILOT_PROJECT_ID:"motukapp",WHATSAPP_ADMIN_MISSIONS_PILOT_KEY:pilotKey,
    WHATSAPP_ADMIN_MISSIONS_PILOT_START_MS:String(now-1000),WHATSAPP_ADMIN_MISSIONS_PILOT_END_MS:String(end),
    WHATSAPP_ADMIN_MISSIONS_PILOT_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:"motukapp",client_email:"pilot@example.test"}),
    FIREBASE_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:"motukapp",client_email:"default@example.test"})};
  Object.assign(f.records.get("waCommerceVisitsV1/"+caseId),{pilotKey,pilotEndsAtMs:end});
  Object.assign(f.records.get("motukaFieldMissionsV1/"+missionId),{pilotKey,pilotEndsAtMs:end});
  let opens=0;
  let actualDatabase="(default)";
  const send=async overrides=>{
    const patch=createFieldMissionPatch({env:()=>({...base,...overrides}),now:()=>now,
      open:async(_request,_action,pilot)=>{
        opens++;
        assert.equal(pilot.databaseId,"motuka-w4-pilot");
        return {db:{...f.db,projectId:"motukapp",databaseId:actualDatabase},actor:manager,canAssignAccount:async()=>true};
      }});
    return patch(new Request("https://test.invalid/mission",{method:"PATCH",
      body:JSON.stringify({action:"assign",expectedVersion:1,agentUid:agent.uid})}),{params:{id:missionId}});
  };
  const named={WHATSAPP_ADMIN_MISSIONS_PILOT_DATABASE_ID:"motuka-w4-pilot"};
  assert.equal((await send({})).status,503);
  assert.equal((await send({...named,WHATSAPP_ADMIN_MISSIONS_PILOT_SERVICE_ACCOUNT_JSON:base.FIREBASE_SERVICE_ACCOUNT_JSON})).status,503);
  assert.equal(opens,0);
  assert.equal((await send(named)).status,503);
  assert.equal(f.records.get("motukaFieldMissionsV1/"+missionId).status,"awaiting_assignment");
  actualDatabase="motuka-w4-pilot";
  assert.equal((await send(named)).status,200);
});
