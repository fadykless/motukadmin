import {MissionError, missionStore} from "./field-missions.mjs";

const json = (value, status = 200) => Response.json(value, {status, headers: {"Cache-Control": "no-store"}});

export function assertMissionTestEnvironment(env) {
  const expected = {WHATSAPP_ADMIN_MISSIONS_TEST_ENABLED: "true", NEXT_PUBLIC_C2_EMULATOR_MODE: "true",
    GCLOUD_PROJECT: "demo-motuka-c2", GOOGLE_CLOUD_PROJECT: "demo-motuka-c2",
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099", FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080"};
  if (!["test", "development"].includes(env.NODE_ENV)
    || Object.entries(expected).some(([name, value]) => env[name] !== value)
    || ["FIREBASE_SERVICE_ACCOUNT_JSON", "FIREBASE_SERVICE_ACCOUNT_KEY", "GOOGLE_APPLICATION_CREDENTIALS"].some(name => env[name]))
    throw new MissionError(503, "MISSION_TEST_DISABLED");
}

function missionEnvironment(env, at) {
  if (env.VERCEL_ENV === "production") throw new MissionError(503, "MISSION_PILOT_DISABLED");
  if (env.VERCEL_ENV !== "preview") {
    assertMissionTestEnvironment(env);
    return null;
  }
  const projectId=env.WHATSAPP_ADMIN_MISSIONS_PILOT_PROJECT_ID;
  const pilotKey=env.WHATSAPP_ADMIN_MISSIONS_PILOT_KEY;
  const databaseId=env.WHATSAPP_ADMIN_MISSIONS_PILOT_DATABASE_ID;
  const start=Number(env.WHATSAPP_ADMIN_MISSIONS_PILOT_START_MS);
  const end=Number(env.WHATSAPP_ADMIN_MISSIONS_PILOT_END_MS);
  if (env.WHATSAPP_ADMIN_MISSIONS_PILOT_ENABLED !== "true"
    || !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(projectId||"") || !/^[a-f0-9]{64}$/.test(pilotKey||"")
    || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<=0 || end-start>3600000 || at<start || at>=end
    || env.FIREBASE_AUTH_EMULATOR_HOST || env.FIRESTORE_EMULATOR_HOST || env.NEXT_PUBLIC_C2_EMULATOR_MODE==="true")
    throw new MissionError(503, "MISSION_PILOT_DISABLED");
  let account,defaultAccount;
  try {
    account=JSON.parse(env.WHATSAPP_ADMIN_MISSIONS_PILOT_SERVICE_ACCOUNT_JSON||"");
    defaultAccount=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON||"{}");
  }catch{
    throw new MissionError(503, "MISSION_PILOT_CONFIG_INVALID");
  }
  if (account?.project_id!==projectId) throw new MissionError(503, "MISSION_PILOT_PROJECT_MISMATCH");
  const shared=projectId==="motukapp"||projectId===defaultAccount?.project_id||projectId===env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (shared||databaseId!==undefined) {
    if(!/^[a-z][a-z0-9-]{2,61}[a-z0-9]$/.test(databaseId||""))
      throw new MissionError(503, "MISSION_PILOT_NAMED_DATABASE_REQUIRED");
    if(typeof account.client_email!=="string"||!account.client_email||account.client_email===defaultAccount?.client_email)
      throw new MissionError(503, "MISSION_PILOT_CONFIG_INVALID");
  }
  return {projectId,pilotKey,pilotEndsAtMs:end,account,databaseId};
}

async function parseCommand(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new MissionError(400, "INVALID_BODY");
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024) {
        await reader.cancel();
        throw new MissionError(413, "BODY_LIMIT");
      }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  let input;
  try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new MissionError(400, "INVALID_BODY"); }
  const fields = input?.action === "assign" ? ["action", "expectedVersion", "agentUid"]
    : input?.action === "accept" ? ["action", "expectedVersion", "expectedAssignmentVersion"] : [];
  if (!fields.length || Object.keys(input).length !== fields.length || !fields.every(field => Object.hasOwn(input, field)))
    throw new MissionError(400, "INVALID_MISSION_COMMAND");
  return input;
}

export function createFieldMissionPatch({env = () => process.env, now = Date.now, open}) {
  return async (request, context) => {
    try {
      const pilot=missionEnvironment(env(),now());
      const {id} = await context.params;
      const input = await parseCommand(request);
      const {db, actor, canAssignAccount} = await open(request, input.action, pilot);
      if(pilot&&(db.projectId!==pilot.projectId||(pilot.databaseId!==undefined&&db.databaseId!==pilot.databaseId)))throw new MissionError(503, "MISSION_PILOT_PROJECT_MISMATCH");
      return json(await missionStore(db, {now, canAssignAccount, pilot})({...input, id}, actor));
    } catch (error) {
      if (error instanceof MissionError) return json({error: error.message}, error.status);
      if ([401, 403].includes(error?.status)) return json({error: "MISSION_ACCESS_DENIED"}, error.status);
      return json({error: "MISSION_FAILURE"}, 500);
    }
  };
}
